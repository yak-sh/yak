// Unreferenced bucket keys remain in recoverable trash. The content an erased
// owner named is deleted once nothing else names it.
import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { type Line, line } from '@yaks/query'
import type { Objects } from './object.ts'
import { SHA } from './pin.ts'

type Retirement = Bundle & {
  file_retirement: { keys: string[]; at?: string | null; owner?: string }
}
type Ledger = {
  read: (query: Line) => Bundle[] | Promise<Bundle[]>
  apply: (
    bundles: Bundle[],
    options?: { trusted?: boolean },
  ) => unknown
}
let pending = async (graph: Ledger) =>
  await graph.read(line`.file_retirement`) as Retirement[]

/** Record only newly orphaned keys; another sweep never moves their clock. */
export let retiring = async (
  graph: Ledger,
  keys: string[],
  now: number = Date.now(),
  owner?: string,
): Promise<void> => {
  let held = new Set(
    (await pending(graph)).flatMap((r) => r.file_retirement.keys),
  )
  let fresh = keys.filter((key) => !held.has(key))
  for (let n = 0; n < fresh.length; n += 200) {
    await graph.apply([{
      entity: { eid: mint() },
      file_retirement: {
        keys: fresh.slice(n, n + 200),
        at: owner ? null : new Date(now).toISOString(),
        ...owner ? { owner } : {},
      },
    }], { trusted: true })
  }
}

/** A new or departing referrer removes exactly its keys from the trash list.
 * The next sweep records them again if they are orphaned. */
export let reclaimed = async (graph: Ledger, keys: string[]): Promise<void> => {
  let named = new Set(keys)
  for (let row of await pending(graph)) {
    let keep = row.file_retirement.keys.filter((key) => !named.has(key))
    if (keep.length == row.file_retirement.keys.length) continue
    await graph.apply([{
      entity: row.entity,
      ...keep.length ? { file_retirement: { keys: keep } } : { $delete: true },
    }], { trusted: true })
  }
}

/** Owe the deletion of the content `owner` names, before the rows naming it are
 * erased. {@link deleted} settles it once the owner is gone. */
export let owing = async (
  graph: Ledger,
  keys: string[],
  owner: string,
): Promise<void> => {
  let content = [...new Set(keys)].filter((key) => key.startsWith(SHA))
  for (let n = 0; n < content.length; n += 200) {
    await graph.apply([{
      entity: { eid: mint() },
      file_retirement: { keys: content.slice(n, n + 200), at: null, owner },
    }], { trusted: true })
  }
}

let DAY = 86_400_000

/** Delete what erased owners named and nothing names now, answering the keys
 * deleted. `unnamed` is what a whole sweep found no referrer for. Content is
 * shared, so a key something else still names is left to that owner. The first
 * sweep to find the owner gone starts a day's wait, past the age below which a
 * sweep does not list a key; an owner still standing owes nothing yet. */
export let deleted = async (
  graph: Ledger,
  blobs: Pick<Objects, 'delete'>,
  unnamed: string[],
  now: number = Date.now(),
): Promise<string[]> => {
  let loose = new Set(unnamed)
  let gone: string[] = []
  for (let { entity } of await pending(graph)) {
    // Read again: a new referrer takes its key off the row as it is written.
    let [row] = await graph.read(
      line`.entity.eid=${entity.eid}&.file_retirement`,
    ) as Retirement[]
    let { owner, keys, at } = row?.file_retirement ?? { keys: [] }
    let content = keys.filter((key) => key.startsWith(SHA))
    if (!owner || !content.length) continue
    let eid = typeof owner == 'string' ? owner : (owner as { eid: string }).eid
    let standing = await graph.read(
      line`.entity.eid=${eid}&(.app|.space|.visit)`,
    )
    if (standing.length) continue
    if (!at) {
      await graph.apply([{
        entity,
        file_retirement: { at: new Date(now).toISOString() },
      }], { trusted: true })
      continue
    }
    if (now - Date.parse(at) < DAY) continue
    let due = content.filter((key) => loose.has(key))
    await blobs.delete(due)
    await graph.apply([{ entity, $delete: true }], { trusted: true })
    gone.push(...due)
  }
  return gone
}

/** Preserve the physical keys before an explicit erase touches its store. */
export let retiringPrefix = async (
  graph: Ledger,
  blobs: Pick<Objects, 'list'>,
  prefix: string,
  owner: string,
): Promise<string[]> => {
  let keys = await blobs.list(prefix)
  await reclaimed(graph, keys)
  await retiring(graph, keys, Date.now(), owner)
  return keys
}

/** Complete old queued retirement runs without destroying retained bytes.
 * Retirement has no timer; only a person's explicit purge removes keys. */
export let retired = (..._legacy: unknown[]): Promise<void> => Promise.resolve()

/** Purge owner-private keys after a person confirms permanent erasure.
 * Shared content addresses outlive every owner and are never a prefix purge. */
export let purgedPrefix = async (
  graph: Ledger,
  blobs: Pick<Objects, 'list' | 'delete'>,
  prefix: string,
  except: string[] = [],
): Promise<string[]> => {
  let keys = (await blobs.list(prefix)).filter((key) =>
    !key.startsWith(SHA) && !except.some((root) => key.startsWith(root))
  )
  await blobs.delete(keys)
  await reclaimed(graph, keys)
  return keys
}
