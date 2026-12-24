// The `@yaks/directory/effects` facet. In the stack that keeps the directory, a
// trash or restore mark delivered to every store it puts to sleep or wakes,
// through the child stacks the host lends, and the edge purge a write owes. In a child stack, what it tells its
// directory after a write: an entity that died, for the space's other apps, and
// an upload no row names any more.
import { line } from '@yaks/query'
import type { Bundle, Eid } from '@yaks/graph'
import { type Handlers, maintenance } from '@yaks/effects'
import type { Options } from '@yaks/platform/lent'
import { delivered } from './trash.ts'
import { purging } from './pages-effects.ts'

/** What a host lends a child stack to tell its directory through. */
export type Lent = {
  /** tell the space's other apps of these deaths */
  mourn?: (died: Eid[]) => Promise<unknown>
  /** move the app's mark that an upload is served no more */
  withdraw?: () => Promise<unknown>
}

// Upkeep tried again until it is taken, at least `after` ms apart.
let told = (run: (eid: Eid) => Promise<unknown>, after: number) =>
  maintenance(async (event, _tx, _write, attempt) => {
    try {
      await run(event.entity.eid)
    } catch (error) {
      await attempt?.progressed()
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { after } },
      )
    }
  })

/** Each effect whose loan the host gives. */
export let effects = (
  _host: unknown,
  { store, mourn, withdraw }: Partial<Options> & Lent = {},
): Handlers => ({
  ...trashing(store?.directory),
  ...purging(store),
  // A death is the whole space's. Retried until every sibling takes it: a
  // sibling still on older code answers it missing for a while.
  ...mourn ? { notify_deaths: told((eid) => mourn([eid]), 60_000) } : {},
  // An upload no row names is served no more: the gateway keeps whether each
  // upload is served under its app's mark, which this moves. Until the
  // directory takes it the gateway goes on answering yes. The bytes stay, for
  // recovery.
  ...withdraw ? { delete_upload: told(() => withdraw(), 5_000) } : {},
})

// `notify_trash`, where the host lends the directory its children.
let trashing = (directory: Options['store']['directory']): Handlers => {
  let children = directory?.children
  if (!children) return {}
  return {
    notify_trash: async (event, tx, _write, attempt) => {
      try {
        let [row] = await tx.get([event.entity.eid])
        if (!row || row.tombstone) return
        if (row.space && !row.trashed) {
          await directory?.revived?.(row.entity.eid)
        }
        let apps: Bundle[] = row.app ? [row] : row.space
          ? await tx.read(
            line`.app.space=${row.entity.eid} .app`,
          ) as Bundle[]
          : []
        for (let app of apps) {
          await delivered(children, tx, app.entity.eid)
        }
      } catch (error) {
        // This acknowledgement is mandatory, not a best-effort action with
        // three attempts. Keep its durable run pending with bounded backoff
        // until the store answers, even after repeated outages.
        await attempt?.progressed()
        throw Object.assign(
          error instanceof Error ? error : new Error(String(error)),
          { retry: { after: 60000 } },
        )
      }
    },
  }
}
