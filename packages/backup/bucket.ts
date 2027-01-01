// A live bucket as part of a backup. Nothing stops its writers, so it is copied
// and then settled: listed again, copying what landed or moved meanwhile, until
// a listing and everything it names were copied.
import {
  standing,
  type Version,
  versionPage,
  type Versions,
  versions,
} from '@yaks/blob/version'
import { MARK_BLOCK, type MarkBlocks, replayMarks } from './mark-log.ts'
import { mark, type Marks, marks } from './marks.ts'
import { decode, encode } from './objects.ts'
import { collect } from './streams.ts'
import {
  entriesOf,
  type From,
  identity,
  type Member,
  memberOf,
  versionOf,
} from './packs.ts'
import type { Checkpoints, PagedSource } from './paged-types.ts'
import type { Json, RestoredEntry, SourceEntry } from './types.ts'
export {
  fileEntry,
  filesOf,
  type From,
  type RestoredFile,
  SMALL,
} from './packs.ts'

/** A key something outside the bucket names, and what names it. */
export type Reference = { key: string; by: string }

/** A bucket to copy. */
export type Files = {
  /** what its files are restored by, whatever the bucket is called */
  name: string
  bucket: Versions
  /** a key the backup leaves out */
  skip?(key: string): boolean
  /** The prefixes holding what the object at this key names. Those objects are
   * written before it. A listing may pass a prefix before they land, so it is
   * listed again once the object is seen. */
  names?(key: string): string[]
  /** What the rest of the backup says is here, read after each settling. */
  references?(): AsyncIterable<Reference>
}

/** What settling found, kept as the bucket's last entry. */
export type Settled = {
  /** the marks of versions copied and then replaced or deleted */
  gone: string[]
  /** what is named and is not in the bucket */
  missing: Reference[]
}

/** The most times a bucket is listed again before the backup gives up. */
export let SETTLES = 8

let same = (a: Version, b: Version | null) => !!b && identity(a) == identity(b)

/** Every file of a bucket, then what settling found. */
export let bucketEntries = async function* (
  files: Files,
): AsyncGenerator<SourceEntry> {
  let { name, bucket, skip = () => false, names = () => [] } = files
  let copied = marks(), live = marks(), keys = marks()
  let heads: Version[] = []
  let losses = 0, missing: Reference[] = []
  let from: From = {
    name,
    bucket,
    lost: (version) => {
      losses++
      copied.delete(identity(version))
    },
  }
  let fresh = async function* (found: AsyncIterable<Version>) {
    for await (let version of found) {
      if (skip(version.key)) continue
      let id = identity(version)
      live.add(id)
      keys.add(version.key)
      if (copied.has(id)) continue
      copied.add(id)
      if (names(version.key).length) heads.push(version)
      yield version
    }
  }
  let referred = async function* () {
    let seen = new Set<string>()
    for await (let reference of files.references?.() ?? []) {
      let { key } = reference
      if (keys.has(key) || skip(key) || seen.has(key)) continue
      seen.add(key)
      let version = await standing(bucket, key)
      if (version) yield version
      else missing.push(reference)
    }
  }
  let pass = async function* () {
    live = marks()
    keys = marks()
    heads = []
    missing = []
    losses = 0
    yield* entriesOf(from, fresh(versions(bucket)))
  }
  let stood = async () => {
    for (let head of heads) {
      if (!same(head, await standing(bucket, head.key))) return false
    }
    return !losses
  }

  yield* pass()
  for (let turn = 1;; turn++) {
    if (turn > SETTLES) {
      throw new Error(`bucket ${name} kept changing under its backup`)
    }
    yield* pass()
    yield* entriesOf(from, fresh(referred()))
    for (let prefix of new Set(heads.flatMap(({ key }) => names(key)))) {
      yield* entriesOf(from, fresh(versions(bucket, prefix)))
    }
    if (await stood()) break
  }

  let gone: string[] = [], count = 0
  for (let one of copied.all()) {
    if (live.holds(one)) count++
    else gone.push(one.toString(16))
  }
  let settled: Settled = { gone, missing }
  yield {
    name: `files/${name}/settled`,
    count,
    compression: 'gzip',
    metadata: { bucket: name, settled: true, missing: missing.length },
    open: () => new Blob([encode(settled) as BlobPart]).stream(),
  }
}

/** The settling a restored entry holds, or nothing where it is something else.
 * It comes after the bucket's files: put back only those that `stands`. */
export let settledOf = async (
  entry: Pick<RestoredEntry, 'body'> & { metadata?: Json },
): Promise<
  { missing: Reference[]; stands(version: Version): boolean } | undefined
> => {
  let about = entry.metadata as { settled?: boolean } | undefined
  if (!about?.settled) return
  let { gone, missing } = decode<Settled>(
    await collect(entry.body, 64 * 1024 * 1024),
  )
  if (
    !Array.isArray(gone) ||
    gone.some((mark) =>
      typeof mark !== 'string' || !/^[a-f0-9]{1,16}$/.test(mark)
    ) ||
    !Array.isArray(missing) ||
    missing.some((ref) =>
      typeof ref?.key !== 'string' || typeof ref.by !== 'string'
    )
  ) {
    throw new Error('invalid backup bucket settlement')
  }
  let left = new Set(gone)
  return {
    missing,
    stands: (version) => !left.has(mark(identity(version)).toString(16)),
  }
}

// ---- Paged copy: the same settling, one page per call, progress in checkpoints ----

type MarkKind = 'copied' | 'live' | 'keys'
type Kind = Exclude<MarkKind, 'copied'> | 'heads' | 'missing'
type Stage = 'list' | 'refs' | 'names' | 'heads' | 'done' | 'end'

/** Where a copy stands. Kept small in its checkpoint; the marks it names are
 * logged beside it, one chunk per kind per page, so a restart resumes at the
 * last page written. */
type Progress = {
  seq: number
  turn: number
  stage: Stage
  cursor?: string
  offset: number
  prefix: number
  pcursor?: string
  copied: number
  /** a version listed this turn was gone before it was read */
  lost?: boolean
  n: Record<Kind, number>
  blocks?: Record<string, MarkBlocks>
}

type Run = {
  work: Checkpoints
  state: Progress
  copied: Marks
  live: Marks
  keys: Marks
  /** what this turn's heads name, once read */
  prefixes?: string[]
  pending: Record<MarkKind | Kind, string[]>
  tails: Partial<Record<MarkKind, string[]>>
}

let MARKS: MarkKind[] = ['copied', 'live', 'keys']
let initial = (): Progress => ({
  seq: 0,
  turn: 1,
  stage: 'list',
  offset: 0,
  prefix: 0,
  copied: 0,
  n: { live: 0, keys: 0, heads: 0, missing: 0 },
})
let blank = (): Run['pending'] => ({
  copied: [],
  live: [],
  keys: [],
  heads: [],
  missing: [],
})
// How many prefixes one page lists.
let PREFIXES = 20

/** A bucket copied the same way as `bucketEntries`, a page at a time: a page of
 * the listing, of references, of what heads name or of heads to check, then the
 * settled entry. Each cursor names its own saved progress, so a page asked for
 * again, because what it gave was never kept, is given again.
 *
 * A page writes mark chunks and a progress record. Completed blocks of chunks
 * reduce the requests needed to resume from that record. Packs are cut within
 * a page. */
export let pagedFiles = (files: Files, pageSize = 1000): PagedSource => {
  let { name, bucket, skip = () => false, names = () => [] } = files
  let key = (...parts: (string | number)[]) =>
    ['files', name, ...parts].join('/')
  let held: Run | undefined
  let chunkOf = ({ turn }: Progress, kind: MarkKind) => (i: number) =>
    kind == 'copied' ? key(kind, i) : key(turn, kind, i)
  let logOf = ({ turn }: Progress, kind: MarkKind) =>
    kind == 'copied' ? kind : `${turn}/${kind}`
  let countOf = (s: Progress, kind: MarkKind) =>
    kind == 'copied' ? s.copied : s.n[kind]

  let need = async <T>(work: Checkpoints, at: string): Promise<T> => {
    let value = await work.get<T>(at)
    if (value === undefined) {
      throw new Error(`backup checkpoint ${at} is missing`)
    }
    return value
  }

  let load = async (
    work: Checkpoints,
    cursor: string | undefined,
  ): Promise<Run> => {
    let state = cursor === undefined
      ? initial()
      : await need<Progress>(work, key('at', cursor))
    let run: Run = {
      work,
      state,
      copied: marks(),
      live: marks(),
      keys: marks(),
      pending: blank(),
      tails: {},
    }
    for (let kind of MARKS) {
      run.tails[kind] = await replayMarks(
        work,
        need,
        run[kind],
        countOf(state, kind),
        chunkOf(state, kind),
        state.blocks?.[logOf(state, kind)],
      )
    }
    return run
  }

  // The chunks first: until the progress naming them is written, the page
  // before stands and writes them again.
  let flush = async (run: Run) => {
    let { state, pending, work } = run
    for (let kind of MARKS) {
      if (!pending[kind].length) continue
      let count = countOf(state, kind)
      let rows = pending[kind]
      await work.put(chunkOf(state, kind)(count), rows)
      let tail = run.tails[kind] ?? []
      run.tails[kind] = tail.concat(rows)
      if ((count + 1) % MARK_BLOCK == 0) {
        let block = key('block', kind, state.seq + 1)
        await work.put(block, run.tails[kind])
        let blocks = (state.blocks ??= {})[logOf(state, kind)] ??= {}
        blocks[count + 1 - MARK_BLOCK] = block
        run.tails[kind] = []
      }
      if (kind == 'copied') state.copied++
      else state.n[kind]++
    }
    for (let kind of ['heads', 'missing'] as const) {
      if (!pending[kind].length) continue
      await work.put(key(state.turn, kind, state.n[kind]), pending[kind])
      state.n[kind]++
    }
    run.pending = blank()
    state.seq++
    await work.put(key('at', state.seq), state)
  }

  let note = (run: Run, set: 'copied' | 'live' | 'keys', text: string) => {
    let value = mark(text)
    run[set].addMark(value)
    run.pending[set].push(value.toString(16))
  }

  // The same rule as `bucketEntries`: a version is copied once per night, and
  // only a new one is a head whose names must be verified.
  let see = (run: Run, version: Version): boolean => {
    if (skip(version.key)) return false
    let id = identity(version)
    note(run, 'live', id)
    note(run, 'keys', version.key)
    if (run.copied.holds(mark(id))) return false
    note(run, 'copied', id)
    if (names(version.key).length) {
      run.pending.heads.push(JSON.stringify(memberOf(version)))
    }
    return true
  }

  // What is lost is noted under the cursor after this page, before the entry
  // is left out: the page after it is asked for only once these are kept.
  let entriesFor = async (
    run: Run,
    found: Version[],
  ): Promise<SourceEntry[]> => {
    let entries: SourceEntry[] = []
    let { work } = run, after = run.state.seq + 1
    let from: From = {
      name,
      bucket,
      lost: () => work.put(key('lost', after), true),
    }
    let each = async function* () {
      yield* found
    }
    for await (let entry of entriesOf(from, each())) entries.push(entry)
    return entries
  }

  let headsOf = async (run: Run): Promise<Member[]> => {
    let rows = [...run.pending.heads]
    for (let i = 0; i < run.state.n.heads; i++) {
      rows.push(
        ...(await need<string[]>(run.work, key(run.state.turn, 'heads', i))),
      )
    }
    return rows.map((row) => JSON.parse(row))
  }

  let again = (run: Run) => {
    let s = run.state
    if (s.turn > SETTLES) {
      throw new Error(`bucket ${name} kept changing under its backup`)
    }
    s.turn++
    s.stage = 'list'
    s.cursor = undefined
    s.offset = 0
    s.prefix = 0
    s.pcursor = undefined
    s.lost = undefined
    s.n = { live: 0, keys: 0, heads: 0, missing: 0 }
    run.live = marks()
    run.keys = marks()
    run.prefixes = undefined
    if (s.blocks) {
      s.blocks = s.blocks.copied ? { copied: s.blocks.copied } : undefined
    }
    run.tails = { copied: run.tails.copied }
    run.pending = { ...blank(), copied: run.pending.copied }
  }

  let listing = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    let page = await versionPage(bucket, {
      prefix: '',
      cursor: s.cursor,
      limit: pageSize,
    })
    let found = page.found.filter((version) => see(run, version))
    let entries = await entriesFor(run, found)
    s.cursor = page.next
    if (page.next) return entries
    // The first listing only copies: what moved while it did is settled by the
    // turns after it.
    if (s.turn == 1) again(run)
    else s.stage = 'refs'
    return entries
  }

  let referring = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    let found: Version[] = [], seen = 0, took = 0, more = false
    for await (let reference of files.references?.() ?? []) {
      if (seen++ < s.offset) continue
      s.offset = seen
      if (run.keys.has(reference.key) || skip(reference.key)) continue
      let version = await standing(bucket, reference.key)
      if (version) {
        if (see(run, version)) found.push(version)
      } else {
        run.pending.missing.push(JSON.stringify(reference))
      }
      if (++took == pageSize) {
        more = true
        break
      }
    }
    if (!more) {
      s.stage = 'names'
      s.offset = 0
      s.prefix = 0
      s.pcursor = undefined
      await run.work.put(key(s.turn, 'prefixes'), [
        ...new Set((await headsOf(run)).flatMap(({ key }) => names(key))),
      ])
    }
    return entriesFor(run, found)
  }

  let naming = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    let prefixes = run.prefixes ??= await need<string[]>(
      run.work,
      key(s.turn, 'prefixes'),
    )
    let found: Version[] = []
    for (let n = 0; n < PREFIXES && found.length < pageSize; n++) {
      let prefix = prefixes[s.prefix]
      if (prefix === undefined) {
        s.stage = 'heads'
        s.offset = 0
        break
      }
      let page = await versionPage(bucket, {
        prefix,
        cursor: s.pcursor,
        limit: pageSize,
      })
      found.push(...page.found.filter((version) => see(run, version)))
      s.pcursor = page.next
      if (!page.next) s.prefix++
    }
    return entriesFor(run, found)
  }

  // Each head chunk is checked once; a head that changed starts another turn.
  let checking = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    if (s.offset >= s.n.heads) {
      if (s.lost) again(run)
      else s.stage = 'done'
      return []
    }
    let rows = await need<string[]>(run.work, key(s.turn, 'heads', s.offset))
    s.offset++
    for (let row of rows) {
      let head = versionOf(JSON.parse(row))
      if (!same(head, await standing(bucket, head.key))) {
        again(run)
        return []
      }
    }
    return []
  }

  let settling = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    let gone: string[] = [], count = 0
    for (let one of run.copied.all()) {
      if (run.live.holds(one)) count++
      else gone.push(one.toString(16))
    }
    let missing: Reference[] = []
    for (let i = 0; i < s.n.missing; i++) {
      let rows = await need<string[]>(run.work, key(s.turn, 'missing', i))
      for (let row of rows) missing.push(JSON.parse(row))
    }
    let settled: Settled = { gone, missing }
    s.stage = 'end'
    return [{
      name: key('settled'),
      count,
      compression: 'gzip',
      metadata: { bucket: name, settled: true, missing: missing.length },
      open: () => new Blob([encode(settled) as BlobPart]).stream(),
    }]
  }

  let advance = (run: Run): Promise<SourceEntry[]> => {
    switch (run.state.stage) {
      case 'list':
        return listing(run)
      case 'refs':
        return referring(run)
      case 'names':
        return naming(run)
      case 'heads':
        return checking(run)
      case 'done':
        return settling(run)
      default:
        return Promise.resolve([])
    }
  }

  return {
    id: `files:${name}`,
    compatibility: 'files-1',
    page: async (cursor, work) => {
      let run = held?.work === work && String(held.state.seq) === cursor
        ? held
        : await load(work, cursor)
      // Progress in memory runs ahead of what is written until it is flushed.
      held = undefined
      if (cursor !== undefined && await work.get(key('lost', cursor))) {
        run.state.lost = true
      }
      let entries = await advance(run)
      await flush(run)
      held = run
      return run.state.stage == 'end'
        ? { entries }
        : { entries, next: String(run.state.seq) }
    },
  }
}
