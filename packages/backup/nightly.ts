// One backup each UTC night, made in short steps that go on from what the last
// one saved. A step that is cut off costs the page it was on: the reuse index
// already holds what that page finished. The root is written last and saved
// before it is anchored, so a night cut off between the two anchors that root.
import { type Clock, lanes, system } from '@yaks/fp'
import { fresh, listing, rooted, settling } from './backup.ts'
import { counted, type Listed, paging } from './inventory.ts'
import { decode, encode, sealer, writing } from './objects.ts'
import type { Checkpoints, PagedSource } from './paged-types.ts'
import { collect } from './streams.ts'
import { planting } from './tree.ts'
import type {
  Anchor,
  Cut,
  Destination,
  RestoredEntry,
  Reuse,
  Root,
  SourceEntry,
  Tree,
} from './types.ts'

let DAY = 86_400_000
/** How long a night can be restored from its start. */
export let USABLE_MS: number = 12 * DAY
/** How long each part is locked. A part is reused while what is left of this
 * covers a new night, so it is renewed by its 13th day. */
export let RETAIN_MS: number = 25 * DAY
/** How long a step takes pages for. */
export let STEP_MS: number = 60_000
/** The failures in a row after which a night still under way is reported. */
export let TRIES = 5
// Parts held in memory at once stay well inside a Worker's 128 MB.
let LANES = 3

export type Missing = { name: string; reason: string }

/** The entry listing what a night could not copy, after every other one. */
export let MISSING: string = 'backup/missing'

/** What a restored {@link MISSING} entry lists. */
export let missingOf = async (
  { body }: Pick<RestoredEntry, 'body'>,
): Promise<Missing[]> => {
  let list = decode<Missing[]>(await collect(body, 64 * 1024 * 1024))
  if (
    !Array.isArray(list) ||
    list.some((one) =>
      typeof one?.name != 'string' || typeof one.reason != 'string'
    )
  ) throw new Error('invalid list of what a backup is missing')
  return list
}

/** What a monitor apart from the scheduler hears. It names no store. */
export type Receipt = {
  /** the UTC date, `2026-12-26` */
  night: string
  status: 'complete' | 'incomplete' | 'failed'
  expiresAt?: string
  missing?: number
  reason?: string
}

/** A night's saved progress. */
export type Night = {
  night: string
  recipients: string[]
  createdAt: string
  cut: Cut
  /** the source being copied, by its place, and where in it */
  source: number
  cursor?: string
  /** the unfinished inventory tree */
  levels: Tree[][]
  entries: number
  bytes: number
  /** the earliest expiry of what it names */
  minimum: string
  missing: Missing[]
  /** failures since the last page */
  failures: number
  /** the source commit serving as it began */
  commit?: string
  root?: Root
  ended?: Receipt['status']
  reason?: string
  /** the monitor has the receipt of how it ended */
  told?: boolean
}

/** One saved value, written only over the one that was read. */
export type Saved<T> = {
  read(): Promise<{ value: T; tag: string } | undefined>
  /** The new tag, or nothing where another writer came first. */
  write(value: T, tag?: string): Promise<string | undefined>
}

export type Nightly = {
  id: string
  compatibility: string
  /** Copied in order. What names a file comes before the files. */
  sources: PagedSource[]
  destination: Pick<Destination, 'put'>
  anchor(night: string): Pick<Anchor, 'record'>
  /** The recovery keys in effect, resolved by the host and never by a caller. */
  recipients(): Promise<readonly string[]>
  /** Read before a night's first entry. */
  cut(): Promise<Cut>
  /** The source commit of the code that writes the data, for a restore to
   * deploy; nothing where the host can't say. */
  commit?(): Promise<string | undefined>
  saved: Saved<Night>
  /** A source's own progress, apart from every other night's. */
  work(night: string, source: string): Checkpoints
  reuse: Reuse
  tell(receipt: Receipt): Promise<void>
  clock?: Partial<Clock>
}

/** Where a step left things: `more` asks for another at once. */
export type Step = { night: string; more: boolean; status?: Receipt['status'] }

/** Another run moved this night on. */
export class Overtaken extends Error {
  constructor() {
    super('another run is making this backup')
  }
}

let dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)
let after = (from: string, ms: number) =>
  new Date(Date.parse(from) + ms).toISOString()

let receiptOf = (n: Night): Receipt => ({
  night: n.night,
  status: n.ended!,
  ...n.root ? { expiresAt: n.minimum } : {},
  ...n.missing.length ? { missing: n.missing.length } : {},
  ...n.reason ? { reason: n.reason } : {},
})

/** Take the night one step on. Only today's night is ever begun, so nights
 * missed while this was off are not made up. */
export let step = async (host: Nightly): Promise<Step> => {
  let clock: Clock = { ...system, ...host.clock }
  let began = clock.now(), today = dateOf(began)
  let held = await host.saved.read()
  let night = held?.value, tag = held?.tag
  let save = async (next: Night) => {
    let saved = await host.saved.write(next, tag)
    if (saved === undefined) throw new Overtaken()
    night = next
    tag = saved
    return next
  }
  let finish = async (n: Night): Promise<Step> => {
    await host.tell(receiptOf(n))
    await save({ ...n, told: true })
    return { night: n.night, more: n.night < today, status: n.ended }
  }

  if (night?.ended && !night.told) return await finish(night)
  if (night?.ended && night.night >= today) {
    return { night: night.night, more: false, status: night.ended }
  }
  if (!night || night.ended) {
    let begin = async () => {
      let recipients = [...new Set(await host.recipients())].sort()
      sealer(recipients)
      return {
        recipients,
        cut: await host.cut(),
        commit: await host.commit?.(),
      }
    }
    let { recipients, cut, commit } = await begin().catch(async (error) => {
      let reason = `it could not begin: ${(error as Error).message}`
      await host.tell({ night: today, status: 'failed', reason })
      throw error
    })
    let createdAt = new Date(clock.now()).toISOString()
    night = await save({
      night: today,
      recipients,
      createdAt,
      cut,
      ...commit ? { commit } : {},
      source: 0,
      levels: [],
      entries: 0,
      bytes: 0,
      minimum: after(createdAt, USABLE_MS),
      missing: [],
      failures: 0,
    })
  }

  // One for each source a step, which may keep what it read by it.
  let works = new Map<string, Checkpoints>()
  let workOf = (n: Night, source: string) => {
    let work = works.get(source) ?? host.work(n.night, source)
    works.set(source, work)
    return work
  }
  let late = (n: Night) => {
    try {
      fresh(n.cut, clock.now())
    } catch (error) {
      return (error as Error).message
    }
  }
  try {
    while (!night.root) {
      let reason = late(night)
      if (reason) {
        return await finish(await save({ ...night, ended: 'failed', reason }))
      }
      if (night.source < host.sources.length) {
        night = await save(await paged(host, clock, night, workOf))
        if (clock.now() - began >= STEP_MS) {
          return { night: night.night, more: true }
        }
      } else night = await save(await rooting(host, clock, night))
    }
    await host.anchor(night.night).record(night.root)
    return await finish(
      await save({
        ...night,
        ended: night.missing.length ? 'incomplete' : 'complete',
      }),
    )
  } catch (error) {
    if (error instanceof Overtaken || night.ended) throw error
    let failures = night.failures + 1
    await save({ ...night, failures })
    // Told once a run of failures, while the night is still tried.
    if (failures == TRIES) {
      let at = host.sources[night.source]?.id ?? 'the root'
      await host.tell({
        night: night.night,
        status: 'failed',
        reason: `copying ${at} failed ${TRIES} times in a row`,
      })
    }
    throw error
  }
}

let writerOf = (host: Nightly, clock: Clock, n: Night, until: string) =>
  writing(sealer(n.recipients), host.destination, until, clock)

// Add rows to the inventory, all of them written.
let added = async (
  host: Nightly,
  clock: Clock,
  n: Night,
  rows: Listed[],
): Promise<Night> => {
  let levels = structuredClone(n.levels)
  let write = writerOf(host, clock, n, after(n.createdAt, RETAIN_MS))
  let page = paging(planting(write, levels))
  let { entries, bytes, minimum } = n
  for (let row of rows) {
    await page.add(row)
    entries = counted(entries + 1)
    bytes = counted(bytes + row.bytes)
    if (row.expiresAt < minimum) minimum = row.expiresAt
  }
  await page.flush()
  return { ...n, levels, entries, bytes, minimum }
}

let listed = (host: Nightly, clock: Clock, n: Night) => {
  let retainUntil = after(n.createdAt, RETAIN_MS)
  return settling(listing(
    {
      id: host.id,
      compatibility: host.compatibility,
      entries: (async function* () {})(),
    },
    n.recipients,
    { expiresAt: after(n.createdAt, USABLE_MS), reuse: host.reuse },
    writerOf(host, clock, n, retainUntil),
    retainUntil,
  ))
}

// Copy one page of the source it is on.
let paged = async (
  host: Nightly,
  clock: Clock,
  n: Night,
  workOf: (n: Night, source: string) => Checkpoints,
): Promise<Night> => {
  let source = host.sources[n.source]
  let { entries, next } = await source.page(
    n.cursor,
    workOf(n, source.id),
  )
  if (next !== undefined && next === n.cursor) {
    throw new Error(`${source.id} did not move on`)
  }
  let list = listed(host, clock, n)
  let rows: (Listed | undefined)[] = [], missing: (Missing | undefined)[] = []
  let failed: { error: unknown } | undefined
  // Each lane ends before a failure is thrown, so nothing is left uploading.
  await lanes(LANES)([...entries.entries()], async ([i, entry]) => {
    if (failed) return
    try {
      rows[i] = await list(entry)
    } catch (error) {
      let reason = entry.unavailable?.(error)
      if (reason === undefined) failed ??= { error }
      else missing[i] = { name: entry.name, reason }
    }
  })
  if (failed) throw failed.error
  let moved = await added(host, clock, n, rows.filter((row) => !!row))
  return {
    ...moved,
    missing: [...n.missing, ...missing.filter((one) => !!one)],
    failures: 0,
    source: next === undefined ? n.source + 1 : n.source,
    cursor: next,
  }
}

let rooting = async (
  host: Nightly,
  clock: Clock,
  n: Night,
): Promise<Night> => {
  if (n.missing.length) {
    let entry: SourceEntry = {
      name: MISSING,
      count: n.missing.length,
      compression: 'gzip',
      metadata: { missing: n.missing.length },
      open: () => new Blob([encode(n.missing) as BlobPart]).stream(),
    }
    n = await added(host, clock, n, [(await listed(host, clock, n)(entry))!])
  }
  let write = writerOf(host, clock, n, after(n.createdAt, RETAIN_MS))
  let pages = await planting(write, structuredClone(n.levels)).finish()
  let root = await rooted(writerOf(host, clock, n, n.minimum), {
    source: host.id,
    compatibility: host.compatibility,
    createdAt: n.createdAt,
    expiresAt: n.minimum,
    entries: n.entries,
    bytes: n.bytes,
    cut: n.cut,
    ...n.commit ? { commit: n.commit } : {},
    ...n.missing.length ? { missing: n.missing.length } : {},
    pages,
  })
  return { ...n, failures: 0, root }
}
