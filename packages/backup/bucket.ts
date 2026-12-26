// A live bucket as part of a backup. Nothing stops its writers, so it is copied
// and then settled: listed again, copying what landed or moved meanwhile, until
// a listing and everything it names were copied.
import {
  standing,
  type Version,
  type Versions,
  versions,
} from '@yaks/blob/version'
import { mark, type Marks, marks } from './marks.ts'
import { encode } from './objects.ts'
import {
  entriesOf,
  type From,
  identity,
  type Member,
  memberOf,
  versionOf,
} from './packs.ts'
import { patient } from '@yaks/blob/object'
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
  let { gone, missing }: Settled = await new Response(entry.body).json()
  let left = new Set(gone)
  return {
    missing,
    stands: (version) => !left.has(mark(identity(version)).toString(16)),
  }
}

// ---- Paged copy: the same settling, one page per call, progress in checkpoints ----

type Kind = 'live' | 'keys' | 'heads' | 'missing'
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
  prefixes: string[]
  prefix: number
  pcursor?: string
  copied: number
  n: Record<Kind, number>
}

type Run = {
  work: Checkpoints
  state: Progress
  copied: Marks
  live: Marks
  keys: Marks
  pending: Record<'copied' | Kind, string[]>
}

let KINDS: Kind[] = ['live', 'keys', 'heads', 'missing']
let initial = (): Progress => ({
  seq: 0,
  turn: 1,
  stage: 'list',
  offset: 0,
  prefixes: [],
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
let hexes = (set: Marks, rows: string[]) => {
  for (let row of rows) set.addMark(BigInt(`0x${row}`))
}

/** A bucket copied the same way as `bucketEntries`, one unit of work per call:
 * one page of listing, one page of references, one page of a prefix, one
 * chunk of heads to verify, or the settled entry. The cursor it returns is
 * the call count; the progress itself lives in `work`, private to one night
 * and source, so a new source instance resumes where the last one stopped.
 *
 * Cost: a warm call writes one chunk per kind it touched plus the progress
 * record, about 24 bytes per object seen. A cold call replays the logged marks
 * once. Packs are cut per page, so a day's small files spread over N pages
 * make up to N packs where `bucketEntries` makes one. A version lost after
 * it was listed needs no unmarking: the settling sees its replacement, and a
 * copied version that is gone is simply left out of the restore. */
export let pagedFiles = (files: Files, pageSize = 1000): PagedSource => {
  let { name, bucket, skip = () => false, names = () => [] } = files
  // Versions lost after they were listed: the next call starts a new turn,
  // as `bucketEntries` does with its losses, so their replacements are copied.
  let lost = new Set<string>()
  let from: From = {
    name,
    bucket,
    lost: (version) => void lost.add(identity(version)),
  }
  let key = (...parts: (string | number)[]) =>
    ['files', name, ...parts].join('/')
  let held: Run | undefined

  let need = async <T>(work: Checkpoints, at: string): Promise<T> => {
    let value = await work.get<T>(at)
    if (value === undefined) {
      throw new Error(`backup checkpoint ${at} is missing`)
    }
    return value
  }

  let load = async (work: Checkpoints): Promise<Run> => {
    let state = (await work.get<Progress>(key('state'))) ?? initial()
    let run: Run = {
      work,
      state,
      copied: marks(),
      live: marks(),
      keys: marks(),
      pending: blank(),
    }
    for (let i = 0; i < state.copied; i++) {
      hexes(run.copied, await need<string[]>(work, key('copied', i)))
    }
    for (let i = 0; i < state.n.live; i++) {
      hexes(run.live, await need<string[]>(work, key(state.turn, 'live', i)))
    }
    for (let i = 0; i < state.n.keys; i++) {
      hexes(run.keys, await need<string[]>(work, key(state.turn, 'keys', i)))
    }
    return run
  }

  let flush = async (run: Run) => {
    let { state, pending, work } = run
    if (pending.copied.length) {
      await work.put(key('copied', state.copied), pending.copied)
      state.copied++
    }
    for (let kind of KINDS) {
      if (!pending[kind].length) continue
      await work.put(key(state.turn, kind, state.n[kind]), pending[kind])
      state.n[kind]++
    }
    run.pending = blank()
    await work.put(key('state'), state)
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

  let entriesFor = async (found: Version[]): Promise<SourceEntry[]> => {
    let entries: SourceEntry[] = []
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

  let restart = (run: Run) => {
    let s = run.state
    if (s.turn >= SETTLES) {
      throw new Error(`bucket ${name} kept changing under its backup`)
    }
    s.turn++
    s.stage = 'list'
    s.cursor = undefined
    s.offset = 0
    s.prefixes = []
    s.prefix = 0
    s.pcursor = undefined
    s.n = { live: 0, keys: 0, heads: 0, missing: 0 }
    run.live = marks()
    run.keys = marks()
  }

  let listing = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    let page = await patient(() =>
      bucket.list({ prefix: '', cursor: s.cursor, limit: pageSize })
    )
    let found = page.objects.filter((version) => see(run, version))
    s.cursor = page.truncated ? page.cursor : undefined
    if (!page.truncated) {
      s.stage = 'refs'
      s.offset = 0
    }
    return entriesFor(found)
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
      s.prefixes = [
        ...new Set((await headsOf(run)).flatMap(({ key }) => names(key))),
      ]
    }
    return entriesFor(found)
  }

  let naming = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    let prefix = s.prefixes[s.prefix]
    if (prefix === undefined) {
      s.stage = 'heads'
      s.offset = 0
      return []
    }
    let page = await patient(() =>
      bucket.list({ prefix, cursor: s.pcursor, limit: pageSize })
    )
    let found = page.objects.filter((version) => see(run, version))
    if (page.truncated) {
      s.pcursor = page.cursor
    } else {
      s.prefix++
      s.pcursor = undefined
    }
    return entriesFor(found)
  }

  // Each head chunk is checked once; a head that changed starts another turn.
  let checking = async (run: Run): Promise<SourceEntry[]> => {
    let s = run.state
    if (s.offset >= s.n.heads) {
      s.stage = 'done'
      return []
    }
    let rows = await need<string[]>(run.work, key(s.turn, 'heads', s.offset))
    s.offset++
    for (let row of rows) {
      let head = versionOf(JSON.parse(row))
      if (!same(head, await standing(bucket, head.key))) {
        restart(run)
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
      let run = held && held.work === work ? held : await load(work)
      if (cursor !== undefined && cursor !== String(run.state.seq)) {
        throw new Error(
          `backup of ${name} resumed at ${cursor}, but its checkpoint is ${run.state.seq}`,
        )
      }
      if (lost.size) {
        for (let id of lost) run.copied.deleteMark(mark(id))
        lost.clear()
        restart(run)
      }
      try {
        let entries = await advance(run)
        run.state.seq++
        await flush(run)
        held = run
        return run.state.stage == 'end'
          ? { entries }
          : { entries, next: String(run.state.seq) }
      } catch (e) {
        // Progress in memory may run ahead of what was written: read it again.
        held = undefined
        throw e
      }
    },
  }
}
