// The data an app comes with (T-34327). A `seed.json` beside index.html, or a
// `seed/` folder of `*.json` files, each holding a list of bundles in the wire
// shape `graph_apply` takes. A release applies them to the app's store on the
// first deploy that finds them, and again in the space an `app_install` copies
// the app into, so a person opening a new app finds it furnished instead of
// blank. A later release whose seed changed brings the seeded rows up to date
// where nobody changed them since (@yaks/platform/reseed), so a redeploy never
// writes over what a person changed.
//
// YAML or JSON, read through one door (@yaks/yaml, M-34605): every JSON file
// is a YAML file, so a seed already written stays a seed and `.yml` is simply
// the format that is also legible.
//
// A folder as well as a file, because the data is the large thing here. Owner,
// 2026-09-05: "i noticed the agent was struggling with the very large seed data
// json it was making for its custom loader. so if the seed data could be a
// seed.json file or a seed/*.json folder, that might help." An agent writes it
// a call at a time and the pieces are one batch: filename order, applied
// atomically, aliases resolving across files, so a bundle in
// `seed/02-menu.json` may point at an entity `seed/01-places.json` minted.
//
// The files are the app's inside, like vocab.json and worker.js: deployed,
// never served to the web (apps.ts manifest).
//
// The reading is the seed's only where `seedy` and the once-only mark are. The
// rest — the order, the aliases across files, the file a refusal is blamed on —
// is what `store_load` applies on demand out of any path in the app (tools.ts,
// T-34392), so a dataset already written there goes into the store without
// being a seed at all. A `.csv` at that path is the same reading of a
// spreadsheet — one row per bundle, once the caller has said which component a
// row is (csv.ts, T-34393).
//
// One batch is one transaction, and a store answers nothing else while it
// writes one: the runtime resets a Durable Object whose write outlasts its
// storage timeout, taking every request in flight with it. So a batch is never
// bigger than a part (`parts`). A seed is one part at most; a load bigger than
// one is written a part per batch, each whole or not at all.
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { CallError } from '@yaks/tools/errors'
import { read } from '@yaks/yaml'
import { type Sheet, sheet } from './csv.ts'
import { refuse } from '@yaks/tools/arguments'
import { seedy } from '@yaks/platform/files'
import { Pending, ROOM } from '@yaks/api/log'

/** What a seed is written in: YAML first — the warm path (M-34605) — then
 * JSON, which YAML reads anyway, and a spreadsheet (csv.ts). */
let DATA = ['.yml', '.json', '.csv']

/** Whether `file` is one a load `path` names: the file itself, or any `*.json`
 * or `*.csv` under it when the path is a folder. A path naming something that
 * is neither still matches, and the parser refuses it in its own name. */
export let asked = (path: string, file: string) => {
  let p = path.replace(/^\/+|\/+$/g, '')
  return p != '' &&
    (file == p ||
      (file.startsWith(`${p}/`) && DATA.some((e) => file.endsWith(e))))
}

/** One file of an app's, as this reads it. */
export type Text = { path: string; text: string }

/** One bundle of a seed, remembering where it was written — a refusal names
 * the word that was wrong and never the entry that carried it, so the entry is
 * this side's to remember. */
export type Sown = { file: string; index: number; bundle: Bundle }

/** A bundle's place, as a refusal names it. */
export let at = (one: Sown) => `${one.file}[${one.index}]`

let SHAPE = 'Use a top-level array of graph bundles in JSON or YAML. ' +
  'For example, [{"entity":{"eid":"$note"},"doc":{"title":"Welcome"}}].'

// One file's bundles, refused in the file's own name: an agent that wrote ten
// of them needs to know which one it mistyped, and the parser is the only place
// that still knows.
let bundles = (file: string, text: string): Bundle[] => {
  let held: unknown
  try {
    held = read(text, file)
  } catch (e) {
    throw refuse('arguments', `${(e as Error).message} — ${SHAPE}`)
  }
  if (!Array.isArray(held)) {
    let shape = held == null
      ? 'null'
      : typeof held == 'object'
      ? 'an object'
      : `a ${typeof held}`
    let fix = held && typeof held == 'object'
      ? ' Put a single bundle inside square brackets. If an object wraps a list of bundles, use the list as the whole file.'
      : ''
    throw refuse(
      'arguments',
      `${file} is not a list. It contains ${shape}. ${SHAPE}${fix}`,
    )
  }
  held.forEach((one, i) => {
    if (!one || typeof one != 'object' || Array.isArray(one)) {
      throw refuse('arguments', `${file}[${i}] is not a bundle — ${SHAPE}`)
    }
  })
  return held as Bundle[]
}

/**
 * Every bundle these files hold, in the order it is applied: the files sorted
 * by name, each file's bundles in the order it wrote them. `seed.json` sorts
 * before `seed/…` on its own — `.` is below `/` — so one file and a folder
 * together still have one order.
 *
 * A `.csv` is the same data written as a spreadsheet, and `as` is what turns
 * one row into one bundle (csv.ts). A file that is neither is refused as the
 * JSON it is not.
 */
export let loaded = (files: Text[], as?: Sheet): Sown[] =>
  [...files]
    .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .flatMap((f) =>
      f.path.endsWith('.csv')
        ? sheet(f.path, f.text, as)
        : bundles(f.path, f.text)
          .map((bundle, index) => ({ file: f.path, index, bundle }))
    )

/** A seed's bundles with each `$alias` they mint named for `salt` instead,
 * so applying the seed again writes the rows it wrote before rather than new
 * ones: how a preview's store takes an edited seed (preview.ts).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { derivedEid } from '@yaks/graph/identity'
 * let note = derivedEid('seed|s|$note')
 * let sown = [
 *   { entity: { eid: '$note' }, doc: { title: 'A note' } },
 *   { entity: { eid: '$pin' }, pin: { on: '$note' } },
 * ].map((bundle, index) => ({ file: 'seed.json', index, bundle }))
 * assertEquals(pinned(sown, 's'), [
 *   { entity: { eid: note }, doc: { title: 'A note' } },
 *   { entity: { eid: derivedEid('seed|s|$pin') }, pin: { on: note } },
 * ])
 * ```
 */
export let pinned = (sown: Sown[], salt: string): Bundle[] => {
  let aliases = new Set(
    sown.map((s) => s.bundle.entity?.eid).filter((eid) =>
      typeof eid == 'string' && eid.startsWith('$')
    ),
  )
  let named = (value: unknown): unknown =>
    typeof value == 'string'
      ? aliases.has(value) ? derivedEid(`seed|${salt}|${value}`) : value
      : Array.isArray(value)
      ? value.map(named)
      : value && typeof value == 'object'
      ? Object.fromEntries(
        Object.entries(value).map(([key, v]) => [key, named(v)]),
      )
      : value
  return sown.map((s) => named(s.bundle) as Bundle)
}

/** Every bundle an app's seed holds — the seed files among its own, read as
 * one. */
export let sown = (files: Text[]): Sown[] =>
  loaded(files.filter((f) => seedy(f.path)))

/** The most bundles one batch carries: few enough that the busiest store, with
 * rules on every write and players on every socket, writes them in seconds. */
export let PART = 2_000

/** What one part holds at most, as a refusal says it. */
export let CARRIES = `${PART} entities or ${ROOM / 1_000_000} MB`

let utf8 = new TextEncoder()

/**
 * The batches a load is written in, in order: each at most {@link PART}
 * bundles, and small enough for the store's write log to keep before it
 * applies it (@yaks/api/log `ROOM`), so a reset mid-write loses nothing and a
 * resend is not applied twice. A bundle bigger than the log is a part of its
 * own.
 */
export let parts = (all: Sown[]): Sown[][] => {
  let cut: Sown[][] = []
  let bytes = 0
  for (let one of all) {
    // The bundle and the comma after it; a part's body is `[` these `]`.
    let size = utf8.encode(JSON.stringify(one.bundle)).length + 1
    let last = cut.at(-1)
    if (!last || last.length == PART || bytes + size > ROOM) {
      cut.push([one])
      bytes = size + 1
    } else {
      last.push(one)
      bytes += size
    }
  }
  return cut
}

/** The door a seed is written through: a batch in, the refusal's own sentence
 * out, or null when the store took it. `check` asks only whether it would —
 * every phase runs and the transaction rolls back. A batch the store kept but
 * has not applied yet throws (@yaks/api/log `Pending`): it is neither taken nor
 * refused, and sending it again would only wait beside it. */
export type Applying = (
  bundles: Bundle[],
  check: boolean,
) => Promise<string | null>

// Which bundle the store refused. The refusal names the word that was wrong,
// never the entry that carried it, so the batch is asked again as prefixes —
// `?check=1`, which writes nothing — and the shortest prefix refused in the
// same words ends at the bundle that caused it. Binary search, because a seed
// is exactly the large thing this feature exists for and a bundle-at-a-time
// walk of ten thousand of them is ten thousand round trips.
//
// A bundle that names an alias a later one mints reads as a refusal of its own
// until that one is in the prefix, so blame lands on the later of the two.
// Rare, and the sentence is right either way; the whole batch refusing is what
// is being explained.
let blamed = async (
  all: Sown[],
  apply: Applying,
  said: string,
): Promise<Sown> => {
  let lo = 1
  let hi = all.length
  while (lo < hi) {
    let mid = (lo + hi) >> 1
    let no = await apply(all.slice(0, mid).map((s) => s.bundle), true)
    if (no == said) hi = mid
    else lo = mid + 1
  }
  return all[lo - 1]
}

/**
 * The bundles applied, as one atomic batch. Answers the ones it wrote, empty
 * where there were none. A refusal throws with the refusal's own sentence and
 * the file and index of the bundle it was about, which is what an agent needs
 * to fix the file it wrote.
 */
export let load = async (all: Sown[], apply: Applying): Promise<Sown[]> => {
  if (!all.length) return all
  let no = await apply(all.map((s) => s.bundle), false)
  if (no == null) return all
  throw refuse(
    'arguments',
    `${at(await blamed(all, apply, no))} was refused: ${no}`,
  )
}

/** How long one call goes on writing parts: the wait a tool call is given
 * elsewhere on the platform (sandbox_wait). A load that outlasts it stops
 * between parts and says where it goes on. */
export let STINT = 60_000

/** What a call wrote of a load cut into parts: the bundles, and the last part
 * written, counting from 1. */
export type Wrote = { wrote: Sown[]; last: number }

/** Parts `from` to `last`, as an answer says them.
 *
 * ```ts
 * span(2, 2) // 'part 2'
 * span(1, 3) // 'parts 1–3'
 * ```
 */
export let span = (from: number, last: number) =>
  from == last ? `part ${from}` : `parts ${from}–${last}`

/**
 * The parts of a load from part `from` on, each one batch, in order, until all
 * are written or {@link STINT} has passed — checked between parts, so a call
 * writes one part at least. A part is whole or not at all; the load is not,
 * once it is more than one. So a part that fails says what its predecessors
 * in this call already wrote, and where the load goes on: from the refused
 * part once the file is fixed, or from the part after one the store kept to
 * apply later (@yaks/api/log `Pending`).
 */
export let loadParts = async (
  cut: Sown[][],
  from: number,
  apply: Applying,
  now = Date.now,
): Promise<Wrote> => {
  let until = now() + STINT
  let wrote: Sown[] = []
  let last = from - 1
  for (let part of cut.slice(from - 1)) {
    if (last >= from && now() > until) break
    let n = last + 1
    try {
      wrote.push(...await load(part, apply))
    } catch (e) {
      // What this call wrote before part n, and where the load goes on: words
      // a load of one part, which is one batch as it always was, never needs.
      let said = (on: string | false) => {
        let words = [
          last >= from &&
          `${span(from, last)} of ${cut.length} (${wrote.length} of its ` +
            `entities) went in before part ${n}`,
          on,
        ].filter(Boolean)
        return cut.length > 1 && words.length ? ` — ${words.join('; ')}` : ''
      }
      if (e instanceof Pending) {
        throw new Pending(
          e.message + said(n < cut.length && `part: ${n + 1} goes on after it`),
        )
      }
      if (e instanceof CallError) {
        throw refuse(e.code, e.message + said(`fix it and part: ${n} goes on`))
      }
      throw e
    }
    last = n
  }
  return { wrote, last }
}

/** The app's seed applied, once — the whole of it as one batch, so a seed is
 * one part at most. The rest of a dataset is data, which `store_load` writes a
 * part at a time. */
export let sow = async (files: Text[], apply: Applying): Promise<Sown[]> => {
  let all = sown(files)
  let [, more] = parts(all)
  if (more) {
    throw refuse(
      'limit',
      `the seed holds ${all.length} entities, more than one write carries ` +
        `(${CARRIES}) — keep the seed to what a new copy of the app opens ` +
        'with, and put the rest in a data folder for store_load',
    )
  }
  return await load(all, apply)
}
