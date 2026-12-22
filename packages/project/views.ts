/**
 * The `./views` facet: the pages this package offers a browsing app's
 * sidebar, each a list of what its query finds (@yaks/browse destinations):
 * the projects work is filed under, and the boards that are saved searches
 * over it. Also the owner's home page, `home`: what waits on them.
 *
 * ```ts
 * import { destinations } from '@yaks/project/views'
 * destinations.map((d) => d.name) // ['Projects', 'Saved searches']
 * ```
 *
 * @module
 */

import type { Bundle, Io } from '@yaks/inspect'

// Open work assigned to one person.
let asked = (owner: string) => `.task.status=open,wip&.filed.assignee=${owner}`

/** The owner's home page: the open work assigned to them, most urgent first,
 * the sidebar saying how much waits. */
export let home = {
  name: 'Asks',
  icon: 'square-check',
  query: (owner: string): string => `${asked(owner)}&.order=queue`,
  empty: 'Nothing is waiting on you.',
  waiting: (e: Bundle, io: Io): number | undefined => {
    let got = io.ask({ asks: `${asked(e.entity.eid)}&.count` }).asks
    return got?.ready && !got.error ? got.count : undefined
  },
}

/** The order a list of open tasks reads in (./queue.ts): the order to take
 * them up. */
export let ranking = 'queue'

/** The sidebar's pages: a key for the address, a name, an icon, a query. */
export let destinations = [
  {
    key: 'projects',
    name: 'Projects',
    icon: 'folder',
    query: '.project !archived * .order=doc.title',
  },
  {
    key: 'searches',
    name: 'Saved searches',
    icon: 'bookmark',
    query: '.board *',
  },
]
