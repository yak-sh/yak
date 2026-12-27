// Lists from several graphs, side by side: for rows no two graphs share, such
// as each graph's own tasks, so nothing is joined by component. A row from
// another graph says so in `_stores` (./home.ts), and a graph that fails
// leaves its rows out and is named.
import type { Bundle } from '@yaks/graph'

/** One graph's list. `at` names a graph other than the caller's own. */
export type Source = { at?: string; rows: () => Bundle[] | Promise<Bundle[]> }

// A row as another graph answered it: its components, each homed there. The
// words it puts beside them (`kind`, `space`) are left behind.
let homed = (row: Bundle, at: string): Bundle => {
  let comps = Object.entries(row).filter(([name, value]) =>
    !name.startsWith('$') && name != '_stores' && value !== null &&
    typeof value == 'object'
  )
  return {
    ...Object.fromEntries(comps),
    _stores: Object.fromEntries(comps.map(([name]) => [name, at])),
  } as unknown as Bundle
}

/**
 * Every source's rows, asked at once, in the order the sources are given. The
 * caller's own list failing fails the read; another graph's is told to
 * `silent` and answers no rows. What another graph says about its own call (an
 * entity named `$…`) is left behind.
 *
 * ```ts
 * import { sideBySide } from '@yaks/reach/side'
 * import { equal } from '@yaks/testing'
 *
 * let down: string[] = []
 * let [mine, theirs, lost] = await sideBySide([
 *   { rows: () => [{ entity: { eid: 'a' } }] },
 *   { at: 'far', rows: () => [{ entity: { eid: 'b', num: 2 }, kind: 'task' }] },
 *   { at: 'gone', rows: () => Promise.reject(new Error('503')) },
 * ], (_, at) => down.push(at))
 * equal(mine, [{ entity: { eid: 'a' } }])
 * equal(theirs, [{ entity: { eid: 'b', num: 2 }, _stores: { entity: 'far' } }])
 * equal([lost, down], [[], ['gone']])
 * ```
 */
export let sideBySide = (
  sources: Source[],
  silent: (error: unknown, at: string) => void,
): Promise<Bundle[][]> =>
  Promise.all(sources.map(async ({ at, rows }) => {
    if (at == null) return await rows()
    try {
      return (await rows()).filter((r) => !r.entity.eid.startsWith('$'))
        .map((r) => homed(r, at))
    } catch (error) {
      silent(error, at)
      return []
    }
  }))
