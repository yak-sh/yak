// Build one complete inventory. Publish its root only after every referenced
// version was written or found in the writer's private reuse index.
import { system } from '@yaks/fp'
import { type Catalog, counted, type Listed, paging } from './inventory.ts'
import { digest, encode, sealer, type Write, writing } from './objects.ts'
import { compress, inputLimit, parts } from './streams.ts'
import { Superseded } from './superseded.ts'
import { planting } from './tree.ts'
import type {
  Anchor,
  Compression,
  Cut,
  Destination,
  Options,
  Payload,
  Root,
  Source,
  SourceEntry,
} from './types.ts'

/** How long after its cut a backup may still be written, so a retry never
 * finishes a run from an old checkpoint. */
export let RUN_MS: number = 86_400_000

// Asked before each entry, so a run that is too old stops early.
export let fresh = (cut: Cut | undefined, now: number) => {
  if (!cut) return
  if (
    !cut.ledger || !Number.isSafeInteger(cut.through) || cut.through < 0 ||
    !(cut.at <= now)
  ) throw new Error('invalid backup cut')
  if (now - cut.at > RUN_MS) {
    throw new Error('the backup ran more than a day past its cut')
  }
}

let instant = (text: string): string => new Date(text).toISOString()

let copy = async (
  entry: SourceEntry,
  compression: Compression,
  write: Write,
  expiresAt: string,
): Promise<Payload> => {
  let tree = planting(write), bytes = 0
  for await (let part of parts(await entry.open(), inputLimit(compression))) {
    bytes = counted(bytes + part.length)
    await tree.leaf(await compress(compression, part))
  }
  return { tree: await tree.finish(), bytes, expiresAt }
}

export let listing = (
  source: Source,
  recipients: string[],
  options: Options,
  write: Write,
  retainUntil: string,
): (entry: SourceEntry) => Promise<Listed> => {
  let scope = digest(encode([2, source.id, source.compatibility, recipients]))
  return async (entry) => {
    let compression = entry.compression ?? 'none'
    let keyOf = async (revision?: string) =>
      options.reuse && revision !== undefined
        ? await digest(encode([await scope, entry.name, revision, compression]))
        : undefined
    let key = await keyOf(entry.revision)
    let payload = key ? await options.reuse?.get(key) : undefined
    if (!payload || payload.expiresAt < options.expiresAt) {
      payload = await copy(entry, compression, write, retainUntil)
      if (entry.copiedRevision) key = await keyOf(entry.copiedRevision())
      if (key) await options.reuse?.put(key, payload)
    }
    return {
      ...payload,
      name: entry.name,
      count: counted(entry.count ?? payload.bytes),
      compression,
      metadata: entry.metadata,
    }
  }
}

// An entry whose bytes went before they were read gives way to what it offers.
export let settling =
  (list: (entry: SourceEntry) => Promise<Listed>) =>
  async (entry?: SourceEntry): Promise<Listed | undefined> => {
    while (entry) {
      try {
        return await list(entry)
      } catch (e) {
        if (!(e instanceof Superseded)) throw e
        entry = e.entry
      }
    }
  }

/** Seal a catalog as a backup's root. */
export let rooted = (
  write: Write,
  catalog: Omit<Catalog, 'format'>,
): Promise<Root> => write(encode({ format: 2, ...catalog } satisfies Catalog))

/** Seal a complete inventory to age recipients, then publish its root to an independent anchor. */
export let backup = async (
  source: Source,
  destination: Pick<Destination, 'put'>,
  anchor: Pick<Anchor, 'record'>,
  recipients: readonly string[],
  options: Options,
): Promise<Root> => {
  let to = [...new Set(recipients)].sort()
  let clock = { ...system, ...options.clock }
  let createdAt = new Date(clock.now()).toISOString()
  let expiresAt = instant(options.expiresAt),
    retainUntil = instant(options.retainUntil ?? expiresAt)
  if (expiresAt <= createdAt || retainUntil < expiresAt) {
    throw new Error('invalid backup retention')
  }
  let { cut } = options
  fresh(cut, clock.now())
  let age = sealer(to)
  let write = writing(age, destination, retainUntil, clock)
  let list = settling(
    listing(source, to, { ...options, expiresAt }, write, retainUntil),
  )
  let page = paging(planting(write)),
    entries = 0,
    bytes = 0,
    minimum = retainUntil
  for await (let entry of source.entries) {
    fresh(cut, clock.now())
    let row = await list(entry)
    if (!row) continue
    await page.add(row)
    if (row.expiresAt < minimum) minimum = row.expiresAt
    entries = counted(entries + 1)
    bytes = counted(bytes + row.bytes)
  }
  fresh(cut, clock.now())
  let root = await rooted(writing(age, destination, minimum, clock), {
    source: source.id,
    compatibility: source.compatibility,
    createdAt,
    expiresAt: minimum,
    entries,
    bytes,
    ...cut ? { cut } : {},
    pages: await page.finish(),
  })
  await anchor.record(root)
  return root
}
