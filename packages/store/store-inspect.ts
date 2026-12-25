// One Store's physical size and a kept write's dry-run cost, asked at its
// kernel-only door. The Store answers counts and timings; no rows or SQL cross
// here.
import type {
  Deletions,
  DeletionWindow,
  Identity,
  StoreSize,
} from '@yaks/sqlite'
import type { Door } from '@yaks/durable-object/door'
import { rejected } from '@yaks/tools/arguments'
import { KERNEL } from './meta.ts'
import type { Version } from '@yaks/platform/worker-version'

/** What a Store says of itself, by what it was asked. */
export type Inspection = {
  physical?: StoreSize
  state?: 'empty' | 'never_loaded' | 'trashed'
  /** The Worker version the store runs. */
  running?: { version: Version | null }
  identity?: Identity
  deletions?: Deletions
  dryRun?: {
    seq: number
    status: number
    bundles: number | null
    ms: number
    phases: Record<string, number>
  }
}

/** Ask a Store its size, one entity's presence, a window of deletions, or the
 * dry run of the kept write `seq`. */
export let inspect = async (
  store: Door,
  options: { seq?: number; eid?: string; deletions?: DeletionWindow } = {},
): Promise<Inspection> => {
  let { seq, eid, deletions } = options
  let query = new URLSearchParams()
  if (seq != null) query.set('seq', String(seq))
  if (eid != null) query.set('eid', eid)
  if (deletions) {
    query.set('since', deletions.since)
    query.set('until', deletions.until)
    if (deletions.after != null) query.set('after', String(deletions.after))
    if (deletions.eids) query.set('eids', '1')
  }
  return await store.consume(
    `/inspect?${query}`,
    async (r) => {
      let result = await r.json() as Inspection & { message?: string }
      if (!r.ok) throw rejected(r.status, result.message ?? '')
      return result
    },
    {},
    KERNEL,
  )
}
