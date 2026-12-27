// Which tasks can be started now. A task is ready when it is open (not
// finished, started, claimed or snoozed), is no question for a person, is no
// proposal still waiting to be accepted (./proposal.ts), nothing outside the
// graph blocks it, and all it `requires` or `contains` has settled.
//
// This is the one definition. A caller narrows it with its own query (a
// board's filing, a page's limit) and names the order it wants work taken up
// in, `.order=queue` where @yaks/project is loaded.

import type { Bundle, Eid, Graph } from '@yaks/graph'
import { EDGE } from '@yaks/edge'
import { type And, and, line, parse } from '@yaks/query'
import { accepted } from './proposal.ts'
import { settled, statusComps, statusOf } from './words.ts'

// What a task waits on is read apart ({@link waiting}), from the few links of
// the tasks in hand.
let READY = '.task.status=open&!decision&!blocked'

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
  let rows = await graph.read(
    and(...parse(accepted(graph.vocab, READY)).clauses, ...query.clauses),
  )
  let held = await waiting(all, rows.map((b) => b.entity.eid))
  return rows.filter((b) => !held.has(b.entity.eid))
}

/** Work a host hands over: which ready tasks, in what order, and which of them
 * it has handed over before or leaves to someone's judgement. */
export type Offer = {
  /** narrows and orders the ready tasks */
  query?: And
  /** the graph that sees what they wait on, where the reader's does not */
  all?: Asked
  /** those of the ready tasks to pass over */
  passed?: (tasks: Bundle[]) => Set<Eid> | Promise<Set<Eid>>
}

/** The ready tasks an {@link Offer} would hand over now, in its order. */
export let offered = async (
  graph: Asked,
  { query, all, passed }: Offer,
): Promise<Bundle[]> => {
  let tasks = await ready(graph, query, all)
  if (!passed || !tasks.length) return tasks
  let over = await passed(tasks)
  return tasks.filter((b) => !over.has(b.entity.eid))
}

/**
 * Hand ready work over. The host says who takes it: `take` is given the tasks,
 * none included, and its answer is returned. When to look is the host's too: a
 * sweep, or an alarm set by a commit.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { handOver } from '@yaks/task'
 * import { teamGraph } from './testing.ts'
 *
 * let { g } = teamGraph()
 * g.install()
 * g.apply([
 *   { entity: { eid: 'bake' }, task: {} },
 *   { entity: { eid: 'shop' }, task: {} },
 * ])
 * let offer = { passed: () => new Set(['shop']) }
 * equal(await handOver(g, offer, (ts) => ts.map((b) => b.entity.eid)), ['bake'])
 * ```
 */
export let handOver = async <T>(
  graph: Asked,
  offer: Offer,
  take: (tasks: Bundle[]) => T | Promise<T>,
): Promise<T> => await take(await offered(graph, offer))
