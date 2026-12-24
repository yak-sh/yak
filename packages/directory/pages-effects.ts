// The purge a directory write owes the edge, as stored work (pages-graph.ts):
// a `page_purge` row written with the write, purged after its commit, and
// otherwise by its `purge_pages` run, `PURGING` later and again every `AGAIN`
// until Cloudflare confirms it. Nothing gives up on it after a count of
// refusals, since a page it leaves kept is one its write took away from
// strangers: an app made private, unpublished or trashed. One still undone
// `LATE` after its write is reported, once.
import type { Handlers } from '@yaks/effects'
import { purge, Unpurged } from '@yaks/workerd/purge'
import { caught } from '@yaks/workerd/defects'
import type { Lent } from '@yaks/platform/lent'

/** How long after the first refusal a stored purge is tried again (ms). */
export let AGAIN = 60_000
/** How long a purge may stay undone after its write before it is reported
 * (ms). */
export let LATE = 10 * 60_000

type Owed = { tags?: string; at?: string; reported?: string | null }

let iso = (ms: number) => new Date(ms).toISOString()

/** `purge_pages`, where the host lends the directory its purger. */
export let purging = (at?: Partial<Lent>): Handlers => {
  let purger = at?.directory?.purger
  if (!purger) return {}
  return {
    purge_pages: async (event, tx, _write, attempt) => {
      let eid = event.entity.eid, graph = at!.graph!
      let [row] = await tx.get([eid])
      let owed = row?.page_purge as Owed | undefined
      if (!owed?.tags) return
      try {
        await purge(purger, owed.tags.split(','))
      } catch (error) {
        let now = (at?.now ?? Date.now)()
        if (!owed.reported && now - Date.parse(owed.at ?? '') > LATE) {
          caught(
            new Unpurged(
              `purge of ${owed.tags} still undone since ${owed.at}`,
              { cause: error },
            ),
            { request: 'page purge' },
          )
          await graph.book([{
            entity: { eid },
            page_purge: { reported: iso(now) },
          }])
        }
        // Its tries back each time, so the pool keeps it pending.
        await attempt?.progressed()
        throw Object.assign(
          error instanceof Error ? error : new Error(String(error)),
          { retry: { after: AGAIN } },
        )
      }
      await graph.book([{ entity: { eid }, $delete: true }])
    },
  }
}
