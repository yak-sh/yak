// Saving a search and showing results. A search is a query and how its
// results show (`v=` List, Table or Grid, and for a table `cols=` the
// components it shows), all in its address. Saving it writes a board:
// board{query, view, columns} doc{title}, which opens on that same view and
// remembers a view chosen on it later. A board is also a page a dragged
// search's link can be dropped on to save (the sidebar's places that hold
// boards). Everything here is data in and changes out.
import { labeled, queryAt, querySearch } from '@yaks/query'
import { localPath } from './hosting.ts'
import { type Change, type Ent, vocab } from './types.ts'

/** A stored query as a person reads it: the graph may hold a query's
 * components by id, and a line it cannot read is left as it is. */
export let readable = (query: string): string => {
  try {
    return labeled(query, vocab)
  } catch {
    return query
  }
}

/** The views any results show in, by their registry names. */
export let RESULTS = ['List', 'Table', 'Grid']

/** The views a board remembers when chosen: how its results show, never a
 * page about the board itself (Full, Debug), nor its columns: a board is
 * never what opens unasked. */
export let REMEMBERED = new Set([...RESULTS, 'Split'])

/** The query of a project's list: its open tasks. */
export let projectTasks = (eid: string): string =>
  `.task.status=open,wip&.filed.project->${eid}`

/** What finds the rows an entity's page lists in `view`, or none where that
 * view lists none. */
export let listQuery = (e: Ent, view = ''): string | undefined =>
  !e.board || !REMEMBERED.has(view) && view != 'Board'
    ? undefined
    : e.project
    ? projectTasks(e.eid)
    : `${view == 'Board' ? '.task&' : ''}${
      readable(String(e.board.query ?? ''))
    }`

/** A search: its query, the view it shows in and a table's columns. */
export type Search = { query: string; view: string; columns: string[] }

/** The view a search opens on when its address names none. */
export let FIRST = 'List'

/** A search's address.
 *
 * ```ts
 * import { searchPath } from './boards.ts'
 * searchPath({ query: '.goal', view: 'Table', columns: [] }) // '/?.goal'
 * searchPath({ query: '.goal', view: 'Grid', columns: [] }) // '/?.goal&v=Grid'
 * searchPath({ query: '.goal', view: 'Table', columns: ['doc', 'goal'] })
 * // '/?.goal&cols=doc%2Cgoal'
 * ```
 */
export let searchPath = ({ query, view, columns }: Search): string =>
  `/${
    querySearch(query, {
      ...view != FIRST ? { v: view } : {},
      ...columns.length ? { cols: columns.join(',') } : {},
    })
  }`

/** The search an address names, or none where it names no query.
 *
 * ```ts
 * import { searchOf } from './boards.ts'
 * searchOf('/?.goal&v=Grid') // { query: '.goal', view: 'Grid', columns: [] }
 * searchOf('/?.goal&v=Debug&cols=doc') // { query: '.goal', view: 'Table', columns: ['doc'] }
 * searchOf('/map') // undefined
 * ```
 */
export let searchOf = (at: string): Search | undefined => {
  let url = new URL(at, 'http://x')
  if (localPath(url.pathname) != '/') return undefined
  let { query, state } = queryAt(url.search)
  if (query == null) return undefined
  let view = state.get('v') ?? ''
  return {
    query,
    view: RESULTS.includes(view) ? view : FIRST,
    columns: (state.get('cols') ?? '').split(',').filter(Boolean),
  }
}

/** The search a dragged link carries: its `text/uri-list` or plain text, on
 * one of this graph's origins (the page's own, its public door). */
export let droppedSearch = (
  text: string,
  origins: (string | undefined)[],
): Search | undefined => {
  let line = text.split('\n').map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'))
  if (!line) return undefined
  try {
    let url = new URL(line)
    return origins.includes(url.origin)
      ? searchOf(url.pathname + url.search)
      : undefined
  } catch {
    return undefined
  }
}

/** The changes that save a search as a board named `title` (the query, where
 * nothing is typed), a favorite too where `favorite` says so. */
export let saveChanges = (
  eid: string,
  { query, view, columns }: Search,
  title: string,
  favorite = false,
): Change[] => [
  {
    eid,
    name: 'board',
    comp: { query, view, ...columns.length ? { columns } : {} },
  },
  { eid, name: 'doc', comp: { title: title.trim() || query } },
  ...favorite ? [{ eid, name: 'favorite', comp: {} }] : [],
]

/** The view a board opens on: the one its address names, else the one it
 * remembers, else its first. */
export let boardView = (
  e: Ent | undefined,
  tabs: string[],
  asked?: string,
): string | undefined => {
  let kept = String(e?.board?.view ?? '')
  return asked && tabs.includes(asked)
    ? asked
    : REMEMBERED.has(kept) && tabs.includes(kept)
    ? kept
    // A project opens on its open tasks, ahead of any page a package puts
    // first on what it also is, such as its topic's.
    : e?.project && tabs.includes('List')
    ? 'List'
    : tabs[0]
}

/** What choosing `view` on a board writes: the view it remembers, where it is
 * one a board remembers and not the one it already does. */
export let viewChange = (e: Ent, view: string): Change | undefined =>
  e.board && REMEMBERED.has(view) && e.board.view != view
    ? { eid: e.eid, name: 'board', comp: { view } }
    : undefined

/** What choosing columns on a board's table writes. */
export let columnsChange = (e: Ent, columns: string[]): Change => ({
  eid: e.eid,
  name: 'board',
  comp: { columns: columns.length ? columns : null },
})
