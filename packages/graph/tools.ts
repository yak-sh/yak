// Tools a vocabulary declares. A `$defs` entry marked `tool: true` declares
// what the tool is called and what arguments it takes; the implementation
// lives in the module. This file joins the two: declarations from the
// documents, implementations from the module, one `Tool[]` out — so a
// package's declarations and its code each live where they belong, and neither
// is written twice.
//
//   let tools = loadTools([vocab], { session_list: (call, graph) => ... })
//
// A declaration nothing implements throws when the implementations arrive —
// at load time, or on the first call for a host that fetches them then — never
// as a tool that answers "not implemented": the vocabulary is what a client
// lists, and a tool it lists has to work. (An app manifest is
// the other half of the same rule — there a template takes the place of the
// module, and workers/yak declared.ts runs it.)
//
// This package's own tool declarations are in ./vocab.json — the generic tier,
// `graph apply` and the rest — and `runs` below implements them, the same
// arrangement every other package uses. A tool is handed the call and the
// graph (the call's arguments are `argsOf(call)`, already validated by the
// runner) and returns bundles, which for the reads here are the entities they
// found. The two results that are not entities say so in their own way:
// `graph_schema` returns one `content{body}` entity holding the schema as JSON,
// and `graph_apply` returns the transaction it committed, which the runner
// commits as the caller. @yaks/mcp's `core` is what shapes these for one
// server.
//
// This module is NOT re-exported from mod.ts and never will be: reading a
// declaration means validating it, which means a JSON Schema validator, which
// has no business in a browser tab that only wants the graph. Import `@yaks/graph/tools` to get it.

import { BARE, hexOf, parse as human, SHORT, unnamed } from '@yaks/id'
import {
  adopt,
  after,
  and,
  batch,
  bundles as bundlesIn,
  conjoin,
  cutOf,
  directive,
  eq,
  limit,
  listed,
  map,
  parse,
  type Pred,
  present,
  type Query,
  stringify,
  text,
  WALK_LIMIT,
  whole,
  words,
} from '@yaks/query/core'
import { toolsIn, toolsSaid } from '@yaks/vocab/tools'
import type { Keywords, VocabDoc } from '@yaks/vocab'
import { aggregate, reduced } from './aggregate.ts'
import { answers as answered } from './batch.ts'
import { hit } from './hit.ts'
import { named } from './projection.ts'
import { alive, type Bundle, comps, TOMBSTONE } from './bundle.ts'
import type { Graph } from './graph.ts'
import type { Tool } from './plugin.ts'
import { argsOf, type NamedTool, referenced, TOLD, toolName } from './tool.ts'
import { minted } from './mint.ts'
import { declared, graphDoc, MOST, queryPages } from './vocab.ts'
import { formed } from './admit.ts'
import { unwritten } from './unwritten.ts'
import { Arguments, Refused, SHOW_MISSING } from './errors.ts'
import {
  type Guide,
  proseOf,
  related,
  schemaHints,
  schemaOf,
} from './schema.ts'
import { type Edit, edited } from './changes.ts'
import { type Link, linked } from './links.ts'
import { fits, handled } from './read.ts'
import { readTrash } from './trash-read.ts'
import { restoring, type Trash } from './trash.ts'
export { type Edit, edited, type TextEdit, textEdited } from './changes.ts'
export { type Link, linked } from './links.ts'
export { MOST } from './vocab.ts'

/** The implementations a set of declarations needs. Keyed by the declaration's
 * own `name`, or by the name derived from its noun and verb for a module that
 * keys them that way — `noun_verb` for a tool that declared both, and the one
 * word itself for a tool that declared only a noun or only a verb. */
export type Runs<R = Bundle[]> = Record<string, Tool<R>['run']>

/** The implementations, fetched the first time one of the tools is called: a
 * host imports a package's code only for a tool somebody calls (@yaks/cli
 * `compose`). A declaration nothing implements throws then, on that call. */
export type Later<R = Bundle[]> = () => Promise<Runs<R>>

/** Join declarations to their implementations. `recovers` holds, under the
 * same names, what reads the outcome of an interrupted call (`Tool.recover`),
 * for the tools that declare `outlasts.recovers`; it is asked for only when
 * one does. */
export let loadTools = <R = Bundle[]>(
  docs: VocabDoc | VocabDoc[],
  runs: Runs<R> | Later<R>,
  recovers: Runs<R> | Later<R> = {},
): NamedTool<R>[] => {
  let decls = toolsIn(docs)
  if (typeof runs == 'function') {
    let recovering = async () =>
      typeof recovers != 'function'
        ? recovers
        : decls.some((d) => d.outlasts?.recovers)
        ? await recovers()
        : {}
    let joined: Promise<NamedTool<R>[]> | undefined
    let tools = () =>
      joined ??= Promise.all([runs(), recovering()])
        .then(([run, recover]) => loadTools(docs, run, recover))
    return decls.map((decl) => {
      let name = decl.name ?? toolName(decl)
      let found = async () => (await tools()).find((t) => t.name == name)!
      return {
        ...decl,
        name,
        run: async (call: Bundle, graph: Graph, signal?: AbortSignal) =>
          (await found()).run(call, graph, signal),
        ...decl.outlasts?.recovers
          ? {
            recover: async (
              call: Bundle,
              graph: Graph,
              signal?: AbortSignal,
            ) => (await found()).recover!(call, graph, signal),
          }
          : {},
      }
    })
  }
  let held = typeof recovers == 'function' ? {} : recovers
  return decls.map((decl) => {
    let name = decl.name ?? toolName(decl)
    let keyed = [decl.noun, decl.verb].filter(Boolean).join('_')
    let run = runs[name] ?? runs[keyed]
    if (!run) {
      throw new Error(
        `tool '${name}' is declared and not implemented — give loadTools a ` +
          `run under '${name}', or stop declaring it`,
      )
    }
    if (!decl.outlasts?.recovers) return { ...decl, name, run }
    let recover = held[name] ?? held[keyed]
    if (!recover) {
      throw new Error(
        `tool '${name}' declares outlasts.recovers and nothing recovers it — ` +
          `give loadTools a recovery under '${name}', or stop declaring it`,
      )
    }
    return { ...decl, name, run, recover }
  })
}

/**
 * Ranked search, where the program that opened the graph has it. The result
 * bundles carry a query-only `hit` with the title, kind, excerpt and source;
 * the tool answers the same compact shape over words and meaning.
 */
export type Search = (
  words: string,
  opts?: { limit?: number },
) => Bundle[] | Promise<Bundle[]>

/** What the generic tier's implementations need from the program that opened
 * the graph: the ranked search it may not have, and where a component is
 * documented at length. */
export type Seams = {
  /** the ranked search function; without it there is no `search`
   * implementation, and the declaration is not listed either (@yaks/mcp
   * `core`) */
  search?: Search
  /** Apply selected retained groups at the stores that own their archives. */
  restore?: (
    groups: Trash[],
  ) => Promise<{ bundles: Bundle[]; notices: string[] }>
  /** where a component is documented at length, when this program has such a
   * page — `graph_schema` returns the address beside the properties */
  guide?: Guide
  /** the extension keyword vocabularies this graph's documents use, which
   * `graph_schema`'s answer carries and its output schema admits */
  keywords?: Keywords[]
}

/** The names a `graph_schema` call asks for, however they were sent: those
 * given as components, and the one given as a kind. */
export let schemaNames = (
  args: Record<string, unknown>,
): { named: string[]; kind: string } => {
  // A component's name is one word, so a string of several, however they
  // are set apart (`topic persona`, `topic, persona`), is those names.
  let words = strings([args.component].flat())
    .flatMap((s) => s.split(/[\s,]+/).filter(Boolean))
  // A word set as an argument (`component=task`, `kind=task`) is that
  // argument; one this tool does not take (`space=yourname`) is refused
  // with the two it does, since it names no component.
  let set = words.map((w) => w.match(/^(\w+)=(.*)$/))
  let other = set.find((m) => m && !['component', 'kind'].includes(m[1]))
  if (other) {
    throw new Arguments(
      `Expected component or kind, not ${other[1]}: this command ` +
        `describes every component this graph declares, so call it ` +
        `with no arguments for the index, or with component '<name>'`,
    )
  }
  let named = words.flatMap((w, i) =>
    !set[i] ? [w] : set[i][1] == 'component' ? [set[i][2]] : []
  )
  let kind = str(args.kind) || set.find((m) => m?.[1] == 'kind')?.[2] ||
    ''
  return { named, kind }
}

/** How many rows a search answers when it asks for no window of its own: its
 * best, as the `search` tool's are. */
export let BEST = 20

// Why a query would answer more than `MOST` entities, if it would: its window
// is wider, or it has none and nothing on it filters, so it selects every
// entity the graph holds (`*` alone). A query that filters is read as asked.
let past = (ast: Query, args: Record<string, unknown>): Refused | undefined => {
  let n = ast.clauses.find((c) => c.kind == 'limit')?.n
  if (n != null) return n > MOST ? tooWide(ast, args) : undefined
  let filters = ast.clauses.some((c) =>
    c.kind == 'near' || c.kind == 'text' || !directive(c) &&
      !(c.kind == 'pred' && c.op == '?')
  )
  return filters ? undefined : new Arguments(
    `The query selects every entity without a filter or page size. ${queryPages}`,
  )
}

let tooWide = (ast: Query, args: Record<string, unknown>): Refused => {
  let { q: _, limit: _limit, fields: _fields, filters: _filters, ...scope } =
    args
  let clauses = ast.clauses.filter((c) => c.kind != 'limit')
  let call = (q: Query) => JSON.stringify({ ...scope, q: stringify(q) })
  let page = call(and(...clauses, limit(MOST)))
  let next = call(and(
    ...clauses.filter((c) => c.kind != 'after'),
    limit(MOST),
    after('<last entity.eid>'),
  ))
  return new Arguments(
    `Requested page exceeds the limit of ${MOST} rows.`,
    {},
    `Read a page with ${page}. In the same store, continue with ${next}, ` +
      'replacing <last entity.eid> with the last row’s entity.eid. Use .count for the total.',
  )
}

/**
 * The search a graph's own reads answer: every word a text clause, so a row
 * matches when it holds them all, best first where the storage ranks words
 * (@yaks/fts), each row wearing its `hit`. For a graph whose storage indexes
 * its text and that has no ranking of its own to offer.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { graph } from '@yaks/graph'
 * import { textSearch } from '@yaks/graph/tools'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * let body = { type: 'string', search: true }
 * let vocab = loadVocab([{ $defs: { note: { component: true, properties: { body } } } }])
 * let g = graph({ storage: ram(vocab), vocab })
 * await g.apply([
 *   { entity: { eid: 'n1' }, note: { body: 'The dentist moved to Wednesday' } },
 *   { entity: { eid: 'n2' }, note: { body: 'Lunch on Wednesday' } },
 * ])
 * let found = await textSearch(g)('dentist wednesday')
 * equal(found.map((b) => b.entity.eid), ['n1'])
 * ```
 */
export let textSearch =
  (graph: Pick<Graph, 'read' | 'vocab'>): Search => async (said, opts) => {
    let terms = termsOf(said)
    if (!terms.length) return []
    let line = hit(graph.vocab, terms)
    let rows = await graph.read(
      and(...terms.map(text), limit(opts?.limit ?? BEST)),
    )
    return rows.map((b) => ({ ...b, hit: line(b) }))
  }

// The words a search is asked for, each a term.
let termsOf = (said: string) =>
  said.replaceAll('"', ' ').split(/\s+/).filter(Boolean)

// A search's row as the `search` tool answers it: which entity, and its `hit`.
// Whole rows are graph_query's to answer: a search of a transcript finds the
// lines a tool answered, and each answer it carried whole, a screenshot or an
// earlier search's rows, was written into the transcript again (T-1572).
let compact = (vocab: Graph['vocab'], said: string) => {
  let line = hit(vocab, termsOf(said))
  return (b: Bundle): Bundle => ({ entity: b.entity, hit: b.hit ?? line(b) })
}

let str = (v: unknown): string => typeof v == 'string' ? v : ''
let num = (v: unknown): number | undefined =>
  typeof v == 'number' && Number.isFinite(v) ? v : undefined

/** graph_query accepts a standalone hex handle without its leading #. */
export let queryHead = (q: unknown): string => {
  let line = str(q).trim()
  return BARE.test(line) ? `.entity.eid=${line}` : line
}

// Whether a row read by id is an entity: it holds a component, or is the
// tombstone of one that was deleted. An identity holding nothing names nothing.
let held = (b: Bundle): boolean => b[TOMBSTONE] != null || comps(b).length > 0

let strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x) => typeof x == 'string') : []

// An id as a person writes one: a human id (`T-12`), a `#…` handle, an eid
// or the hex of one. None holds a comma, which a name may.
let idLike = (s: string) =>
  !!human(s) || SHORT.test(s) || BARE.test(s) || minted(s)

// A query clause among the ids, `in=recipes` or `.in=yak/platform`, as the
// page's grammar and the store's write it: no id holds `=`.
let clause = (s: string) => s.includes('=')

/**
 * What graph_show's `id` and `ids` said: the ids asked for, each once, and the
 * query clauses among them that narrow where they are read. Either field
 * takes one id or several, as a list or joined by commas, because callers
 * write both; a string is split only where every part is an id or a clause,
 * so a name that holds a comma stays one name.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { asked } from '@yaks/graph/tools'
 *
 * assertEquals(asked({ id: 'M-1,M-2', ids: ['M-2', 'in=yak/platform'] }), {
 *   ids: ['M-2', 'M-1'],
 *   clauses: ['.in=yak/platform'],
 * })
 * assertEquals(asked({ ids: 'Salt, pepper' }).ids, ['Salt, pepper'])
 * ```
 */
export let asked = (
  args: Record<string, unknown>,
): { ids: string[]; clauses: string[] } => {
  let said = [args.ids, args.id].flat()
    .filter((x): x is string => typeof x == 'string')
    .flatMap((s) => {
      let parts = s.split(',').map((p) => p.trim()).filter(Boolean)
      return parts.length > 1 && parts.every((p) => idLike(p) || clause(p))
        ? parts
        : [s.trim()]
    })
    .filter(Boolean)
  return {
    ids: [...new Set(said.filter((p) => !clause(p)))],
    clauses: [
      ...new Set(
        said.filter(clause).map((p) => p.startsWith('.') ? p : `.${p}`),
      ),
    ],
  }
}

/**
 * Whether row `b` is the entity `id` names, however it was written: its eid,
 * its human id, a handle or bare hex starting its eid, or its title.
 *
 * ```ts
 * import { answers } from '@yaks/graph/tools'
 *
 * let b = { entity: { eid: 'd8aaf2fd-0000-4000-8000-000000000001', prefix: 'M', num: 4 } }
 * answers('m-4')(b) // true
 * answers('#d8aaf2fd00')(b) // true
 * answers('M-5')(b) // false
 * ```
 */
export let answers = (id: string) => (b: Bundle): boolean => {
  let { eid, prefix, num } = b.entity as {
    eid: string
    prefix?: string | null
    num?: number | null
  }
  if (eid.toLowerCase() == id.toLowerCase()) return true
  let p = human(id)
  if (p) return num == p.num && (!p.prefix || prefix == p.prefix)
  let hex = SHORT.test(id) ? hexOf(id) : BARE.test(id) ? id : ''
  if (hex) {
    return eid.replaceAll('-', '').toLowerCase().startsWith(hex.toLowerCase())
  }
  return (b.doc as { title?: unknown } | undefined)?.title === id
}

/** A graph_show read in which none of the requested references were found. */
export class ShowMissing extends Refused {
  override name: string = SHOW_MISSING
}

type Miss = { id: string; reason: string }
type Shown = { rows: Bundle[]; missing: Miss[] }

// The eids `said` names, or the refusal of the first that names nothing.
let naming = async (graph: Graph, said: string[]) => {
  try {
    return await referenced(graph, said)
  } catch (error) {
    if (error instanceof Refused) return error
    throw error
  }
}

// Each id as the eid it names: the batch at once, and one at a time only when
// one of them refuses, so the rest are still read. An id that names nothing
// keeps its refusal's words.
//
// A minted id is read before it is addressed. Where it is live it names
// itself, whatever name it might also be (`referenced`), so only the ids not
// live are addressed. Over a reach, a read of an eid it has not seen goes to
// every store, and the time a read takes grows with how many stores it asks;
// a live id is answered without the name lookup asking every store.
let byId = async (
  graph: Graph,
  ids: string[],
  args: Record<string, unknown>,
): Promise<Shown> => {
  let early = [...new Set(ids.filter(minted))]
  let first = early.length ? await graph.get(early, undefined, on(args)) : []
  let live = new Set(first.filter(alive).map((b) => b.entity.eid))
  let rest = ids.filter((id) => !live.has(id))
  let all = rest.length ? await naming(graph, rest) : []
  let named = !(all instanceof Refused) ? all : await Promise.all(
    rest.map(async (id) => {
      let one = await naming(graph, [id])
      return one instanceof Refused ? one : one[0]
    }),
  )
  let eids = ids.map((id) => live.has(id) ? id : named[rest.indexOf(id)])
  let wanted = [...new Set(eids.filter((e) => typeof e == 'string'))]
  let later = wanted.filter((e) => !early.includes(e))
  let read = [
    ...first,
    ...later.length ? await graph.get(later, undefined, on(args)) : [],
  ]
  let rows = wanted.flatMap((e) => read.filter((b) => b.entity.eid == e))
    .filter(held)
  let found = new Set(rows.map((b) => b.entity.eid))
  let missing = ids.flatMap((id, i) => {
    let e = eids[i]
    if (typeof e != 'string') return [{ id, reason: e.message }]
    return found.has(e) ? [] : [{ id, reason: unnamed(id, graph.vocab) }]
  })
  return { rows, missing }
}

// The eids the ids a caller wrote for deleted entities name: a human id
// (`M-99`) or a handle answers as it does for a live one, through the graph's
// addressing; an id nothing addresses is taken as the eid it is.
let deleted = async (graph: Graph, ids: string[]): Promise<string[]> => {
  if (!ids.length) return ids
  let at = await graph.address(ids)
  return ids.map((id) => at.get(id) ?? id)
}

// The eid a deleted row's handle names among the saved rows. A composed graph
// reads no graves, so `deleted` leaves such a handle as written and the trash
// is where it is found. Every other id is already the eid to look for.
let saved = (entries: Trash[], id: string): string => {
  if (!handled(id)) return id
  let fit = [
    ...new Set(
      entries.flatMap((e) => e.bundles).filter(answers(id))
        .map((b) => b.entity.eid),
    ),
  ]
  if (fit.length > 1) throw new Arguments(fits(id, fit))
  return fit[0] ?? id
}

/** The read of graph_show's IDs with the clauses that narrow them. */
export let showLine = (ids: string[], clauses: string[]): string =>
  conjoin(`.entity.eid=${listed(ids)}`, ...clauses)

// The ids read where `clauses` narrow the read (`.in=yak/platform`), as the
// graph's own query reads them: it is the graph that knows what a clause
// names.
let within = async (
  graph: Graph,
  ids: string[],
  clauses: string[],
  args: Record<string, unknown>,
): Promise<Shown> => {
  let rows = (await graph.read(whole(showLine(ids, clauses)), on(args)))
    .filter(held)
  let where = clauses.join('&')
  let missing = ids.filter((id) => !rows.some(answers(id)))
    .map((id) => ({ id, reason: `${id} names nothing in ${where}` }))
  return { rows, missing }
}

/** Read the refs once, retaining the input and reason for each miss. */
export let showReferences = async (
  graph: Graph,
  args: Record<string, unknown>,
): Promise<Shown & { clauses: string[] }> => {
  let { ids, clauses } = asked(args)
  if (!ids.length) throw new Arguments('Give at least one id.')
  let shown =
    await (clauses.length
      ? within(graph, ids, clauses, args)
      : byId(graph, ids, args))
  return { ...shown, clauses }
}

// What graph_query says of an answer whose walk was cut.
let CUT =
  `Incomplete: a walk in this query stopped at its limit of ${
    WALK_LIMIT.toLocaleString('en-US')
  } entities that lead further, so what lies past them is missing. Start the ` +
  'walk nearer what you want, or cap its hops ([<=3]).'

/** Say what an answer is missing beside the entities it found. */
export let shownWith = (
  rows: Bundle[],
  call: Bundle,
  body: string,
): Bundle[] => [...rows, {
  entity: { eid: '$said' },
  content: { body },
  output: { source: call.entity.eid },
}]

/** A batch to write, with a line for the caller about each computed property
 * it gives a value ({@link unwritten}). The line is never written. */
export let noted = (
  batch: Bundle[],
  call: Bundle,
  vocab: Graph['vocab'],
): Bundle[] => {
  let lines = unwritten(batch, vocab)
  return lines.length
    ? [...batch, {
      entity: { eid: TOLD },
      content: { body: lines.join('\n') },
      output: { source: call.entity.eid },
    }]
    : batch
}

// The branch a call reads on, where it names one.
let on = (args: Record<string, unknown>) =>
  typeof args.branch == 'number' ? { branch: args.branch } : undefined

// Branch `id`'s graph, refused where the graph keeps none.
let branched = (graph: Graph, id: number): Promise<Graph> => {
  if (!graph.branches) throw new Refused('this graph keeps no branches')
  return graph.branches.on(id)
}

let queryPatch = (graph: Graph, q: unknown): Bundle[] => {
  try {
    let ast = parse(str(q))
    let first = ast.clauses[0]
    // A leading address is the sole shorthand around the shared grammar.
    // Leave every other clause to strict adoption, never a second parser.
    if (first?.kind == 'text') {
      ast = {
        ...ast,
        clauses: [eq('entity.eid', first.value), ...ast.clauses.slice(1)],
      }
    } else if (first?.kind == 'var' && first.value === undefined) {
      ast = {
        ...ast,
        clauses: [
          eq('entity.eid', '$' + first.name),
          ...ast.clauses.slice(1),
        ],
      }
    }
    let targets = 0
    map(ast, (clause) => {
      if (
        clause.kind == 'pred' && clause.path.join('.') == 'entity.eid'
      ) targets++
      return clause
    })
    if (targets != 1) {
      throw new Arguments(
        'q patches one entity by id, not a selection: ' +
          "send q: '<eid> .component.property=value' to update it, or " +
          "q: '$new .component.property=value' to create one. " +
          'For several entities, send bundles: ' +
          '[{"entity":{"eid":"<eid>"},"component":{"property":"value"}}]. ' +
          'The array argument is bundles, not entities. ' +
          'To change query matches, read them first, then send a bundle per returned eid.',
      )
    }
    let patch = adopt(ast, graph.vocab, { strict: true })
    let eid = patch.entity?.eid
    if (typeof eid != 'string' || !eid) {
      throw new Arguments('Give a nonempty entity.eid.')
    }
    if (!Object.keys(patch).some((name) => name != 'entity')) {
      throw new Arguments(
        'Give a component or property to write after the id: ' +
          "q: '<eid> .component.property=value' sets a property, " +
          '.component adds a component and !component removes it. ' +
          'To read the entity, use graph_show.',
      )
    }
    // Addressing is the write door's job, just as for --bundles: names and
    // human ids must already exist; a fresh UUID or $name creates an entity.
    return formed([{ ...patch, entity: { eid } }])
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) {
      throw new Arguments(error.message)
    }
    throw error
  }
}

/**
 * The implementations behind ./vocab.json — the generic tier, every one of
 * them taking bundles in and returning bundles out. `search` appears only
 * where the caller passed a search function, which leaves the tool unlisted
 * rather than listed and unable to run.
 *
 * There is no shorthand here for any particular domain — no `book_shelve`, no
 * `task_done`. A bundle already carries everything such a tool would carry,
 * and an agent that knows the bundle format can write anything the vocabulary
 * declares without a tool per component. Sugar belongs in a plugin, which contributes
 * its tools the same way it contributes components ({@link Tool}).
 */
export let runs = (seams: Seams = {}): Runs => {
  let find = seams.search
  return {
    // The tool does not write: the bundles it answers are the write, landed by
    // the runner signed as the caller, and the batch as applied is what comes
    // back. `check: true` makes the call a rehearsal, which the runner answers
    // with what a kept write would have returned (@yaks/tools).
    graph_apply: (call, graph) => {
      let args = argsOf(call)
      let { q, bundles, edits, links, id, text, path, was } = args
      let field = String(path ?? 'doc.body')
      if (id !== undefined && text === undefined) {
        throw new Arguments(`Give text to replace ${field} on entity ${id}.`)
      }
      if (text !== undefined && id === undefined) {
        throw new Arguments('text needs id.')
      }

      let editing = edits !== undefined || links !== undefined ||
        id !== undefined
      if (!editing && q === undefined && bundles === undefined) {
        throw new Arguments(
          'Give q or bundles, edits, links, or id with text. ' +
            'For example, send bundles: ' +
            '[{"doc":{"title":"…"}}] or ' +
            "q: '$new .doc.title=Example'.",
        )
      }
      let batch = bundles === undefined ? [] : formed(bundles, true)
      if (q !== undefined) batch = [...batch, ...queryPatch(graph, q)]
      if (!editing) return noted(batch, call, graph.vocab)

      let changes = (edits ?? []) as Edit[]
      if (id !== undefined) {
        changes = [...changes, {
          id: String(id),
          text: [{
            path: field,
            replace: String(text),
            ...(was === undefined ? {} : { was: was as string | null }),
          }],
        }]
      }
      // Text edits read from the branch where the write will land.
      let base = on(args)
      return (base ? branched(graph, base.branch) : Promise.resolve(graph))
        .then((g) =>
          Promise.all([
            edited(g, changes, batch),
            linked(g, (links ?? []) as Link[]),
          ])
        ).then(([patches, edges]) =>
          noted([...batch, ...patches, ...edges], call, graph.vocab)
        )
    },
    // The one concession to typing by hand is the query line:
    // `.book.status=shelved` is the grammar @yaks/query owns, so this takes it as a string, and each
    // of the optional `filters` narrows the whole of it (`conjoin`); `limit`
    // and `fields` are its `.limit=` and `.fields=`. It stays a line, because a graph may pass it on as one: the yaks.app reach reads its
    // riders off the text and asks each store over HTTP. A line that asks for
    // a reduction (`.count`, `.tally=`, `.distinct=`) asks about the selection,
    // not its members, and is answered as `/query` answers it: the value, said
    // the way graph_schema says its answer. A search with no window of its
    // own answers its best `BEST`: `mossvale` matched 13,065 entities, more
    // than one read may hold whole and more than anyone reads past the best.
    // A search that names no component answers its rows whole, each wearing
    // the `hit` the `search` tool answers, so a reader of the text reads a
    // line a row instead of every body, and graph_show reads one whole.
    // A batch answers one value: each bundle's answer, in order.
    graph_query: async (call, graph) => {
      let args = argsOf(call)
      let n = num(args.limit)
      let fields = str(args.fields)
      // What narrows q narrows each bundle of a batch.
      let lines = bundlesIn(queryHead(args.q)).map((part) =>
        conjoin(
          part,
          ...strings(args.filters),
          n == null ? '' : `.limit=${n}`,
          fields ? `.fields=${fields}` : '',
        )
      )
      if (!lines[0]) throw new Arguments('Give a query line.')
      let opts = { requireContainsValue: true }
      let asts = batch(lines, opts)
      let asked = asts.map((ast, i) => {
        let ask = unfiltered(ast)
        if (ask) throw new Arguments(asksOnly(ast, ask))
        if (aggregate(ast)) return ast
        let wide = past(ast, args)
        if (wide) throw wide
        let best = words(ast).length &&
          !ast.clauses.some((c) => c.kind == 'limit')
        if (asts.length == 1 && ast === parse(lines[i], opts)) {
          return whole(best ? conjoin(lines[i], `.limit=${BEST}`) : lines[i])
        }
        return best ? and(...ast.clauses, limit(BEST)) : ast
      })
      let lit = (ast: Query, rows: Bundle[]) => {
        let said = words(ast)
        if (!said.length || named(graph.vocab, ast)) return rows
        let line = hit(graph.vocab, said)
        return rows.map((b) => ({ ...b, hit: line(b) }))
      }
      // A walk cut at its limit answers as if it had reached everything, so
      // the caller is told beside the answer.
      let cut = async (answer: Bundle[]) => {
        let asks = cutOf(...asts)
        return asks && (await graph.read(asks, on(args))).length
          ? shownWith(answer, call, CUT)
          : answer
      }
      let value: unknown
      if (asts.length > 1) {
        let all = await answered(graph, asked as Query[], on(args))
        value = all.map((one, i) =>
          Array.isArray(one) ? lit(asts[i], one) : one
        )
      } else {
        let op = aggregate(asts[0])
        if (!op) {
          return cut(lit(asts[0], await graph.read(asked[0], on(args))))
        }
        value = reduced(op, await graph.rows(asked[0], on(args)))
      }
      return cut([{
        entity: { eid: '$said' },
        output: { source: call.entity.eid, value },
      }])
    },
    graph_show: async (call, graph) => {
      // The entities asked for, each one whole and each one once, and nothing
      // else: what points at them is a query of its own (`.refs=<id>`). An id
      // that names nothing is said after the rest rather than refusing them,
      // so one miscopied id costs no second call; only a call naming nothing
      // at all is refused. The ids are resolved here, one by one where one
      // refuses, rather than by the runner, which would refuse the call for
      // its first unknown id.
      let { rows, missing } = await showReferences(graph, argsOf(call))
      // What a plugin has to tell about one of them (`Plugin.remark`).
      let remarks = rows.flatMap((b) =>
        graph.plugins.flatMap((p) => p.remark?.(b) ?? [])
      )
      if (!missing.length) {
        return remarks.length ? shownWith(rows, call, remarks.join('\n')) : rows
      }
      let said = missing.map(({ reason }) => reason).join('; ')
      // A call naming nothing at all is told where an id that exists is
      // found: by its words, or by what it holds.
      if (!rows.length) {
        throw new ShowMissing(
          `${said}; ${
            find ? 'search by its words or ' : ''
          }query by what it holds`,
        )
      }
      let others = `${said}; ${
        rows.length == 1 ? 'the other is' : `the other ${rows.length} are`
      } shown`
      return shownWith(rows, call, [others, ...remarks].join('\n'))
    },
    graph_trash: async (call, graph) => {
      let args = argsOf(call)
      let ids = args.ids === undefined
        ? undefined
        : await deleted(graph, strings(args.ids))
      let value = await readTrash(graph, ids, undefined, {
        id: str(args.id) || undefined,
        after: str(args.after) || undefined,
        limit: num(args.limit),
      })
      return [{
        entity: { eid: '$said' },
        output: { source: call.entity.eid, value },
      }]
    },
    graph_restore: async (call, graph) => {
      let args = argsOf(call)
      let ids = await deleted(graph, strings(args.ids)), id = str(args.id)
      if (!id && !ids.length) throw new Arguments('Give id or ids.')
      if (id && ids.length) {
        throw new Arguments('Give either id or ids, not both.')
      }
      let entries = await readTrash(
        graph,
        id ? undefined : ids,
        undefined,
        id ? { id } : undefined,
      )
      let newest = ids.map((id) => saved(entries, id)).map((eid) =>
        entries.find((entry) => entry.bundles.some((b) => b.entity.eid == eid))
      ).filter((entry): entry is Trash => !!entry)
      let chosen = id ? entries : [...new Set(newest)]
      if (!chosen.length) {
        throw new Arguments('No deletion matches the given id or ids.')
      }
      let notices: string[] = []
      let patches: Bundle[]
      if (seams.restore) {
        let restored = await seams.restore(chosen)
        patches = restored.bundles
        notices = restored.notices
      } else {
        patches = await restoring(graph, chosen, {
          notice: (text) => notices.push(text),
        })
      }
      return notices.length
        ? [...patches, {
          entity: { eid: '$said' },
          content: { body: notices.join('\n') },
          output: { source: call.entity.eid },
        }]
        : patches
    },
    graph_schema: (call, graph) => {
      let args = argsOf(call)
      let v = graph.vocab
      let { named, kind } = schemaNames(args)
      let kinds = new Set<string>()
      let unknown: string[] = []
      let comps = named.flatMap((name) => {
        if (v.comp(name)) return [name]
        if (v.kind(name)) {
          kinds.add(name)
          return []
        }
        let matches = related(v, name)
        if (!matches.length) unknown.push(name)
        return matches
      })
      if (kind && !v.kind(kind) && !v.comp(kind)) {
        let [match] = related(v, kind, 'kind')
        if (match) kind = match
        else unknown.push(kind)
      }
      let notice = ''
      if (unknown.length) {
        let missing = unknown.map((name) => {
          let near = schemaHints(v, name)
          return `'${name}'${
            near.length ? ` (closest: ${near.join(', ')})` : ''
          }`
        })
        notice = `no component ${
          missing.join(', ')
        } — omit arguments for the index of components and kinds`
        if (kind ? !v.kind(kind) : !kinds.size) throw new Arguments(notice)
      }
      if (kind && !v.kind(kind)) {
        throw new Arguments(
          `'${kind}' is a component, not a kind — the kinds are ` +
            `${v.kinds.join(', ')}; ask for it as component instead`,
        )
      }
      let about = kind
        ? { kind }
        : { comps: [...new Set(comps)], kinds: [...kinds] }
      return [{
        entity: { eid: '$said' },
        content: {
          body: [
            proseOf(v, about, seams.guide),
            ...(notice ? ['## Unresolved names', notice] : []),
          ].join('\n\n'),
        },
        output: { source: call.entity.eid, value: schemaOf(v, about) },
      }]
    },
    ...(find
      ? {
        search: async (call: Bundle, graph: Graph) => {
          let args = argsOf(call)
          let words = str(args.words).trim()
          if (!words) throw new Arguments('Give words to search for.')
          return (await find(words, { limit: num(args.limit) }))
            .map(compact(graph.vocab, words))
        },
      }
      : {}),
  }
}

// The first component a line asks for (`?topic`) when nothing on it filters.
// `?comp` carries a component on the entities a filter selects, so alone it
// answers the newest entities of every kind, which a caller who wrote it never
// meant: a model new to the grammar reads `?topic` as "has topic". `.near`
// ranks the whole graph, so beside it nothing else need filter.
let unfiltered = (ast: Query): Pred | undefined => {
  let asks = ast.clauses.filter((c): c is Pred =>
    c.kind == 'pred' && c.op == '?'
  )
  let filters = ast.clauses.some((c) =>
    c.kind == 'near' || !directive(c) && !asks.includes(c as Pred)
  )
  return filters ? undefined : asks[0]
}

// The refusal of a line that only asks, with the line it probably meant: its
// first ask made the filter.
let asksOnly = (ast: Query, ask: Pred): string => {
  let name = ask.path.join('.')
  let asked = ast.clauses.filter((c) => c.kind == 'pred')
    .map((c) => `?${(c as Pred).path.join('.')}`).join(' ')
  let meant = stringify(map(ast, (c) => c === ask ? present(name) : c))
  return `${asked} filters nothing: ?${name} carries ${name} on the ` +
    `entities a filter selects, so alone it answers the newest entities of ` +
    `every kind — to select the entities that have ${name}, write ${meant}`
}

/**
 * The generic tier, declared and implemented: ./vocab.json's entries paired
 * with {@link runs}. A graph with no ranked search has no `search` tool at
 * all — the declaration is left unread rather than listed unable to run.
 *
 * The declarations are read rather than checked ({@link toolsSaid}), because
 * they are this package's own and its tests check them against the
 * meta-schema, so no program pays to check them again at load. Each transport
 * restates the arguments in
 * the form it accepts (@yaks/mcp `core`, which is also what shapes this tier
 * for one server).
 */
export let tier = (seams: Seams = {}): NamedTool[] => {
  let doing = runs(seams)
  return declared({ keywords: seams.keywords, search: !!seams.search })
    .map((decl) => ({
      ...decl,
      run: doing[decl.name],
      ...(decl.name == 'graph_restore' && seams.restore
        ? { applied: true }
        : {}),
    }))
}

/** Every name the generic tier declares, whether or not a given graph lists
 * all of them. A transport that restates the tier in the form it accepts
 * (@yaks/mcp `core`) drops these from the tool list its host handed it, so
 * each of them is listed once rather than twice under one name. */
export let generic: string[] = toolsSaid(graphDoc).map((decl) =>
  decl.name ?? toolName(decl)
)
