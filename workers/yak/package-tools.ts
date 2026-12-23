import { discoverIcon, suppliedIcon } from '@yaks/platform/connection-icons'
import { INTEGRATION, known } from '@yaks/connections'
import { ctxOf } from './connections.ts'
// Package declarations are the connector's fixed store-tool roster. The host
// lends the store and caller; the package owns the arguments and implementation.
import type { Bundle, Comp, NamedTool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { loadTools } from '@yaks/graph/tools'
import type { Host } from '@yaks/host'
import type { Composition } from '@yaks/host/anatomy'
import { chosen, facetsOf, given, used } from '@yaks/host/config'
import { selected } from '@yaks/host/documents'
import { once } from '@yaks/fp'
import { toolsIn } from '@yaks/vocab/tools'
import { worker } from './config.ts'
import { load } from './gateway-load.ts'
import { vocabFacets } from './load.ts'
import { meta, storeOf } from './speaks.ts'
import { type Door } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { mailbox } from './directory.ts'
import { shared } from './operator-tasks.ts'
import { operatorWork } from './operator-tools.ts'
import { KERNEL } from '@yaks/platform/meta'
import { titling, type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import {
  APP,
  type Args,
  type Ctx,
  inApp,
  inSpace,
  noApp,
  SPACE,
} from './tool.ts'
import { refuse, rejected } from '@yaks/tools/arguments'

type Kind = keyof typeof worker.stores
let contributions = (kind: Kind) =>
  (worker.stores[kind].plugins ?? []).flatMap((p) => {
    let facets = facetsOf(p)
    if (facets && !facets.includes('tools')) return []
    let plugin = used(p)
    let docs = selected(vocabFacets[plugin]?.docs ?? [], chosen(p), plugin)
    return [{ plugin, docs, options: given(p) }]
  })

/** Bind the same selected declarations the connector lists, lazily loading code. */
export let storedTools = (
  host: Host,
  kind: Kind,
  space?: string,
  observed?: Pick<Composition, 'attempted' | 'loaded' | 'runs'>,
): NamedTool[] =>
  contributions(kind).flatMap(({ plugin, docs, options }) => {
    let lent = { ...options, ...(space ? { space } : {}) }
    return loadTools(docs, async () => {
      observed?.attempted(plugin, 'tools')
      let facet = await load(plugin, 'tools')
      observed?.loaded(plugin, 'tools', facet !== null)
      let runs = facet?.runs?.(host, lent) ?? {}
      let definitions = toolsIn(docs)
      let joined = definitions.filter((d) =>
        typeof (runs[d.name!] ??
          runs[[d.noun, d.verb].filter(Boolean).join('_')]) == 'function'
      ).map((d) => d.name!)
      observed?.runs(
        plugin,
        joined,
        joined.length == definitions.length ? joined : [],
      )
      return runs
    }, async () => (await load(plugin, 'tools'))?.recovers?.(host, lent) ?? {})
  })

// Read from the declarations the first time the connector asks, not when the
// module loads: most requests an isolate starts for never list a tool. Beside
// the stores' own are the space's tasks and goals, which its Operator keeps
// (operator-tasks.ts).
let declarations = once(() =>
  [
    ...(['directory', 'app'] as const).flatMap((kind) =>
      contributions(kind).flatMap(({ docs }) =>
        toolsIn(docs).map((definition) => ({ kind, definition }))
      )
    ),
    ...shared().map((definition) => ({
      kind: 'operator' as const,
      definition,
    })),
  ].filter(({ definition: d }) => !d.surfaces || d.surfaces.includes('mcp'))
    .map((d) => ({ ...d, name: d.definition.name! }))
)
// These names keep their published argument and answer forms, and
// memory_forget sits beside its two siblings. The package's unambiguous name
// is prefixed at the transport boundary until that listing goes; the
// Operator holds its own memories under the bare names (operator.ts `mine`).
let published = new Set([
  'memory_save',
  'memory_recall',
  'memory_forget',
  'connection_need',
  'connection_list',
  'builder_build',
  'builder_choose',
  'builder_supply',
  'mail_send',
])
export let packageName = (name: string) =>
  published.has(name) ? `store_${name}` : name
// A package's prose names its tools by the package's names; what the connector
// hands over (a description, the memory passage) names them as it lists them.
let mention = new RegExp(`(?<!\\w)(${[...published].join('|')})(?!\\w)`, 'g')
export let listedIn = (prose: string) => prose.replace(mention, packageName)
// References belong to the selected store. The connector's graph is a union
// of apps, so resolving a reference there would pick another app's names or
// reject a directory entity before the call reaches its own runner.
let routed = (schema: Record<string, unknown>): Record<string, unknown> => {
  let { ref: _, ...out } = schema
  if (typeof out.description == 'string') {
    out.description = listedIn(out.description)
  }
  if (out.properties) {
    out.properties = Object.fromEntries(
      Object.entries(out.properties as Record<string, Record<string, unknown>>)
        .map(([name, prop]) => [name, routed(prop)]),
    )
  }
  if (out.items && !Array.isArray(out.items)) {
    out.items = routed(out.items as Record<string, unknown>)
  }
  return out
}
let ownerChoices =
  'Pass the selected space’s slug or entity ID, or your own person entity ID.'
let listOwner =
  `Omit owner to list connections in the selected space. ${ownerChoices}`

let listed = once(() =>
  declarations().map(({ kind, definition, name }) => {
    let schema = routed(definition.inputSchema ?? {})
    let properties = schema.properties as Record<string, object> | undefined
    let required = schema.required as string[] | undefined ?? []
    let needsConnection = kind == 'directory' && name == 'connection_need'
    let listsConnections = kind == 'directory' && name == 'connection_list'
    let ownerOptional = needsConnection || listsConnections
    let description = listedIn(definition.description)
    return {
      ...definition,
      name: packageName(name),
      description: listsConnections
        ? `${listOwner} ${description}`
        : description,
      inputSchema: {
        ...schema,
        properties: {
          ...properties,
          space: SPACE,
          // A directory connection's app is already a package argument. It accepts
          // its slug or id; every app-store tool adds this routing argument.
          ...(kind == 'app' ? { app: APP } : {}),
          ...(needsConnection
            ? {
              app: {
                type: 'string',
                description:
                  'The slug or entity ID of the app that will use the connection. Omit to request it for the owner alone.',
              },
            }
            : {}),
          ...(ownerOptional
            ? {
              owner: {
                ...properties?.owner,
                description: listsConnections
                  ? listOwner
                  : `Omit owner to request a connection for the selected space. ${ownerChoices}`,
              },
            }
            : {}),
        },
        required: ownerOptional
          ? required.filter((arg) => arg != 'owner')
          : [...required, ...(kind == 'app' ? ['app'] : [])],
      },
    }
  })
)

/** One declared tool, through the store's own call ledger and runner. */
export let invokePackage = async (
  ctx: Ctx,
  name: string,
  args: Args,
  source?: string,
): Promise<Bundle[]> => {
  let declaration = declarations().find((d) => d.name == name)
  if (!declaration) throw refuse('missing', `no store tool ${name}`)
  let { kind, definition } = declaration
  let write = definition.readOnly !== true
  if (kind == 'operator') return await operatorWork(ctx, name, args, write)
  let appTarget = kind == 'app' ? await inApp(ctx, args, write) : undefined
  let target = appTarget ?? await inSpace(ctx, args, write)
  let { space: _, app: appArg, ...input } = args
  let { space, who } = target
  let store = appTarget?.store ?? storeOf(ctx.env.STORE, PLATFORM_STORE)
  if (kind == 'directory') {
    if (
      input.owner != null && input.owner != space.eid &&
      input.owner != ctx.person && input.owner != space.slug
    ) {
      throw refuse(
        'access',
        name == 'connection_list'
          ? listOwner
          : 'owner must be the selected space or the caller',
      )
    }
    if ('owner' in (definition.inputSchema?.properties as object ?? {})) {
      if (input.owner == null || input.owner == space.slug) {
        input.owner = space.eid
      }
    }
    if (
      appArg != null &&
      'app' in (definition.inputSchema?.properties as object ?? {})
    ) {
      let apps = await ctx.dir.apps(space)
      let app = apps.find((a) => a.eid == appArg || a.slug == appArg)
      if (!app || app.trashed) throw await noApp(ctx, space, appArg, apps)
      input.app = app.eid
    }
  } else if (name == 'mail_send' && input.from == null && appTarget) {
    input.from = mailbox(space, appTarget.app, ctx.env)
  }
  let integration = kind == 'directory' && name == 'connection_need'
    ? String(input.integration ?? '')
    : ''
  let read = integration ? ctxOf(ctx.env).graph.read : undefined
  let earlier = read && (input.site != null || input.image != null)
    ? await known(read, integration)
    : undefined
  if (earlier?.built) delete input.image
  if (integration && input.image != null) {
    if (who.role != 'owner') {
      throw refuse('access', 'Only the owner can set an integration icon.')
    }
    input.image = await suppliedIcon(
      ctx.env.BLOBS,
      meta(ctx.env),
      integration,
      String(input.owner),
      String(input.image),
    )
  }
  let made = await callStored(store, name, input, who, {
    space: kind == 'directory' ? space.eid : undefined,
    source: source ?? ctx.call,
    title: await titling(ctx.dir, who.person),
  })
  if (read && !earlier?.built && input.site != null && input.image == null) {
    let current = await known(read, integration)
    if (current?.site && current.site != earlier?.site) {
      let image = await discoverIcon(ctx.env.BLOBS, meta(ctx.env), current)
      let row = made.find((b) => b[INTEGRATION])
      if (image && row) {
        row[INTEGRATION] = { ...(row[INTEGRATION] as Comp), image }
      }
    }
  }
  return made
}

/** Invoke a selected store's declaration as the caller its door authorized. */
export let callStored = async (
  store: Door,
  name: string,
  args: Args,
  who: Who,
  options: { space?: string; source?: string; title?: Record<string, string> } =
    {},
): Promise<Bundle[]> => {
  let id = crypto.randomUUID()
  return await store.consume('/call', async (res) => {
    let answer = await res.json() as Bundle[] | { message?: string }
    if (!res.ok) {
      throw rejected(
        res.status,
        !Array.isArray(answer) ? answer.message ?? '' : '',
      )
    }
    return answer as Bundle[]
  }, {
    method: 'POST',
    body: JSON.stringify({
      name,
      args,
      space: options.space,
      id,
      source: options.source ?? id,
      withholds: who.withholds,
    }),
  }, { ...KERNEL, ...vouched(who), ...options.title })
}

/** The declared package tools, bound to this connector caller. */
export let packageTools = (ctx: Ctx): NamedTool[] =>
  listed().map((definition, i) => ({
    ...definition,
    applied: true,
    run: (call) =>
      invokePackage(ctx, declarations()[i].name, argsOf(call), call.entity.eid),
  }))
