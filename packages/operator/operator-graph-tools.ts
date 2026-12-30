import { argsOf, type Bundle, type Graph, type Tool } from '@yaks/graph'
import {
  answers,
  asked,
  queryHead,
  schemaNames,
  showLine,
  ShowMissing,
  shownWith,
  showReferences,
} from '@yaks/graph/tools'
import { conjoin, listed, whole } from '@yaks/query/core'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { core, type CoreOpts, inputSchemaOf } from '@yaks/mcp'
import { queryGuided } from '@yaks/mcp/tools'
import { refusalOf } from '@yaks/tools'
import { CallError } from '@yaks/tools/errors'
import type { Vocab } from '@yaks/vocab'
import { apart } from '@yaks/identity/admission'
import { SPACE as SPACE_AIM } from '@yaks/platform/aim'
import type { Space } from '@yaks/platform/directory-types'
import type { DraftedNames } from '@yaks/store/store-composition'
import { writeSpace } from '@yaks/store/store-reach'
import { addressOf, firstQueryPage, scope } from '@yaks/store/query-line'
import { refuse, str } from '@yaks/tools/arguments'
import { parse } from '@yaks/id'
import { attachmentsOf } from './operator-attachments.ts'
import { NOT_A_WRITER } from './operator-seat.ts'

let SPACE = str(SPACE_AIM)

/** What a host lends the graph tools of one caller. */
export type GraphToolsHost = {
  /** whether an Operator is calling, which reads its own store on a miss */
  operating: boolean
  /** the space a call names, and the caller's own Operator store there */
  own: (args: Record<string, unknown>) => Promise<{
    space: Space
    who: { person?: string | null; contentApp?: string }
    query: (q: string) => Promise<unknown>
    apply: (bundles: Bundle[]) => Promise<Bundle[]>
  }>
  /** the words an Operator's store speaks */
  vocab: () => Promise<Vocab>
}

type SpaceAt = (slug: unknown) => Promise<{ eid: string }>

// The connector's generic graph tools take the arguments nearly every other
// tool here takes, so a caller carrying `space` and `app` over from app_files
// is answered rather than refused, at every door that lists them: the
// connector, the Operator and a code_mode script alike.
//
// The reach is every app the caller can read, so `app` (with `space` where two
// spaces have an app by that name) narrows: a query to that app's rows (`.in=`)
// and a write's bundles to that app (`$app`). An id names one entity in every
// app, so graph_show reads it whole without them, and with them reads it in
// that app alone, as `in=<app>` among its ids does. `self` reads the
// caller's Operator attachment metadata in the space instead of the apps, and
// writes to their own conversations there what is theirs to write
// (operator-access.ts `mayWrite`).
let SELF = {
  type: 'boolean',
  description:
    'Read your Operator attachment and artifact metadata in this space instead of the apps.',
}

let SELF_APPLY = {
  type: 'boolean',
  description:
    'Write bundles to your Operator conversations in this space instead of ' +
    'the apps. Only two things there are yours to write: your own drafts, ' +
    'and the archive mark on a line of one of your conversations. ' +
    'The Operator writes the rest: ask it ' +
    'with operator_chat; memory_save, task_new and goal_new write its ' +
    'memories, tasks and goals.',
}

let APP = {
  graph_query: str(
    'the app slug, as in <space>.yaks.app/<app>/, to read only its rows; ' +
      'use yak/platform for the platform directory; omitted, every app you can reach',
  ),
  graph_show: str(
    'the app slug, as in <space>.yaks.app/<app>/, to read the ids in that ' +
      'app alone (yak/platform for the platform directory); omitted, every ' +
      'app you can reach, and for an id no app holds, the Operator store of ' +
      'the named space',
  ),
  graph_apply: str(
    'the app slug, as in <space>.yaks.app/<app>/, that bundles write to, ' +
      'or <space>/<app> where two spaces have that app name. With app ' +
      'omitted, an explicit space limits the write to that space, and a ' +
      'patch to tasks or goals no app holds goes to the space that keeps them',
  ),
}

type Scoped = keyof typeof APP
let scoped = (name: string): name is Scoped => Object.hasOwn(APP, name)

// The one app `app` and `space` name, as the `.in=` clause and `$app` write it.
// An app named with its space (`checks/card-box`) is that app, read as a
// top-level call reads it (`addressOf`), so the space is never joined in front
// of it again (bug c256c74b8b).
let named = (space: unknown, app: unknown): string | undefined => {
  if (typeof app != 'string' || !app) return undefined
  let said = typeof space == 'string' && space ? space : undefined
  let at = addressOf(said, app)
  if (at) return `${at.space}/${at.app}`
  return said ? `${said}/${app}` : app
}

/** A read's app as an `.in=` clause, before the connector picks its reach:
 * graph_query's filter, and an `in=` among graph_show's ids. */
export let inApp = (
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> => {
  if (args.self || (name != 'graph_query' && name != 'graph_show')) return args
  let { space, app, ...rest } = args
  let at = named(space, app)
  if (!at) return args
  if (name == 'graph_show') {
    return { ...rest, ids: [[rest.ids ?? []].flat(), `in=${at}`].flat() }
  }
  let filters = Array.isArray(rest.filters) ? rest.filters : []
  return { ...rest, filters: [`.in=${at}`, ...filters] }
}

/** The one app a graph_query or graph_show read from, as its `.in=` clause
 * names it: its `space` and `app`, or an `.in=` its own query or ids say.
 * Nothing for a read of every app in reach, or of the caller's own store.
 *
 * ```ts
 * import { readIn } from './operator-graph-tools.ts'
 * import { assertEquals } from '@std/assert'
 *
 * assertEquals(readIn('graph_query', { app: 'railway', space: 'jeff' }), 'jeff/railway')
 * assertEquals(readIn('graph_query', { q: '.doc&.in=recipes' }), 'recipes')
 * assertEquals(readIn('graph_show', { ids: ['#3b5bc70420', 'in=recipes'] }), 'recipes')
 * assertEquals(readIn('graph_query', { q: '.doc', app: 'railway', self: true }), undefined)
 * assertEquals(readIn('graph_apply', { app: 'railway' }), undefined)
 * ```
 */
export let readIn = (
  name: string,
  args: Record<string, unknown>,
): string | undefined => {
  if (args.self) return
  let at = named(args.space, args.app)
  let said = (seg: unknown) =>
    typeof seg == 'string' ? scope(seg).said : undefined
  if (name == 'graph_query') {
    return at ?? [args.q, ...[args.filters ?? []].flat()].map(said)
      .find(Boolean)
  }
  if (name == 'graph_show') {
    // Use the same normalized clauses as showReferences: callers can put
    // `.in=` or `in=` in either field or a comma-separated list. Its first
    // clause takes precedence, including when inApp adds one from `app`.
    let { ids, clauses } = asked(inApp(name, args))
    return clauses.length ? scope(showLine(ids, clauses)).said : undefined
  }
}

// The directory is outside the default app reach. Check it only for callers
// who can read it, so the retry can name the store without echoing references.
let directoryMatches = async (graph: Graph, ids: string[]) => {
  try {
    return await graph.read(whole(conjoin(
      `.entity.eid=${listed(ids)}`,
      `.in=${PLATFORM_STORE}`,
    )))
  } catch (error) {
    if (refusalOf(error)) return []
    throw error
  }
}

// The ids a named space's Operator store holds, read by a caller with its
// seat. A caller without the seat, or outside the space, reads nothing here.
let inOperatorStore =
  (host: GraphToolsHost, named: { space: unknown }) =>
  async (ids: string[]): Promise<Bundle[]> => {
    // A caller outside the space, or without its seat, keeps today's answer.
    let seat: Awaited<ReturnType<GraphToolsHost['own']>>
    try {
      seat = await host.own(named)
    } catch (error) {
      if (refusalOf(error)) return []
      throw error
    }
    if (!seat.who.person || seat.who.contentApp) return []
    // The store reads an eid as an eid; a human id (T-12) as its number,
    // which every series counts for itself, so its letter is matched here.
    let answered = await Promise.all(ids.map(async (id) => {
      let p = parse(id)
      let rows = await seat.query(
        p ? `.entity.num=${p.num}` : `.entity.eid=${id}`,
      )
      return Array.isArray(rows) ? (rows as Bundle[]).filter(answers(id)) : []
    }))
    return answered.flat()
  }

let located = async (
  graph: Graph,
  call: Bundle,
  args: Record<string, unknown>,
  operator: boolean,
  seat?: (ids: string[]) => Promise<Bundle[]>,
): Promise<Bundle[]> => {
  let { rows, missing, clauses } = await showReferences(graph, args)
  if (!missing.length) return rows
  let ids = missing.map(({ id }) => id)
  let there = clauses.length ? [] : await directoryMatches(graph, ids)
  let unfound = ids.filter((id) => !there.some(answers(id)))
  // What no app holds may be in the space's Operator store. A read that
  // names an app (`in=`) is narrowed to that app and never reaches it.
  let inStore = seat && !clauses.length && unfound.length
    ? await seat(unfound)
    : []
  let absent = unfound.filter((id) => !inStore.some(answers(id)))
  let found = [...rows]
  for (let row of [...there, ...inStore]) {
    if (!found.some(({ entity }) => entity.eid == row.entity.eid)) {
      found.push(row)
    }
  }
  if (!absent.length) return found
  let note = `These references name nothing in this store selection: ${
    absent.map((id) => JSON.stringify(id)).join(', ')
  }. Use search or graph_query in the store that owns them, then copy its returned references.`
  // The Operator uses this signal to read its own store or open a Read.
  if (operator && !found.length) throw new ShowMissing(note)
  return shownWith(found, call, note)
}

let pagedQuery = async (tool: Tool, call: Bundle, graph: Graph) => {
  let cut: Awaited<ReturnType<typeof firstQueryPage>> | undefined
  let bundles = await tool.run(call, {
    ...graph,
    read: async (query, opts) => {
      if (typeof query != 'string') return await graph.read(query, opts)
      let page = await firstQueryPage(
        query,
        (line) => Promise.resolve(graph.read(whole(line), opts)),
      )
      cut = page
      return page.rows
    },
  })
  if (!cut?.note) return bundles
  let [said] = shownWith([], call, cut.note)
  return [...bundles, { ...said, $page: cut.page }]
}

// Attach the destination to bundles after graph_apply has built the patch.
// The same target then applies to raw bundles, q, and field and link edits.
let targeted = async (
  spaceAt: SpaceAt,
  args: Record<string, unknown>,
  bundles: Bundle[],
): Promise<Bundle[]> => {
  let target = { app: args.app, space: args.space }
  apart(target)
  let space = target.space && !target.app
    ? await spaceAt(target.space)
    : undefined
  return bundles.map((b) => {
    if (target.app && '$app' in b) return b
    let app = { space: target.space, app: b.$app ?? target.app }
    apart(app)
    let at = named(app.space, app.app)
    if (at) return { ...b, $app: at }
    return { ...b, [writeSpace]: space?.eid }
  })
}

// What `self` asks of the caller's attachments, as one query: graph_query's
// line with its filters and limit, or graph_show's ids.
let selfQuery = (name: Scoped, args: Record<string, unknown>) =>
  conjoin(
    name == 'graph_query'
      ? queryHead(args.q)
      : `.entity.eid=${asked(args).ids.join(',')}&*`,
    ...Array.isArray(args.filters) ? args.filters.map(String) : [],
    ...typeof args.limit == 'number' ? [`.limit=${args.limit}`] : [],
  )

type DraftIn = (
  names: string[],
  app?: string,
  space?: string,
) => Promise<DraftedNames | undefined>

// A tool's answer with a note above its prose.
let noted = (answer: Awaited<ReturnType<Tool['run']>>, note: string) =>
  [answer].flat().map((b) => {
    let body = (b as Bundle & { content?: { body?: string } }).content?.body
    return body == null ? b : { ...b, content: { body: `${note}\n\n${body}` } }
  }) as Bundle[]

let spaceSchema = (
  host: GraphToolsHost,
  tool: Tool,
  vocabIn: (space: string) => Promise<Vocab>,
  vocabAt: (app: string) => Promise<Vocab>,
  draftIn?: DraftIn,
): Tool => {
  let schema = inputSchemaOf(tool)
  return {
    ...tool,
    inputSchema: {
      ...schema,
      properties: {
        ...schema.properties as Record<string, unknown>,
        app: str(
          'Read one app’s vocabulary. Use space/app, or yak/platform for the platform directory.',
        ),
        space: str(
          'Read the vocabulary of the apps you can reach in this space. ' +
            'Give its slug, id or former slug. Omit for all reachable apps.',
        ),
      },
    },
    run: async (call, graph) => {
      let { space: slug, app, ...args } = argsOf(call)
      let at = named(slug, app)
      let space = at || slug == null
        ? undefined
        : (await host.own({ space: slug })).space.eid
      let vocab = at
        ? await vocabAt(at)
        : space
        ? await vocabIn(space)
        : graph.vocab
      let run = (vocab: Vocab) =>
        tool.run(
          { ...call, call: { ...call.call as object, args } },
          { ...graph, vocab },
        )
      let { named: comps, kind } = schemaNames(args)
      let missing = [...comps, kind].filter((name) =>
        name && !vocab.comp(name) && !vocab.kind(name)
      )
      let draft = missing.length
        ? await draftIn?.(missing, at, space)
        : undefined
      if (!draft) return run(vocab)
      if ('vocab' in draft) return noted(await run(draft.vocab), draft.note)
      try {
        return await run(vocab)
      } catch (error) {
        let refusal = refusalOf(error)
        if (!refusal) throw error
        throw new CallError(refusal.code, refusal.said, draft.detail)
      }
    },
  }
}

/** The connector's ordinary graph tools, with `space` and `app` on the reads
 * and the write, and with `self` a read of one's Operator attachments, or a
 * write to one's Operator conversations. That write lands in the Operator's
 * store, so its answer is the batch as applied there, in words the runner
 * keeps beside the call rather than bundles it would write to the apps. */
export let attachmentCore = (
  host: GraphToolsHost,
  { queryGuide, ...opts }: CoreOpts,
  spaceAt: SpaceAt,
  vocabIn: (space: string) => Promise<Vocab>,
  vocabAt: (app: string) => Promise<Vocab>,
  editIn: (graph: Graph, app?: string, space?: string) => Promise<Graph>,
  draftIn?: DraftIn,
): Tool[] =>
  core(opts).map((tool): Tool => {
    let name = tool.name ?? ''
    if (name == 'graph_schema') {
      return spaceSchema(host, tool, vocabIn, vocabAt, draftIn)
    }
    if (!scoped(name)) return tool
    let schema = inputSchemaOf(tool)
    let writes = name == 'graph_apply'
    return {
      ...tool,
      inputSchema: {
        ...schema,
        properties: {
          ...schema.properties as Record<string, unknown>,
          space: SPACE,
          app: APP[name],
          self: writes ? SELF_APPLY : SELF,
        },
      },
      run: async (call, graph) => {
        let said = argsOf(call)
        if (!said.self) {
          let { space: _, app: __, self: ___, ...args } = inApp(name, said)
          if (name == 'graph_show') {
            let seat = said.space
              ? inOperatorStore(host, { space: said.space })
              : undefined
            return located(graph, call, args, host.operating, seat)
          }
          let locatedCall = { ...call, call: { ...call.call as object, args } }
          if (name == 'graph_query') {
            return pagedQuery(tool, locatedCall, graph)
          }
          let target = { app: said.app, space: said.space }
          apart(target)
          let app = named(target.space, target.app)
          // Text edits read existing values to build their guards. Read them
          // where the patch will land. Link endpoints may name
          // other spaces, and a raw bundle can override the call's app.
          let text = args.text !== undefined || Array.isArray(args.edits) &&
              args.edits.some((edit) => edit?.text?.length)
          let override = Array.isArray(args.bundles) &&
            args.bundles.some((b) => b && typeof b == 'object' && '$app' in b)
          let source = text && !override &&
              !(Array.isArray(args.links) && args.links.length)
            ? await editIn(
              graph,
              app,
              !app && target.space
                ? (await spaceAt(target.space)).eid
                : undefined,
            )
            : graph
          return targeted(spaceAt, said, await tool.run(locatedCall, source))
        }
        let { space: _, app: __, self: ___, ...args } = said
        let { who, query, apply } = await host.own(said)
        // The store's own door also answers a content panel, for its page.
        if (!who.person || who.contentApp) throw refuse('access', NOT_A_WRITER)
        if (writes) {
          if (!Array.isArray(args.bundles) || !args.bundles.length) {
            throw refuse('arguments', 'Name the bundles to write.')
          }
          let wrote = await apply(args.bundles)
          return [{
            entity: { eid: '$applied' },
            content: { body: JSON.stringify(wrote) },
            output: { source: call.entity.eid, value: { bundles: wrote } },
          }]
        }
        return await attachmentsOf(
          query,
          who.person,
          await host.vocab(),
          selfQuery(name, args),
          call.entity.eid,
        )
      },
    }
  }).map((tool) =>
    tool.name == 'graph_query' && queryGuide
      ? { ...tool, run: queryGuided(tool.run, queryGuide) }
      : tool
  )
