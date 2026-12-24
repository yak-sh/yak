// A page of the graph's sessions, for `session_list`, with what holds back the
// ones waiting to start or to go on.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { BEST, type Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import {
  absent,
  and,
  conjoin,
  eq,
  fields,
  line,
  list,
  parse,
  stringify,
  sub,
} from '@yaks/query'
import { planWaitLine } from './plan-wait.ts'
import { WORKING } from './reply.ts'

// The sessions not over, the ones a caller most likely means: a graph holds
// tens of thousands of finished ones, more than one answer may hold. The mark
// answers this without reading an entry (./ended.ts).
let LIVE = '.session !session.ended'
// What a row of the page carries: the session, its status among it, when and by
// whom it began, what it was spawned under, its title and how its process
// exited. Its command line and the sizes of its context are kilobytes each, so
// they are read from the session itself (`graph_show`), or by a query naming
// `*`.
let SHOWN = line`?created ?spawned ?doc ?exit`

// One room reading applies to the queue, so report it once for the sessions
// in this page whose start is still owed.
let waitingStarts = async (graph: Graph, page: Bundle[]): Promise<string> => {
  let waiting = page.filter((b) =>
    WORKING.includes(String((b.session as Comp).status)) &&
    (b.session as Comp).status != 'running'
  )
  if (!waiting.length || !graph.vocab.prop('effect', 'waiting')) return ''
  // The queue's head is the one that last asked for room: the start it last
  // deferred says why, whichever task's priority put it first.
  let [head] = await graph.read(
    line`.effect.handler=spawn_start .effect.state=pending .effect.waiting .order=-effect.next .limit=1`,
  )
  let reason = (head?.effect as Comp | undefined)?.waiting
  if (typeof reason != 'string') return ''
  let runs = await graph.read(and(
    eq('effect.handler', 'spawn_start'),
    eq('effect.state', 'pending'),
    absent('effect.target.entry.session.native'),
    eq(
      'effect.target.entry.session',
      list(...waiting.map((b) => b.entity.eid)),
    ),
    fields('effect.target.entry.session'),
  ))
  let pending = new Set(runs.map((b) => (b.entry as Comp | undefined)?.session))
  let shown = waiting.filter((b) => pending.has(b.entity.eid)).map(
    human(graph.vocab),
  )
  return shown.length ? `${shown.join(', ')} — ${reason}.` : ''
}

/** `session_list`: one page of sessions, newest first unless the query orders
 * them, and a last row saying how to read on when more match. The page reads
 * one row past its size to learn that; a query with a `.limit` of its own has
 * chosen its window and comes back as it asked. */
export let sessionList: Runs[string] = async (call, graph) => {
  let args = argsOf(call)
  let query = String(args.query ?? '').trim() || LIVE
  let size = Number(args.limit) > 0 ? Math.floor(Number(args.limit)) : BEST
  // The caller's line is parsed, never spliced: its clauses sit beside the
  // page's own, so nothing it says can reach past `.session`.
  let asked = parse(query)
  let rows = await graph.read(and(
    ...parse(line`.session`).clauses,
    ...asked.clauses,
    ...parse(line`.order=-created.at .limit=${size + 1} ${sub(SHOWN)}`)
      .clauses,
  ))
  let page = rows.slice(0, size)
  let [waiting, budget] = await Promise.all([
    waitingStarts(graph, page),
    planWaitLine(graph, page),
  ])
  if (rows.length <= size && !waiting && !budget) return page
  // The first `.after` of a query is the one it reads from, so the next page's
  // query replaces the cursor this one arrived with.
  let rest = asked.clauses.filter((c) => c.kind != 'after')
  let next = rows.length > size && conjoin(
    stringify(and(...rest)),
    `.after=${page.at(-1)!.entity.eid}`,
  )
  return [...page, {
    entity: { eid: '$said' },
    content: {
      body: [
        waiting,
        budget,
        next && (
          `More sessions match than this page of ${size}. Query ` +
          `\`${next}\` reads the next page, a larger limit a longer one, and ` +
          `query \`.session\` every status.`
        ),
      ].filter(Boolean).join('\n\n'),
    },
    output: { source: call.entity.eid },
  }]
}
