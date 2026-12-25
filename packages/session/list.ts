// A page of the graph's sessions, for `session_list`, with what holds back the
// ones waiting to start or to go on.
import { argsOf } from '@yaks/graph/call'
import { BEST, type Runs } from '@yaks/graph/tools'
import { and, conjoin, line, parse, stringify, sub } from '@yaks/query'
import { planWaitLine } from './plan-wait.ts'
import { queueLines } from './queue.ts'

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
    queueLines(graph, Date.now()),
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
