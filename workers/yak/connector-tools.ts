// The connector's declared tools (config.ts `connector`), each bound to the
// person calling: its words and schema are its package's declaration, its code
// is that package's `./tools`, and what it reaches is lent here as the caller.
import { mint } from '@yaks/graph'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { facetsOf, given, used } from '@yaks/host/config'
import type { Reach as Connecting } from '@yaks/connections/reach'
import type { Reach as Serving } from '@yaks/mcp-client/space-tools'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import { KEPT_DAYS } from '@yaks/cloudflare/analytics-engine'
import { system } from '@yaks/fp'
import { aimed } from '@yaks/platform/aim'
import type { Reach as Crediting } from '@yaks/platform/credential-tools'
import {
  signUpload,
  UPLOAD_LIFETIME,
  UPLOAD_PATH,
} from '@yaks/platform/connector-upload'
import { url as hostUrl } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { vaulted } from '@yaks/platform/vault'
import { refuse } from '@yaks/tools/arguments'
import type { Image } from '@yaks/tools/value'
import {
  type ToolDefinition,
  toolsSaid,
  validateToolInput,
} from '@yaks/vocab/tools'
import { attachmentStream } from './attachments.ts'
import { blobPrefix } from './blob-key.ts'
import { connector } from './config.ts'
import { serversReach } from './connected-mcp.ts'
import {
  ctxOf,
  ownConnection,
  ownersOf,
  spaceConnections,
} from './connections.ts'
import { addingAt } from '@yaks/platform/connection-reads'
import { mailbox, url as appUrl } from './directory.ts'
import { domainReach } from './domain-reach.ts'
import { integrationsReach } from './connection-tools.ts'
import { declarationOf } from './declaration.ts'
import { load } from './gateway-load.ts'
import { r2RawObjects } from './lib/objects.ts'
import { vocabFacets } from './load.ts'
import { peopleReach } from './people-reach.ts'
import { workerKey } from './platform-keys.ts'
import { NOAUTH, SIGNIN } from './preauth.ts'
import { titling } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { meta } from './speaks.ts'
import {
  admin,
  type Ctx,
  inApp,
  inAppRows,
  inSpace,
  type Out,
  retainedApp,
  runOf,
  type Shape,
  type Tool,
} from './tool.ts'
import { asCaller } from '@yaks/platform/caller'
import { acceptsOf, belowFloor, uploaded } from './uploads.ts'
import { statsFor, statsOf, trail } from './views.ts'
import { appVocab } from './vocab.ts'

// An app the caller was admitted to, as a tool reaches it.
let appAt = (
  ctx: Ctx,
  { space, app, who, store }: Awaited<ReturnType<typeof inApp>>,
): AppAt & Awaited<ReturnType<Connecting['app']>> => {
  let door = metaOf(store, vouched(who))
  // Rows wear the caller's name, which only a write has to read.
  let graph: typeof door = {
    ...door,
    apply: async (bundles, headers, opts) =>
      await door.apply(
        bundles,
        { ...await titling(ctx.dir, who.person), ...headers },
        opts,
      ),
  }
  return {
    space,
    app,
    who,
    graph,
    acting: ctxOf(ctx.env, who),
    offersService: async () =>
      Object.values((await declarationOf(ctx.env, space, app)).tools)
        .some((t) => t.service && t.discoverable !== false),
    connectService: async (service, operations) =>
      await (await import('./service-call.ts')).connectService(
        ctx.env,
        ctx.dir,
        { space, app },
        who,
        service,
        operations,
      ),
    uploads: async () => {
      let denied = await belowFloor(ctx.env, space, app, who)
      if (denied) throw refuse('access', denied.message)
      let accepts = await acceptsOf(ctx.env, space, app)
      return (bytes, o) =>
        uploaded(ctx.env, space, app, graph, bytes, { ...o, accepts })
    },
    store,
    vocab: async () =>
      appVocab((await declarationOf(ctx.env, space, app)).vocab),
    kept: () => ({
      objects: r2RawObjects(ctx.env.BLOBS),
      prefix: blobPrefix(space, app),
    }),
    outside: async () => ({
      mail: mailbox(space, app, ctx.env),
      connections: await spaceConnections(ctx.env, space, app),
    }),
  }
}

type Reaches =
  & Reach
  & Connecting
  & Serving
  & Crediting
  & ReturnType<typeof peopleReach>
  & ReturnType<typeof domainReach>

// A link the caller may send one file to, dying with their own credential.
let linking =
  (ctx: Ctx, secret: string): Reach['uploadLink'] => async (ticket) => {
    let until = Math.min(
      (ctx.env.CLOCK ?? system).now() + UPLOAD_LIFETIME,
      (ctx.who?.until ?? Infinity) * 1000,
    )
    let token = await signUpload(secret, {
      ...ticket,
      person: ctx.person,
      until,
    })
    return { url: hostUrl(ctx.env, UPLOAD_PATH), token, until }
  }

/** What a call's tools reach, as its caller. */
export let reachOf = (ctx: Ctx): Reaches => ({
  ...peopleReach(ctx),
  ...domainReach(ctx),
  admin: () => admin(ctx),
  app: async (args: Comp, write?: boolean, over?: boolean) =>
    appAt(ctx, await inApp(ctx, args, write, over)),
  retained: async (args: Comp, over?: boolean) =>
    appAt(ctx, await retainedApp(ctx, args, over)),
  rows: async (args, write) =>
    appAt(ctx, await inAppRows(ctx, args, write, false)),
  chatFiles: ctx.env.CHAT_FILE_FETCH,
  uploadLink: ctx.env.SESSION_SECRET
    ? linking(ctx, ctx.env.SESSION_SECRET)
    : undefined,
  appIn: (space, slug) => ctx.dir.app(space, slug),
  space: async (args, write) => {
    let at = await inSpace(ctx, args, write)
    return { ...at, acting: ctxOf(ctx.env, at.who) }
  },
  directory: {
    query: (line, opts) => meta(ctx.env).query(line, opts),
    apply: (bundles, headers, opts) =>
      meta(ctx.env).apply(bundles, { ...headers, ...KERNEL }, opts),
  },
  connections: {
    ctx: ctxOf(ctx.env),
    keeps: vaulted(ctx.env),
    owners: ownersOf(ctx.env),
    own: (space, integration) =>
      ownConnection(ctx.env, ctx, space, integration),
    adding: (space, integration) => addingAt(ctx.env, space.slug, integration),
  },
  servers: serversReach(ctx),
  integrations: integrationsReach(ctx),
  platform: async () => {
    let { who, env } = ctx
    if (
      !who || who.via == 'grant' || who.space || who.spaceEid ||
      !await admin(ctx)
    ) {
      throw refuse('access', 'Platform admin sign-in required')
    }
    if (!vaulted(env)) {
      throw refuse('vault', 'The platform vault is unavailable')
    }
    return {
      acting: ctxOf(env, asCaller(ctx, 'owner')),
      worker: (name) => workerKey(env, name),
    }
  },
  directoryAs: (who) => ({
    query: (line, opts) => meta(ctx.env).query(line, opts),
    apply: (bundles, headers, opts) =>
      meta(ctx.env).apply(bundles, { ...headers, ...vouched(who) }, opts),
  }),
  apps: (space) => ctx.dir.apps(space),
  address: (space, app) => appUrl(space, app, ctx.env),
  uptake: (of, maker) => ctx.dir.uptake(of, maker),
  visits: {
    of: async (app, days, bots) =>
      await statsOf(ctx.env, app, days, Date.now(), bots),
    each: async (apps, days, bots) =>
      await statsFor(ctx.env, apps, days, Date.now(), bots),
    trail: (app, visitor) => trail(ctx.env, app, visitor),
    kept: KEPT_DAYS,
  },
  attachment: (space, id, who) => attachmentStream(ctx.env, space, id, who),
})

// A tool's answer as the connector's own: its words, its value, and the space
// the call was admitted to, whose news rides beside it.
let outOf = (ctx: Ctx, answer: Bundle[]): Out => {
  let [said] = answer
  let output = said?.output as { value?: Comp; images?: Image[] } | undefined
  return {
    text: String((said?.content as Comp | undefined)?.body ?? ''),
    ...output?.value ? { value: output.value } : {},
    ...output?.images ? { images: output.images } : {},
    ...said?.heard ? { heard: true } : {},
    ...ctx.entered ? { space: ctx.entered.space } : {},
  }
}

let bound = (
  plugin: string,
  options: Record<string, unknown>,
  { inputSchema, security, outlasts, ...definition }: ToolDefinition,
): Tool => {
  let name = definition.name!
  // The published schema says nothing of arguments it does not know.
  let { additionalProperties: _, ...input } = inputSchema as
    & Record<string, unknown>
    & Shape
  return {
    ...definition,
    name,
    title: definition.title ?? name,
    input,
    ...security
      ? {
        security: security.flatMap((s) => s == 'noauth' ? NOAUTH : SIGNIN),
      }
      : {},
    ...outlasts
      ? {
        outlasts: (args, ctx) => ({
          key: runOf(args, ctx, outlasts.by?.map((k) => args[k])),
          progress: outlasts.progress,
        }),
        ...outlasts.resumable ? { resumablePreparation: true as const } : {},
      }
      : {},
    run: async (ctx, args) => {
      let checked = validateToolInput(
        { inputSchema: input },
        args,
        (message) => refuse('arguments', message),
      )
      let facet = await load(plugin, 'tools')
      // The tool takes its graphs from the reach: the connector is a door over
      // many stores and has no host or graph of its own.
      let run = facet?.runs?.({} as Host, {
        ...options,
        reach: reachOf(ctx),
      })[name]
      if (!run) throw new Error(`${plugin} declares ${name} and runs nothing`)
      return outOf(
        ctx,
        await run({
          entity: { eid: ctx.call ?? mint() },
          call: { args: checked },
          $actor: { by: ctx.person },
        }, undefined as unknown as Graph),
      )
    },
  }
}

/** Every declared tool the connector offers beside its stores' own. */
export let connectorTools: Tool[] = (connector.plugins ?? []).flatMap((p) => {
  let plugin = used(p), facets = facetsOf(p)
  if (facets && !facets.includes('tools')) return []
  return toolsSaid((vocabFacets[plugin]?.docs ?? []).map(aimed))
    .map((definition) => bound(plugin, given(p), definition))
})
