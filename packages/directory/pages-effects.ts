// The purge a directory write owes the edge (./pages-graph.ts): a `purge_pages`
// run with the tags among its arguments, run again every `AGAIN` until
// Cloudflare confirms it. Nothing gives up on it after a count of refusals,
// since a page it leaves kept is one its write took away from strangers: an app
// made private, unpublished or trashed. One still undone `LATE` after its write
// is reported, once, and kept from then on as a `page_purge` row.
import { mint } from '@yaks/graph'
import { type Handlers, maintenance } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'
import { asked, type Ended } from '@yaks/workerd/ended'
import { caught } from '@yaks/workerd/defects'
import { Unpurged } from '@yaks/workerd/purge'

/** How long after a refusal a purge is tried again (ms). */
export let AGAIN = 60_000
/** How long a purge may stay undone after its write before it is reported
 * (ms). */
export let LATE = 10 * 60_000

/** The purge as its host does it, where the edge cache's purger is bound. */
export type Pages = { purge(tags: string[]): Promise<Ended> }

type Kept = { tags?: string; at?: string; reported?: string | null }

let iso = (ms: number) => new Date(ms).toISOString()

/** `purge_pages`, over the host's purge. Purging a tag twice takes nothing
 * more out, so a run cut off is safely run again. */
export let purging = (pages: Pages, clock: Clock = system): Handlers => ({
  purge_pages: maintenance(async (event, tx, write, attempt) => {
    let { entity, invocation } = event
    let args = invocation?.args as { tags: string[] } | undefined
    let [row] = args ? [] : await tx.get([entity.eid], ['page_purge'])
    let kept = row?.page_purge as Kept | undefined
    let tags = args?.tags ?? kept?.tags?.split(',')
    if (!tags) return
    try {
      await asked(() => pages.purge(tags))
    } catch (error) {
      let now = clock.now(), at = kept?.at ?? event.at ?? iso(now)
      if (!kept?.reported && now - Date.parse(at) > LATE) {
        caught(
          new Unpurged(`purge of ${tags} still undone since ${at}`, {
            cause: error,
          }),
          { request: 'page purge' },
        )
        await write([{
          entity: kept ? entity : { eid: mint() },
          page_purge: { tags: tags.join(','), at, reported: iso(now) },
        }])
        // The row owes a run of its own.
        if (!kept) return
      }
      // Its tries back each time, so the pool keeps it pending.
      await attempt?.progressed()
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { after: AGAIN } },
      )
    }
    if (kept) await write([{ entity, $delete: true }])
  }),
})
