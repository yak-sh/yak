// An owner restores from the independent anchor, without the writer's index.
import { type Evidence, exclusionsSince } from './exclusions.ts'
import { type Catalog, counted, type Listed, rowsOf } from './inventory.ts'
import { decode, type Read, reading, same } from './objects.ts'
import { decompress, restoring } from './streams.ts'
import { leaves } from './tree.ts'
import type {
  Anchor,
  Destination,
  Restored,
  RestoredEntry,
  Root,
} from './types.ts'

let payload = async function* (
  read: Read,
  entry: Listed,
): AsyncGenerator<Uint8Array> {
  for await (let part of leaves(read, entry.tree)) {
    yield await decompress(entry.compression, part)
  }
}

let entriesOf = async function* (
  read: Read,
  catalog: Catalog,
  now: () => number,
): AsyncGenerator<RestoredEntry> {
  let entries = 0, bytes = 0, seen = new Set<string>()
  for await (let row of rowsOf(leaves(read, catalog.pages))) {
    if (typeof row.name != 'string' || !row.name || seen.has(row.name)) {
      throw new Error('invalid or duplicate backup entry name')
    }
    seen.add(row.name)
    if (
      instant(row.expiresAt) < instant(catalog.expiresAt) ||
      instant(catalog.expiresAt) <= now()
    ) throw new Error('backup expired or inconsistent retention')
    let stream = restoring(payload(read, row), row.bytes)
    try {
      yield {
        name: row.name,
        bytes: row.bytes,
        count: row.count,
        metadata: row.metadata,
        body: stream.body,
      }
      if (!stream.complete()) {
        throw new Error('read the entire backup entry before advancing')
      }
    } finally {
      await stream.close()
    }
    entries++
    bytes += row.bytes
  }
  if (instant(catalog.expiresAt) <= now()) throw new Error('backup expired')
  if (entries !== catalog.entries || bytes !== catalog.bytes) {
    throw new Error('backup inventory totals mismatch')
  }
}

let instant = (value: string): number => {
  let at = Date.parse(value)
  if (!Number.isFinite(at) || new Date(at).toISOString() !== value) {
    throw new Error('invalid backup timestamp')
  }
  return at
}

/** Open the anchored root. A backup with a cut needs `evidence` of what was
 * erased since, and is refused unless all of it can be read. Consume each body through EOF before taking the next entry. */
export let restore = async (
  root: Root,
  expected: { source: string; compatibility?: string },
  destination: Pick<Destination, 'get'>,
  anchor: Pick<Anchor, 'read'>,
  identity: string,
  evidence?: Evidence,
  now: () => number = Date.now,
): Promise<Restored> => {
  let pinned = await anchor.read()
  if (!pinned || !same(pinned, root)) {
    throw new Error('backup root does not match independent anchor')
  }
  let read = reading(identity, destination)
  let catalog = decode<Catalog>(await read(pinned))
  if (
    catalog?.format !== 2 || catalog.source !== expected.source ||
    (expected.compatibility !== undefined &&
      catalog.compatibility !== expected.compatibility)
  ) {
    throw new Error('backup source, format or compatibility mismatch')
  }
  let { pages: _, ...inventory } = catalog
  counted(inventory.entries)
  counted(inventory.bytes)
  if (inventory.missing !== undefined) counted(inventory.missing)
  let created = instant(inventory.createdAt),
    expires = instant(inventory.expiresAt)
  if (created > now() || expires <= created || expires <= now()) {
    throw new Error('backup expired or invalid retention')
  }
  let { cut } = inventory
  if (
    cut !== undefined && (!cut || typeof cut.ledger != 'string' ||
      !cut.ledger || !Number.isSafeInteger(cut.through) || cut.through < 0 ||
      !Number.isSafeInteger(cut.at) || cut.at < 0 || cut.at > created)
  ) {
    throw new Error('invalid backup cut')
  }
  if (!cut != !evidence) {
    throw new Error(
      cut
        ? 'this backup needs the exclusions recorded since its cut'
        : 'this backup records no cut to read exclusions from',
    )
  }
  let exclusions = cut && evidence &&
    await exclusionsSince(cut, evidence, identity)
  return {
    inventory,
    ...exclusions ? { exclusions } : {},
    entries: entriesOf(read, catalog, now),
  }
}
