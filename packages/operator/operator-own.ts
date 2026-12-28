// The Operator's own tools: the ones its store composes (its config's
// `tools` facets: @yaks/task, @yaks/goal, @yaks/memory, @yaks/trial, and the
// graph's generic tier), each made over the store as one reader reads it
// (@yaks/host `over`, `seenBy`). Their reads, their search and every package's
// runs see only what that person may, so a turn for them reads nothing they
// could not.
import type { Comp, Graph, NamedTool } from '@yaks/graph'
import { offered } from '@yaks/graph'
import { textSearch } from '@yaks/graph/tools'
import type { Host, View } from '@yaks/host'
import type { Tool } from '@yaks/session'
import { general, type Serving } from '@yaks/session/general'
import type { Reach } from '@yaks/session/send'
import { resolveReferences, unreferenced } from '@yaks/tools'
import type { Requesting } from '@yaks/task/tools'
import { worded } from '@yaks/tools/result'
import { inputSchemaOf } from '@yaks/tools/schema'
import type { ToolOptions } from '@yaks/tracker/tools'
import type { BudgetDirectory } from '@yaks/billing/budget-door'
import { type Reader, seenBy } from './operator-access.ts'
import { memoryAudience } from './operator-memory.ts'
import type { Store } from './operator-root.ts'

/** The Operator's store, and what its composition makes tools over. */
export type Composed = Store & Pick<Host, 'over'>

/** What `reader` holds of the Operator's own store: the store as they read
 * it, its tools over that, and the package each tool is from. */
export type Own = {
  graph: Graph
  tools: NamedTool[]
  /** the package a tool is from: @yaks/graph for the generic tier */
  from: (tool: string) => string | undefined
}

/** The generic tier's provider, beside the packages' own. */
export const GENERIC = '@yaks/graph'

// Composed for the connector, whose caller is a person: the sessions their
// machines run. The Operator starts its own helpers.
let CONNECTOR = ['@yaks/spawn']

// Composed for the platform's admin alone (`administering`).
let ADMIN = ['@yaks/tracker', '@yaks/admin']

// What each of @yaks/admin's tools takes to read. Its other arguments set the
// value or pick a saved account, which a turn is not offered.
let READS: Record<string, string[]> = {
  admin_budget: ['space', 'tier'],
  admin_fee: ['space'],
}

// Composed for the store itself. The effect tools settle any run of the
// store's as the system, whoever it was for; the vector check reads the
// store's own index; and a turn's kept results are read through the host's
// tools of the same names, which are lent what they reach.
let STORE = ['@yaks/effects', '@yaks/embedding', '@yaks/context']

// Whose tools the host answers with its own: `mail_send` and `text_send` go
// from the space, for the person a turn works for, and a letter an app holds
// is read and answered through the apps' tools.
let HOST = ['@yaks/mail', '@yaks/phone']

// Whose tools work a checkout on the host's own disk.
let CHECKOUT = ['@yaks/git']

let apart = new Set([
  ...CONNECTOR,
  ...ADMIN,
  ...STORE,
  ...HOST,
  ...CHECKOUT,
])

// Tools of a package a turn otherwise holds that need the host's own disk or
// its saved accounts: `board_read` asks other graphs as the box's person, and
// `task_move` writes to another graph through a remote only the box lends.
let DISK = new Set(['persona_sync', 'board_read', 'task_move'])

// A turn is no command line: a tool that keeps its process is not offered.
let served = offered('mcp')

// Of @yaks/session's tools a turn holds the general ones, and `session_send`
// lent whom it may reach (`sending`).
let SESSIONS = '@yaks/session'

/** What a call to a space's Operator can do: a Worker answers at once, and
 * yaks.app's people are never shown dollars. */
export let SERVING: Serving = { holds: false, dollars: false }

let sessions = new Set(general(SERVING))

/** Whose words a task's `request` is (@yaks/task/tools): the person's, and
 * private to them where they are saved, as any memory of theirs is. */
export let requestOf = (person: string): Requesting => ({
  person,
  mark: { operator_memory: { person } },
})

/**
 * The Operator's own tools for `reader`, made over `seenBy`, with what each
 * package is lent over that (`with`, by package: who answers a trial's
 * calls). The Operator asks decisions and never answers one itself (the
 * person answers in their Updates), and a memory it saves is for the person
 * it is talking with unless they share it (`memoryAudience`).
 */
export let own = (
  store: Composed,
  reader: Reader,
  lent: Pick<View, 'with'> = {},
): Own => {
  let graph = seenBy(store, reader)
  let made = store.over({
    graph,
    search: textSearch(graph),
    with: { '@yaks/task': requestOf(reader.person), ...lent.with },
  })
  let from = (tool: string) => made.describe(tool)?.provider
  return {
    graph,
    tools: made.list().filter((t) =>
      served(t) &&
      t.name != 'decision_answer' && !DISK.has(t.name) &&
      !apart.has(from(t.name) ?? '') &&
      (from(t.name) != SESSIONS || sessions.has(t.name))
    ).map((t) =>
      t.name == 'memory_save' ? memoryAudience(t, reader.person) : t
    ),
    from,
  }
}

/**
 * What the platform admin's turn reads of the platform beside its own store:
 * the tools of the packages composed for it, lent the tracker and the whole
 * directory they read, since an Operator's own is narrowed to its space. The
 * caller has checked that `reader` is the platform's admin; `own` offers none
 * of these to anybody.
 */
export let administering = (
  store: Composed,
  reader: Reader,
  lent: Required<Pick<ToolOptions, 'tracker'>> & {
    directory: BudgetDirectory
  },
): Tool[] => {
  let graph = seenBy(store, reader)
  let made = store.over({
    graph,
    with: {
      '@yaks/tracker': { tracker: lent.tracker },
      '@yaks/admin': { directory: lent.directory },
    },
  })
  return made.list()
    .filter((t) => ADMIN.includes(made.describe(t.name)?.provider ?? ''))
    .map((t) => {
      // An argument it does not know is passed over, never refused.
      let { additionalProperties: _, ...parameters } = unreferenced(
        inputSchemaOf(t),
      )
      let reads = READS[t.name]
      return {
        name: t.name,
        title: t.title,
        step: t.step,
        description: t.description,
        parameters: reads
          ? {
            ...parameters,
            properties: Object.fromEntries(
              Object.entries(parameters.properties as Comp)
                .filter(([name]) => reads.includes(name)),
            ),
          }
          : parameters,
        readOnly: true,
        run: async (args, context) => {
          let call = context?.call
          return worded(
            await t.run({
              entity: { eid: '$call' },
              ...call,
              call: { ...call?.call as Comp | undefined, args },
            }, graph),
            Infinity,
          )
        },
      }
    })
}

// What a session of the Operator's leaves to the host: how it runs, and
// whether anyone waits on it.
let HOSTED = ['wait', 'model', 'provider']

/**
 * The store's `session_send` for a turn of `reader`: made over the store
 * as they read it, so a task or memory it names is one they may see, and lent
 * whom its words may `reach`. `by` is the space the Operator writes as,
 * `also` describes whom else it reaches, and `offers` declares the arguments
 * `reach` reads beside the tool's own.
 */
export let sending = (
  store: Composed,
  reader: Reader,
  lent: { reach: Reach; by: string; also: string; offers?: Comp },
): Tool => {
  let graph = seenBy(store, reader)
  let tool = store.over({ graph, with: { [SESSIONS]: { reach: lent.reach } } })
    .get('session_send')!
  let schema = unreferenced(inputSchemaOf(tool))
  return {
    name: tool.name,
    title: tool.title,
    step: tool.step,
    description: `${tool.description} ${lent.also}`,
    parameters: {
      ...schema,
      properties: {
        ...Object.fromEntries(
          Object.entries(schema.properties as Comp)
            .filter(([name]) => !HOSTED.includes(name)),
        ),
        ...lent.offers,
      },
    },
    run: async (args, context) => {
      let call = context?.call
      return worded(
        await tool.run({
          entity: { eid: '$call' },
          ...call,
          call: {
            ...call?.call as Comp | undefined,
            args: await resolveReferences(tool, args, graph),
            actor: {
              by: lent.by,
              ...context ? { via: context.session } : {},
            },
          },
        }, graph),
        Infinity,
      )
    },
  }
}
