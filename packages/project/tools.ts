// The implementations of the tools declared with `tool: true` in
// ./vocab.json, exported as `@yaks/project/tools` — the entry point a server
// imports to register them: `board_read`, which lists what a board finds, and
// two checks, tools whose verb is `check`, which is all a "doctor" is
// (@yaks/tools ./check.ts).
//
// The checks keep two invariants, both about a portfolio quietly stopping being
// one:
//
// A board is its query. ./guard.ts refuses an unroutable query as it is
// written, while whoever typed it is still there — but that is not the only way
// a query stops routing. The vocabulary moves: a property is renamed, a status
// retires, a component this server used to load is gone. Every board written
// against the old declarations now matches nothing and reports no error, which
// is exactly the failure the precondition hook exists to prevent, arriving from
// the other direction.
//
// Governed work is under A project. `governed` is the keyword a component
// declares to mean that a project answers for the entities carrying it
// (@yaks/kernel): a task, a memory, a design. One that is filed under no
// project, and that no project reaches along a containment edge, is work
// nobody's portfolio can see — it is on no board, in nobody's queue, and
// nothing will ever report that it was dropped.

import { and, conjoin, every, line, parse, present, whole } from '@yaks/query'
import { within } from '@yaks/fp'
import { sideBySide } from '@yaks/reach/side'
import { argsOf, personOf, who } from '@yaks/graph/call'
import { withPerson } from '@yaks/graph/read'
import { refuse } from '@yaks/tools/arguments'
import { human } from '@yaks/id'
import type { Finding } from '@yaks/tools'
import { checked } from '@yaks/tools/check'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Runs } from '@yaks/graph/tools'
import type { Vocab } from '@yaks/vocab'
import { BOARD, FILED, PROJECT } from './comp.ts'
import { type BoardHost, homeName, merged } from './board.ts'
import { unroutable } from './guard.ts'

/** The configuration `@yaks/project`'s checks accept. */
export type Options = {
  /** which relation tags mean containment, when working out whether a project
   * reaches something. The default is `contains` — @yaks/task's tag, and the
   * one the fleet graph uses — because a package cannot know what another
   * package named the edge meaning "part of". */
  through?: string[]
}

/** The containment relation tags assumed when configuration names none. */
let CONTAINS = ['contains']

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

// The components a project answers for, read off the loaded vocabulary rather
// than listed here: a server that loads another governed component gets it
// checked without an edit to this file.
let governedIn = (v: Vocab): string[] =>
  v.all.filter((name) => v.comp(name)?.keywords.governed === true)

// Everything a project can see: the projects themselves, whatever is filed
// under one, and whatever those reach along the containment edges. A cycle of
// orphans looks internally connected, so reachability is only meaningful from
// the project seed — which is the whole reason this is a walk and not a
// property read.
let reached = async (
  graph: Pick<Graph, 'read'>,
  through: string[],
): Promise<Set<string>> => {
  let seeds = [
    ...await graph.read(and(present(PROJECT))),
    ...await graph.read(and(present(`${FILED}.project`))),
  ]
  // Only the edges a containment tag marks: reading every edge to keep these
  // reads the whole edge table, more than one read may hold.
  let links = (await Promise.all(
    through.map((tag) => graph.read(and(present('edge'), present(tag)))),
  )).flat()
  let out = new Map<string, string[]>()
  for (let b of links) {
    let e = comp(b, 'edge')
    if (!e?.from || !e?.to) continue
    out.set(String(e.from), [...out.get(String(e.from)) ?? [], String(e.to)])
  }
  let seen = new Set(seeds.map((b) => b.entity.eid))
  let front = [...seen]
  while (front.length) {
    let here = front.pop()!
    for (let there of out.get(here) ?? []) {
      if (seen.has(there)) continue
      seen.add(there)
      front.push(there)
    }
  }
  return seen
}

/** What a host lends a board's read beside the graph: the way to call another
 * graph's tool as an account it holds, and where a failure is told. */
export type Lending = {
  vocab: Vocab
  remote?: (
    name: string,
    args: Record<string, unknown>,
    options?: { as?: string; via?: string; url?: string },
  ) => Promise<Bundle[]>
  report?: (error: unknown) => unknown
}

// How long another graph has to answer before the board is drawn without it.
let PATIENCE = 10_000
/** How many rows each graph gives a board's read unless asked for more. */
export let ROWS = 50

// One host's list, from its own `task_list`: every task graph has one, and it
// reads where that graph keeps its tasks.
let asked = async (
  lent: Lending,
  at: BoardHost,
  query: string,
  limit: number,
  via?: string,
): Promise<Bundle[]> => {
  if (!lent.remote) throw new Error('this graph has no accounts to ask it with')
  let answer = await within(
    lent.remote('task_list', { ...at.args, query, limit }, {
      url: /^https?:/.test(at.host) ? at.host : `https://${at.host}`,
      ...at.as ? { as: at.as } : {},
      ...via ? { via } : {},
    }),
    PATIENCE,
  )
  if (!answer) throw new Error(`no answer in ${PATIENCE / 1000} seconds`)
  return answer
}

/** A board's other graphs, each with the way to ask it for `most` rows and one
 * more, which says whether it holds more. `key` is what it is asked. */
export let others = (
  lent: Lending,
  board: Comp,
  most: number,
  via?: string,
): { at: string; key: string; rows: () => Promise<Bundle[]> }[] => {
  let query = String(board.query ?? '').trim()
  if (!query) return []
  return ((board.hosts ?? []) as BoardHost[]).map((at) => ({
    at: homeName(at),
    key: JSON.stringify([at, at.query ?? query, most]),
    rows: () => asked(lent, at, at.query ?? query, most + 1, via),
  }))
}

// What a board's query finds, here and on the hosts it names.
let boardRead = async (
  lent: Lending,
  call: Bundle,
  graph: Graph,
): Promise<Bundle[]> => {
  let { board, limit } = argsOf(call)
  let [row] = await graph.get([String(board)], [BOARD])
  let saved = row && comp(row, BOARD)
  if (!saved) throw refuse('missing', `no board ${board}`)
  let query = String(saved.query ?? '').trim()
  if (!query) return []
  let most = Number(limit ?? ROWS)
  let person = personOf(call) ?? null
  // The limit is each graph's, so one graph's long list never crowds out
  // another's. One row past it says whether there are more.
  let local = () => {
    let narrowed = conjoin(query, line`.limit=${most + 1}`, '*')
    return graph.read(
      /\bme\b/.test(query)
        ? withPerson(graph.vocab, parse(narrowed), person)
        : whole(narrowed),
    )
  }
  let hosts = others(lent, saved, most, who(call)?.via)
  let silent: string[] = []
  let lists = await sideBySide(
    [{ rows: local }, ...hosts],
    (error, at) => {
      silent.push(`${at} did not answer: ${(error as Error).message}`)
      lent.report?.(error)
    },
  )
  let cut = lists.map((rows) => rows.slice(0, most))
  let more = lists.flatMap((rows, i) =>
    rows.length > most ? [i ? hosts[i - 1].at : 'this graph'] : []
  )
  let said = [
    ...silent,
    ...more.length
      ? [`More than ${most} rows in ${more.join(', ')}. Give a limit for more.`]
      : [],
  ]
  return [
    ...merged(query, cut),
    ...said.length
      ? [{
        entity: { eid: '$said' },
        content: { body: said.join('\n') },
        output: { source: call.entity.eid },
      }]
      : [],
  ]
}

/** The implementations of the tools ./vocab.json declares. The loaded
 * vocabulary is what a board's query routes through, and what declares which
 * components are governed, so both checks are built against the components this
 * graph actually has. */
export let runs = (
  host: Lending,
  options: Options = {},
): Runs => ({
  board_read: (call, graph) => boardRead(host, call, graph),

  board_check: async (call, graph) => {
    let id = human(host.vocab)
    let found = (await graph.read(and(present(`${BOARD}.query`), every())))
      .flatMap((b): Finding[] => {
        let query = String(comp(b, BOARD)?.query ?? '')
        let why = query.trim() && unroutable(query, host.vocab)
        return why
          ? [{
            level: 'fail',
            text: `${id(b)} no longer routes (${why}): ${query}`,
          }]
          : []
      })
    return checked(
      call.entity.eid,
      'every saved board query still routes',
      found,
    )
  },

  project_check: async (call, graph) => {
    let id = human(host.vocab)
    let seen = await reached(graph, options.through ?? CONTAINS)
    let found: Finding[] = []
    for (let word of governedIn(host.vocab)) {
      for (let b of await graph.read(and(present(word), every()))) {
        if (seen.has(b.entity.eid)) continue
        found.push({
          level: 'fail',
          text: `${id(b)} (${word}) is under no project — nobody's portfolio ` +
            `holds it, so nothing will ever say it was dropped`,
        })
      }
    }
    return checked(
      call.entity.eid,
      'every governed entity is reachable from a project',
      found,
    )
  },
})
