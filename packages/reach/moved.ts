// Where an entity that left this graph went. It stays behind under its eid and
// its number, wearing `moved{host, space, app, num}`, and what shows it reads
// on from that (./views.ts, ./graph.ts).
import type { Bundle } from '@yaks/graph'
import { idOf } from '@yaks/id'

/** The `moved` component. */
export type Moved = {
  host?: string
  space?: string
  into?: string
  app?: string
  num?: number
}

/** How a `moved` entity's new place reads and where it opens: its id in the
 * store that holds it, with that host, space and app, and the space's Tasks
 * page showing it. `/manage/<space>/tasks` sends a space with an address of
 * its own on there, query and all. Nothing for an entity that has not moved.
 *
 * ```ts
 * import { movedTo } from '@yaks/reach/moved'
 * import { equal } from '@yaks/testing'
 *
 * let eid = 'a3f19c02-4b00-4000-8000-000000000001'
 * equal(
 *   movedTo({
 *     entity: { eid, prefix: 'T', num: 123 },
 *     moved: { host: 'yaks.app', space: 'jeff', app: 'recipes', num: 45 },
 *   }),
 *   {
 *     label: 'T-45@yaks.app (jeff/recipes)',
 *     href: `https://yaks.app/manage/jeff/tasks?item=${eid}`,
 *   },
 * )
 * equal(movedTo({ entity: { eid } }), undefined)
 * ```
 */
export let movedTo = (
  b: Bundle,
): { label: string; href: string } | undefined => {
  let { host, space, app, num } = (b.moved ?? {}) as Moved
  if (!host || !space) return
  let { eid, prefix } = b.entity as { eid: string; prefix?: string | null }
  let filed = app ? `${space}/${app}` : space
  return {
    label: `${idOf()({ eid, prefix, num })}@${host} (${filed})`,
    href: `https://${host}/manage/${
      encodeURIComponent(space)
    }/tasks?${new URLSearchParams(
      { item: eid },
    )}`,
  }
}
