// The tools the stores' own packages declare, as a connector lists and calls
// them: named for one roster over many stores, aimed at a space or an app, and
// run in the store that keeps the rows. A host lends its stores' plugins, and
// for each call the caller's way in.
import type { Door } from '@yaks/durable-object/door'
import { INTEGRATION, known } from '@yaks/connections'
import { once } from '@yaks/fp'
import type { Bundle, Comp, NamedTool } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { loadTools } from '@yaks/graph/tools'
import type { Host, Load, VocabFacet } from '@yaks/host'
import type { Composition } from '@yaks/host/anatomy'
import { chosen, type Config, facetsOf, given, used } from '@yaks/host/config'
import { selected } from '@yaks/host/documents'
import { refuse, rejected, str } from '@yaks/tools/arguments'
import { type ToolDefinition, toolsIn } from '@yaks/vocab/tools'
import { APP, SPACE } from './aim.ts'
import { vouched, type Who } from './caller.ts'
import { discoverIcon, suppliedIcon } from './connection-icons.ts'
import { type Directory } from './directory-client.ts'
import { mailbox } from './platform-helpers.ts'
import type { App, Space } from './directory-types.ts'
import type { Host as Site } from './host.ts'
import { KERNEL } from './meta.ts'
import type { StoreKind } from './store-words.ts'

/** What a host lends the roster: each store's plugins, their words and code,
 * and the tools its Operator's store runs beside them. */
export type RosterHost = {
  stacks: Record<StoreKind, Config>
  facets: Record<string, VocabFacet>
  load: Load
  shared: () => ToolDefinition[]
}

/** What a host lends one call of these tools, as its caller. */
export type Invoking = {
  person: string
  site: Site
  directory: Pick<Directory, 'apps'>
  /** the invocation the store records as the call's source */
  call?: string
  app: (
    args: Comp,
    write: boolean,
  ) => Promise<{ space: Space; app: App; who: Who; store: Door }>
  space: (args: Comp, write: boolean) => Promise<{ space: Space; who: Who }>
  /** the refusal of an app the space does not have */
  missing: (space: Space, slug: string, apps: App[]) => Promise<Error>
  /** run a tool on the space's work in its Operator's store */
  work: (name: string, args: Comp, write: boolean) => Promise<Bundle[]>
  /** the directory's own store */
  store: () => Door
  connections: () => Parameters<typeof known>[0]
  icons: {
    bucket: Parameters<typeof discoverIcon>[0]
    graph: Parameters<typeof discoverIcon>[1]
  }
  /** headers naming the person to the store */
  title: (person: string | null) => Promise<Record<string, string>>
}

/** The stores' tools over one host's plugins. */
export type Roster = {
  /** a store's selected tools, their code loaded when first called */
  storedTools: (
    host: Host,
    kind: StoreKind,
    space?: string,
    observed?: Pick<Composition, 'attempted' | 'loaded' | 'runs'>,
  ) => NamedTool[]
  /** one declared tool, through the store's own call ledger and runner */
  invoke: (
    host: Invoking,
    name: string,
    args: Comp,
    source?: string,
  ) => Promise<Bundle[]>
  /** the declared tools, bound to a caller lent when one runs */
  tools: (host: () => Invoking) => NamedTool[]
}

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
/** A store tool's name as the connector lists it. */
export let packageName = (name: string): string =>
  published.has(name) ? `store_${name}` : name
let mention = new RegExp(`(?<!\\w)(${[...published].join('|')})(?!\\w)`, 'g')
/** A package's prose with its tools named as the connector lists them. */
export let listedIn = (prose: string): string =>
  prose.replace(mention, packageName)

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

/** Invoke a selected store's declaration as the caller its door authorized. */
export let callStored = async (
  store: Door,
  name: string,
  args: Comp,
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

/** The roster over a host's stores. */
export let rosterOf = (
  { stacks, facets, load, shared }: RosterHost,
): Roster => {
  let contributions = (kind: StoreKind) =>
    (stacks[kind].plugins ?? []).flatMap((p) => {
      let named = facetsOf(p)
      if (named && !named.includes('tools')) return []
      let plugin = used(p)
      let docs = selected(facets[plugin]?.docs ?? [], chosen(p), plugin)
      return [{ plugin, docs, options: given(p) }]
    })

  /** Bind the same selected declarations the connector lists, lazily loading code. */
  let storedTools = (
    host: Host,
    kind: StoreKind,
    space?: string,
    observed?: Pick<Composition, 'attempted' | 'loaded' | 'runs'>,
  ): NamedTool[] =>
    contributions(kind).flatMap(({ plugin, docs, options }) => {
      let lent = { ...options, ...(space ? { space } : {}) }
      return loadTools(
        docs,
        async () => {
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
        },
        async () => (await load(plugin, 'tools'))?.recovers?.(host, lent) ?? {},
      )
    })

  // Read from the declarations the first time the connector asks, not when the
  // module loads: most requests an isolate starts for never list a tool. Beside
  // the stores' own are the space's tasks and goals, which its Operator keeps
  // (operator-work.ts).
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
            space: str(SPACE),
            // A directory connection's app is already a package argument. It accepts
            // its slug or id; every app-store tool adds this routing argument.
            ...(kind == 'app' ? { app: str(APP) } : {}),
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

  let invoke = async (
    host: Invoking,
    name: string,
    args: Comp,
    source?: string,
  ): Promise<Bundle[]> => {
    let declaration = declarations().find((d) => d.name == name)
    if (!declaration) throw refuse('missing', `no store tool ${name}`)
    let { kind, definition } = declaration
    let write = definition.readOnly !== true
    if (kind == 'operator') return await host.work(name, args, write)
    let appTarget = kind == 'app' ? await host.app(args, write) : undefined
    let target = appTarget ?? await host.space(args, write)
    let { space: _, app: appArg, ...input } = args
    let { space, who } = target
    let store = appTarget?.store ?? host.store()
    if (kind == 'directory') {
      if (
        input.owner != null && input.owner != space.eid &&
        input.owner != host.person && input.owner != space.slug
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
        let apps = await host.directory.apps(space)
        let app = apps.find((a) => a.eid == appArg || a.slug == appArg)
        if (!app || app.trashed) {
          throw await host.missing(space, String(appArg), apps)
        }
        input.app = app.eid
      }
    } else if (name == 'mail_send' && input.from == null && appTarget) {
      input.from = mailbox(space, appTarget.app, host.site)
    }
    let integration = kind == 'directory' && name == 'connection_need'
      ? String(input.integration ?? '')
      : ''
    let read = integration ? host.connections() : undefined
    let earlier = read && (input.site != null || input.image != null)
      ? await known(read, integration)
      : undefined
    if (earlier?.built) delete input.image
    if (integration && input.image != null) {
      if (who.role != 'owner') {
        throw refuse('access', 'Only the owner can set an integration icon.')
      }
      input.image = await suppliedIcon(
        host.icons.bucket,
        host.icons.graph,
        integration,
        String(input.owner),
        String(input.image),
      )
    }
    let made = await callStored(store, name, input, who, {
      space: kind == 'directory' ? space.eid : undefined,
      source: source ?? host.call,
      title: await host.title(who.person),
    })
    if (read && !earlier?.built && input.site != null && input.image == null) {
      let current = await known(read, integration)
      if (current?.site && current.site != earlier?.site) {
        let image = await discoverIcon(
          host.icons.bucket,
          host.icons.graph,
          current,
        )
        let row = made.find((b) => b[INTEGRATION])
        if (image && row) {
          row[INTEGRATION] = { ...(row[INTEGRATION] as Comp), image }
        }
      }
    }
    return made
  }

  return {
    storedTools,
    invoke,
    tools: (host) =>
      listed().map((definition, i) => ({
        ...definition,
        applied: true,
        run: (call) =>
          invoke(
            host(),
            declarations()[i].name,
            argsOf(call),
            call.entity.eid,
          ),
      })),
  }
}
