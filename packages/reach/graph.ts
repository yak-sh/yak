// The graph plugin this package contributes: `graph_show` of an entity that
// moved says where it went, and so does a tool refused it, with the command
// that calls the same tool there.

import type { Plugin } from '@yaks/graph'
import { idOf } from '@yaks/id'
import { type Moved, movedTo } from './moved.ts'

/** What a config file can set for this facet. */
export type Options = {
  /** the saved account a command on another host is run as (`--as`) */
  as?: string
}

/** A line beside each `moved` entity a `graph_show` answers, and in the refusal
 * of a tool handed one.
 *
 * ```ts
 * import { plugins } from '@yaks/reach/graph'
 * import { equal } from '@yaks/testing'
 *
 * let [{ remark }] = plugins({}, { as: 'jeff' })
 * let eid = 'a3f19c02-4b00-4000-8000-000000000001'
 * let row = {
 *   entity: { eid, prefix: 'T', num: 123 },
 *   moved: { host: 'yaks.app', space: 'jeff', num: 45 },
 * }
 * equal(
 *   remark!(row, { noun: 'session', verb: 'spawn' })!.split('. ')[1],
 *   `There: \`yak --host yaks.app --as jeff session spawn ${eid} --space jeff\``,
 * )
 * ```
 */
export let plugins = (_host: unknown = {}, { as }: Options = {}): Plugin[] => [{
  name: '@yaks/reach',
  remark: (b, tool) => {
    let to = movedTo(b)
    if (!to) return
    let said = `${idOf()(b.entity)} moved to ${to.label}: ${to.href}`
    if (!tool?.noun || !tool.verb) return said
    let { host, space } = b.moved as Moved
    return `${said}. There: \`yak --host ${host}${as ? ` --as ${as}` : ''} ` +
      `${tool.noun} ${tool.verb} ${b.entity.eid} --space ${space}\``
  },
}]
