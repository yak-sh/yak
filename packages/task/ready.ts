// Which tasks can be started now. A task is ready when it is open (not
// finished, started, claimed or snoozed), is no question for a person, nothing
// outside the graph blocks it, and all it `requires` or `contains` has settled.
//
// This is the one definition. A caller narrows it with its own query (a
// board's filing, a page's limit) and names the order it wants work taken up
// in, `.order=queue` where @yaks/project is loaded.

import type { Bundle, Eid, Graph } from '@yaks/graph'
import { EDGE } from '@yaks/edge'
import { type And, and, line, parse } from '@yaks/query'
import { settled, statusComps, statusOf } from './words.ts'

// What a task waits on is read apart ({@link waiting}), from the few links of
// the tasks in hand.
let READY = parse('.task.status=open&!decision&!blocked')

/** A graph these questions are asked of. */
export type Asked = Pick<Graph, 'read' | 'get' | 'vocab'>

let ends = (b: Bundle) => b[EDGE] as { from: Eid; to: Eid }

/**
 * Those of `tasks` still waiting on something they `require` or `contain`. As
 * `openDeps` counts, what is no task never settles, and neither does what
 * `graph` cannot see.
 */
export let waiting = async (
  graph: Asked,
  tasks: Eid[],
): Promise<Set<Eid>> => {
  if (!tasks.length) return new Set()
  let links = await graph.read(
    line`.edge.from=${tasks}&(.requires|.contains)&.fields=edge.from,edge.to`,
  )
  if (!links.length) return new Set()
  let far = await graph.get(
    [...new Set(links.map((b) => ends(b).to))],
    statusComps(graph.vocab),
  )
  let over = new Set(
    far.filter((b) => b && settled(statusOf(graph.vocab, b)))
      .map((b) => b.entity.eid),
  )
  return new Set(
    links.filter((b) => !over.has(ends(b).to)).map((b) => ends(b).from),
  )
}

/**
 * The tasks that can be started now, narrowed and ordered by `query`. Where
 * `graph` is one person's view, `all` sees what those tasks wait on.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { link } from '@yaks/edge'
 * import { ready } from '@yaks/task'
 * import { teamGraph } from './testing.ts'
 *
 * let { g } = teamGraph()
 * g.install()
 * g.apply([
 *   { entity: { eid: 'bake' }, task: {} },
 *   { entity: { eid: 'shop' }, task: {} },
 *   { entity: { eid: 'call' }, task: {}, blocked: { on: 'the vendor' } },
 *   link('bake', 'requires', 'shop'),
 * ])
 * let now = async () => (await ready(g)).map((b) => b.entity.eid)
 * equal(await now(), ['shop'])
 * g.apply([{ entity: { eid: 'shop' }, completed: {} }])
 * equal(await now(), ['bake'])
 * ```
 */
export let ready = async (
  graph: Asked,
  query: And = and(),
  all: Asked = graph,
): Promise<Bundle[]> => {
  let rows = await graph.read(and(...READY.clauses, ...query.clauses))
  let held = await waiting(all, rows.map((b) => b.entity.eid))
  return rows.filter((b) => !held.has(b.entity.eid))
}
