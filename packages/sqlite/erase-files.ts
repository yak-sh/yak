// Whole files whose life ended. A file's bytes are in the host's byte store,
// under an entity named by their SHA-256 that says what they are, and rows
// refer to that entity. `erase` (./erase.ts) writes down each one an erased
// reference named, as it does a text, and `eraseFiles` asks whether anything
// else still names it: a reference or an address in any row, version, branch
// or saved deletion, or a journal. Where nothing does, the file's own row, its
// versions and its saved deletions let go of the address, and the bytes go.
//
// It runs before `sweep`, which strikes every address off that list.
import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  type Expr,
  field,
  gt,
  select,
  table,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { loose, PACKS } from '@yaks/blob/packs'
import { sleep } from '@yaks/fp'
import { branches, type Holder, logs, ofBranch, standing } from './archive.ts'
import { erase, type Erasing, type Mark, wearing } from './erase.ts'
import { stood, tables } from './physical.ts'
import { KEPT, TRASH } from './trash.ts'
import { newest, wrote } from './written.ts'

/** Files by address, each with the spine id of the entity it is. */
type Files = Map<string, number>

// Every stored property that refers to an entity.
let references = (vocab: Vocab): Holder[] =>
  vocab.all.flatMap((comp) =>
    vocab.props(comp).filter((prop) => {
      let p = vocab.prop(comp, prop)
      return p?.category == 'ref' && !p.computed
    }).map((prop) => ({ comp, prop }))
  )

// The columns of these that stand in the file, versions among them.
let columns = (driver: Driver, holders: Holder[]): Holder[] => {
  let found = standing(driver, holders)
  let names = new Set(found.map((h) => h.comp))
  let shapes = stood(driver, (name) => names.has(name))
  return found.filter(({ comp, prop }) =>
    shapes[comp]?.cols.some((c) => c.name == field(prop))
  )
}

// Which files these columns name, by `key`, in a row of any other entity.
let naming = (
  driver: Driver,
  holders: Holder[],
  files: Files,
  key: (sha: string, id: number) => string | number,
  only?: Expr,
): string[] => {
  let by = new Map([...files].map(([sha, id]) => [key(sha, id), sha]))
  return holders.flatMap(({ comp, prop }) =>
    driver.query(select({
      cols: [as(col(field(prop)), 'held'), col('entity')],
      from: table(comp),
      distinct: true,
      where: and(
        among(col(field(prop)), array([...by.keys()])),
        ...only ? [only] : [],
      ),
    })).flatMap((r) => {
      let sha = by.get(r.held as string | number)
      return sha && files.get(sha) != Number(r.entity) ? [sha] : []
    })
  )
}

// Which files a saved deletion of another entity names as a whole value.
// References stay in a saved row, whatever else of it moved to a version.
let saved = function* (
  { driver, opts }: Erasing,
  files: Files,
  only?: Expr,
): Generator<string[]> {
  if (!tables(driver).includes(TRASH)) return
  for (let at = 0;;) {
    let page = driver.query(select({
      cols: [as(col('rowid'), 'id'), col('entity'), col('body')],
      from: table(TRASH),
      where: and(gt(col('rowid'), val(at)), ...only ? [only] : []),
      order: [col('rowid')],
      limit: val(1000),
    }))
    if (!page.length) return
    at = Number(page.at(-1)!.id)
    yield page.flatMap((r) => {
      let body = String(r.body)
      if (body.includes(`"${KEPT}"`)) {
        let key = JSON.parse(body)[KEPT]
        let whole = key == null ? body : opts.kept?.(String(key))
        if (whole == null) throw new Error(`no archive holds the row ${key}`)
        body = whole
      }
      return [...body.matchAll(/"([0-9a-f]{64})"/g)].map((m) => m[1])
        .filter((sha) => files.has(sha) && files.get(sha) != Number(r.entity))
    })
  }
}

// The written-down addresses that are files, live or deleted.
let filed = (o: Erasing, comp: string): Files => {
  let wears = wearing(o)
  return new Map(
    o.driver.query(select({
      cols: [col('id'), col('eid')],
      from: table('entity'),
      where: among(col('eid'), array(loose(o.driver, 1_000_000))),
    })).filter((r) => wears(String(r.eid), comp))
      .map((r) => [String(r.eid), Number(r.id)]),
  )
}

/** Delete each file an erased value named that nothing names any longer.
 * Every row is asked before the write lock is taken; under it, only those
 * written since. Answers how many files went. */
export let eraseFiles = async (
  o: Erasing,
  { file, holders, mark, spared, tx, remove, window = 20, signal }: {
    /** the property of a file's own entity that holds its address */
    file: Holder
    /** every column that may name bytes (@yaks/blob `holders`) */
    holders: Holder[]
    /** what a saved deletion of the file's own row says afterwards */
    mark: Mark
    /** whether the host has a reason of its own to keep a file */
    spared?: (sha: string) => boolean | Promise<boolean>
    /** runs a body in one write transaction, lending it the write that clears
     * the live rows of these files without a recoverable copy */
    tx: <T>(
      body: (clear: (shas: string[]) => void) => Promise<T>,
    ) => Promise<T>
    /** remove one file's bytes */
    remove: (sha: string) => void | Promise<void>
    window?: number
    signal?: AbortSignal
  },
): Promise<number> => {
  let { driver, also = [] } = o
  let files = filed(o, file.comp)
  if (!files.size) return 0
  let refs = columns(driver, references(o.vocab))
  let named = columns(driver, holders)
  if (!logs(driver, [...refs, ...named])) {
    throw new Error('erasing files needs the log of written entities')
  }
  let at = newest(driver)
  // Drop from `files` what is named; what is left is free.
  let keep = (shas: Iterable<string>) => {
    for (let sha of shas) files.delete(sha)
  }
  let ask = function* (
    holders: Holder[],
    files: Files,
    by: 'id' | 'sha',
    only?: Expr,
  ) {
    for (let h of holders) {
      yield naming(driver, [h], files, (sha, id) => by == 'id' ? id : sha, only)
    }
  }
  let others = (files: Files, ids?: number[]) =>
    also.flatMap((k) => k.naming([...files.keys()], ids, [...files.values()]))
  let packs = tables(driver).includes(PACKS)
    ? driver.query(select({ cols: [col('object')], from: table(PACKS) }))
      .map((r) => String(r.object))
    : []
  keep(packs)
  for (
    let asked of [
      ask(refs, files, 'id'),
      ask(named, files, 'sha'),
      saved(o, files),
    ]
  ) {
    for (let found of asked) {
      keep(found)
      if (!files.size || signal?.aborted) return 0
      await sleep(0)
    }
  }
  keep(others(files))
  for (let sha of [...files.keys()]) if (await spared?.(sha)) files.delete(sha)
  let free = [...files], freed = 0
  for (let i = 0; i < free.length && !signal?.aborted; i += window) {
    if (i) await sleep(10)
    freed += await tx(async (clear) => {
      let mine: Files = new Map(free.slice(i, i + window))
      let since = wrote(driver, at)
      if (!since) {
        throw new Error('the log no longer says what was written meanwhile')
      }
      let again = [
        ...ask(branches(refs), mine, 'id', ofBranch()),
        ...ask(branches(named), mine, 'sha', ofBranch()),
      ].flat()
      if (since.size) {
        let ids = among(col('entity'), array([...since]))
        again.push(
          ...[
            ...ask(refs, mine, 'id', ids),
            ...ask(named, mine, 'sha', ids),
            ...saved(o, mine, ids),
          ].flat(),
          ...others(mine, [...since]),
        )
      }
      for (let sha of again) mine.delete(sha)
      let gone = [...mine.keys()]
      if (!gone.length) return 0
      erase(o, gone, [file], mark, () => clear(gone))
      // Under the lock, so no row comes to name bytes on their way out.
      for (let sha of gone) await remove(sha)
      return gone.length
    })
  }
  return freed
}
