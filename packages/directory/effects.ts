// The `@yaks/directory/effects` facet: a trash or restore mark delivered to
// every store it puts to sleep or wakes, through the child stacks the host lends.
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import type { Options } from '@yaks/platform/lent'
import { delivered } from './trash.ts'

/** `notify_trash`, where the host lends the directory its children. */
export let effects = (_host: unknown, options: Options): Handlers => {
  let { directory } = options.store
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
