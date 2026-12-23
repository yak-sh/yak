import type { Supporting } from '@yaks/platform/support-tools'
import { NARROW } from '../../plugins/yaks-app/guide.ts'
import { NOAUTH, publics, servedGuideText, SIGNIN, what } from './preauth.ts'
import { faultFeedback } from './feedback.ts'
import type { Browsed } from '@yaks/platform/managed-browser-tools'
import { browserHost } from './managed-browser-tools.ts'
import type { Mailboxing } from '@yaks/platform/gmail-mailbox-tool'
import type { Operated } from '@yaks/platform/operator-tools'
import { operatorsHost } from './operator-tools.ts'
import type { Numbered } from '@yaks/platform/number-tools'
import { numberHost } from './number-host.ts'
import { proposalHost } from './app-proposals.ts'
import type { Befriending } from '@yaks/platform/friend-tools'
import { friendHost } from './friends.ts'
import { invitation } from './referral.ts'
import { RAN } from '@yaks/platform/operator-timing'
import { bench } from './sandbox.ts'
import { onHold } from './model-spend.ts'
import { within as observing } from '@yaks/workerd/defects'
import { fileOperation, writesFiles } from '@yaks/platform/file-operation'
import { released, versionSource } from '@yaks/platform/app-release'
import { held, importReleases } from '@yaks/platform/git-objects'
import { step } from './funnel.ts'
import { previewing } from './newcomer.ts'
import { start } from './used.ts'
import { ledgerOf } from './visit.ts'
import { installWarning } from './installed-icons.ts'
import { vocabAt } from './reach.ts'
import { platformFee } from './sell.ts'
import { archive, countedIn, serve } from './unseen.ts'
import { unwritten } from '@yaks/platform/manifest-words'
import { slots as guideSlots } from '../../plugins/yaks-app/vocab.ts'
// The connector's declared tools (config.ts `connector`), each bound to the
// person calling: its words and schema are its package's declaration, its code
// is that package's `./tools`, and what it reaches is lent here as the caller.
import type { Screening } from '@yaks/platform/screen-tools'
import type { Loading } from '@yaks/platform/store-load-tool'
import { storeLoadReach } from './store-load-reach.ts'
import {
  type Bundle,
  type Comp,
  type Graph,
  mint,
  type NamedTool,
} from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Host } from '@yaks/host'
import { facetsOf, given, used } from '@yaks/host/config'
import { line } from '@yaks/query'
import type { Reach as Connecting } from '@yaks/connections/reach'
import type { Reach as Serving } from '@yaks/mcp-client/space-tools'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import type { ReachingCommands } from '@yaks/platform/command-tools'
import { KEPT_DAYS } from '@yaks/cloudflare/analytics-engine'
import { system } from '@yaks/fp'
import { aimed } from '@yaks/platform/aim'
import type { Reach as Crediting } from '@yaks/platform/credential-tools'
import {
  signUpload,
  UPLOAD_LIFETIME,
  UPLOAD_PATH,
} from '@yaks/platform/connector-upload'
import { apex, url as hostUrl } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { vaulted } from '@yaks/platform/vault'
import { refuse, text } from '@yaks/tools/arguments'
import type { Image } from '@yaks/tools/value'
import {
  slotted,
  type ToolDefinition,
  toolsSaid,
  validateToolInput,
} from '@yaks/vocab/tools'
import { attachmentBytes, attachmentStream } from './attachments.ts'
import { operatorRecovery } from './build-door.ts'
import { withdrew } from './withdrawn.ts'
import { requested } from './confirm.ts'
import { sharedWords, trash, trashedApp, untrash } from './erase.ts'
import type { AppWork } from '@yaks/platform/app-tools'
import { blobPrefix } from './blob-key.ts'
import { connector } from './config.ts'
import { serversReach } from './connected-mcp.ts'
import {
  carried,
  connectionsOf,
  ctxOf,
  ownConnection,
  ownersOf,
  spaceConnections,
} from './connections.ts'
import { addingAt, pageOf } from '@yaks/platform/connection-reads'
import {
  appRoleRows,
  mailbox,
  stamp,
  stamping,
  url as appUrl,
} from './directory.ts'
import { codeReviewLetter, ownerLetter, pictureOf } from './gallery.ts'
import { submission } from '@yaks/platform/gallery-review'
import { payments, plans } from './payments.ts'
import { demonstrate } from './gallery-demo.ts'
import { letterRows } from './mail.ts'
import * as skills from './shared-skill.ts'
import { domainReach } from './domain-reach.ts'
import { integrationsReach } from './connection-tools.ts'
import { declarationOf } from './declaration.ts'
import { commandReach, type Reached } from './declared.ts'
import { load } from './gateway-load.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vocabFacets } from './load.ts'
import { peopleReach } from './people-reach.ts'
import { workerKey } from './platform-keys.ts'
import { titling } from './session.ts'
import { asCaller, vouched } from '@yaks/platform/caller'
import { meta } from './speaks.ts'
import { appEntry } from './standing.ts'
import {
  admin,
  type Ctx,
  inApp,
  inAppFiles,
  inAppRows,
  inBin,
  inPreviewApp,
  inSpace,
  noApp,
  type Out,
  ownSpace,
  reacquire,
  renew,
  retainedApp,
  runOf,
  seatIn,
  type Shape,
  type Tool,
} from './tool.ts'
import { acceptsOf, belowFloor, uploaded } from './uploads.ts'
import { statsFor, statsOf, trail } from './views.ts'
import { appVocab } from './vocab.ts'
import { served } from '@yaks/platform/written'
import type { LinkRewriter } from '@yaks/platform/page-links'
import { spaceToolReach } from './space-tool-reach.ts'
import type { SpaceReach } from '@yaks/platform/space-mutations-tools'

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
  & Loading
  & Befriending
  & Numbered
  & Operated
  & Supporting
  & Browsed
  & Mailboxing
  & Screening
  & { guide: (uri: string) => Promise<string>; guideSite: Ctx['env'] }
  & Reach
  & { spaces: SpaceReach }
  & ReachingCommands<Reached>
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

// Every connection of the space a call names. The list is asked by the walk to
// the space, its address or the caller's seats where the call names none,
// beside admitting the caller, so both travel as one trip.
let everyConnection =
  (ctx: Ctx): Reaches['connections']['all'] => async (args) => {
    let admitted = inSpace(ctx, args)
    let view = await connectionsOf(
      ctx.env,
      admitted.then((a) => a.space),
      ctx.person,
      {
        dir: ctx.dir,
        catalog: false,
        deferSettlement: true,
        by: args.space == null
          ? line`.members_space.member.person=${ctx.person}`
          : line`.space.slug=${text(args.space, 'space')}`,
      },
    )
    let { space } = await admitted
    return { space, list: view.list, borrowed: view.borrowed }
  }

/** What a call's tools reach, as its caller. */
export let reachOf = (
  ctx: Ctx,
  workedIn: SpaceReach['reported'] = () => {},
): Reaches => ({
  ...storeLoadReach(ctx),
  screens: {
    directory: ctx.dir,
    person: ctx.person,
    secret: ctx.env.SESSION_SECRET,
    address: hostUrl(ctx.env, '/tv/pair'),
    now: () => Date.now(),
  },
  guide: (uri) => servedGuideText(ctx.env, uri),
  guideSite: ctx.env,
  spaces: spaceToolReach(ctx, workedIn),
  commands: {
    ...commandReach(ctx),
    entry: (space, app, commands) => appEntry(ctx, space, app, commands),
    workedIn,
  },
  ...peopleReach(ctx),
  ...domainReach(ctx),
  numbers: numberHost(ctx),
  operators: operatorsHost(ctx, workedIn),
  support: {
    person: ctx.person,
    who: ctx.who,
    directory: ctx.dir,
    feedback: (args) => faultFeedback(ctx, args),
    what: () => [what(ctx.env), NARROW],
    stranger: () => publics(ctx.env).find(({ name }) => name == 'about')!.text,
    standing: ctx.standing,
    roster: ctx.roster,
  },
  browsers: browserHost(ctx),
  mailbox: {
    now: () => ctx.env.CLOCK?.now() ?? Date.now(),
    app: (space, name) => ctx.dir.findApp(space, name),
    home: (space) => ctx.dir.home(space),
  },
  friends: {
    ...friendHost(ctx.env),
    who: { ...asCaller(ctx, null), person: ctx.person },
    invitation: () =>
      invitation(ctx.env, friendHost(ctx.env).directory, ctx.person),
  },
  admin: () => admin(ctx),
  app: async (
    args: Comp,
    write?: boolean,
    over?: boolean,
    advice?: 'first-deploy',
  ) => appAt(ctx, await inApp(ctx, args, write, over, advice)),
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
  // Asked for here: package-tools.ts loads the Operator, which loads tools.ts
  // and so this file.
  call: async (name, args) =>
    await (await import('./package-tools.ts')).invokePackage(ctx, name, args),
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
    page: (space) => pageOf(ctx.env, space.slug),
    each: (space, app, integration) =>
      `https://${space.slug}.${apex(ctx.env)}/${app.slug}/api/connections/` +
      encodeURIComponent(integration),
    all: everyConnection(ctx),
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
let outOf = (answer: Bundle[], space: Out['space']): Out => {
  let [said] = answer
  let output = said?.output as { value?: Comp; images?: Image[] } | undefined
  return {
    text: String((said?.content as Comp | undefined)?.body ?? ''),
    ...output?.value ? { value: output.value } : {},
    ...output?.images ? { images: output.images } : {},
    ...said?.heard ? { heard: true } : {},
    ...space ? { space } : {},
  }
}

// tools.ts loads this file, and the release's host loads tools.ts.
// The Workers runtime's.
declare let HTMLRewriter: { new (): LinkRewriter }

let lent = async (ctx: Ctx) =>
  (await import('./release-host.ts')).releaseHost(ctx)

let appWork = (ctx: Ctx, reported: AppWork['reported']): AppWork => ({
  person: ctx.person,
  instrument: ctx.who?.instrument,
  site: ctx.env,
  // A getter, since reacquiring a target replaces the caller's directory.
  get directory() {
    return ctx.dir
  },
  definitions: async (space, app) =>
    (await declarationOf(ctx.env, space, app)).vocab.$defs,
  payments: () => payments(ctx.env),
  reacquire: ctx.reopen
    ? (space, app, over) => reacquire(ctx, space, app, true, over)
    : undefined,
  previews: {
    app: (args, write) => inPreviewApp(ctx, args, write),
    secret: ctx.env.SESSION_SECRET,
    browser: ctx.env.BROWSER ? ctx.env : undefined,
    prepared: async (...args) =>
      (await import('./preview.ts')).preparedDraft(ctx, ...args),
    held: (space, most, work) =>
      onHold(ctx.env, space, most, 'models', work, {
        source: 'browser',
        person: ctx.person,
      }),
    observing: (tags, run) => observing(ctx.env, tags, run),
  },
  filing: {
    app: (args, write, allowMissing) =>
      inAppFiles(ctx, args, write, allowMissing),
    draftCall: ctx.fileDraftCall,
    unbranched: async (space, app, draft) =>
      (await import('./preview.ts')).unbranched(ctx.env, space, app, draft),
  },
  get transfers() {
    return friendHost(ctx.env).directory
  },
  proposing: proposalHost(ctx),
  listings: {
    seats: (slug, seats) => seatIn(ctx, slug, seats),
    holding: (app, holding) => ownSpace(ctx, app, holding),
    missing: (space, slug, apps) => noApp(ctx, space, slug, apps),
    broken: (space, role) => countedIn(ctx.env, space, asCaller(ctx, role)),
    tracker: ctx.env.TRACKER,
    plans: () => plans(ctx.env),
    fee: () => platformFee(ctx.env),
  },
  operatorRecovery: (space) => operatorRecovery(ctx.env, space),
  recordRestore: async (entities) => {
    await stamp(ctx.env, { entities })
  },
  refreshServing: (app) => withdrew(ctx.env, app),
  attachmentBytes: (space, id, who) => attachmentBytes(ctx.env, space, id, who),
  diagnostics: {
    archive: ({ space, app, who }, selection) =>
      archive(ctx.env, space, app, who, selection),
    open: ({ space, app, who }, late) =>
      serve(
        ctx.env,
        space,
        who,
        app,
        true,
        undefined,
        undefined,
        undefined,
        late,
      ),
    words: async ({ space, app }) =>
      unwritten(await vocabAt(ctx.env, space, app)),
    icon: ({ space, app }) => installWarning(ctx.env, space, app),
  },
  gallery: {
    stamp: stamping(ctx.env),
    letter: async (space, app, owner, code) => {
      let letter = await ownerLetter(ctx.env, space, app, owner, code)
      return (at) => letterRows(letter, ctx.env, at)
    },
    codeLetter: (space, app, owner) => {
      let letter = codeReviewLetter({
        title: app.title,
        about: app.published!.about,
        url: appUrl(space, app, ctx.env),
        owner,
        app: `${space.slug}/${app.slug}`,
        name: app.published!.name,
        version: app.published!.version,
        submission: submission(app)!,
      })
      return (at) => letterRows(letter, ctx.env, at)
    },
    picture: (space, app) => pictureOf(ctx.env, space, app),
    demonstrate: async (space, app) =>
      await demonstrate(
        ctx,
        space,
        app,
        (await import('./tools.ts')).call,
      ),
    skills: {
      installed: (args, offer) => skills.installed(ctx, args, offer),
      updated: (args) => skills.updated(ctx, args),
      published: (args) => skills.published(ctx, args),
      unpublished: (args) => skills.unpublished(ctx, args),
      decided: (args, actor) => skills.decided(ctx, args, actor),
      codeReviewed: (args, actor) => skills.codeReviewed(ctx, args, actor),
      reading: (name) => skills.reading(ctx, name),
      closest: (name) => skills.closest(ctx, name),
      listing: (words) => skills.listing(ctx, words),
    },
  },
  deploying: {
    beforeEffect: ctx.beforeEffect,
    first: async () =>
      step(
        ctx.env,
        'first_deploy',
        undefined,
        await ctx.dir.stepper(ctx.person),
      ),
    rewriter: () => new HTMLRewriter(),
  },
  making: {
    call: ctx.call,
    sold: ctx.sold,
    clock: ctx.env.CLOCK,
    release: () => lent(ctx),
    drafting: async (dir) =>
      (await import('./draft-files.ts')).draftHost(ctx.env, dir),
    renew: () => renew(ctx),
    entered: ctx.activityApp,
    start: (store) => start(ctx.env, store),
    previewing: (space) => previewing(space),
    roles: (space, app) => appRoleRows(ctx.env, space, app),
    visits: ledgerOf(ctx.env),
    carried: (space, copy, source) => carried(ctx.env, space, copy, source),
    imported: (app) => importReleases(ctx.env, held(meta(ctx.env)), app),
    first: async () =>
      step(ctx.env, 'first_app', undefined, await ctx.dir.stepper(ctx.person)),
  },
  sandbox: {
    open: (space, body) => bench(ctx.env, space, ctx.person, ctx, body),
    ran: (work) => ctx.clock ? ctx.clock.time(RAN, work) : work(),
    doing: ctx.doing,
  },
  releases: {
    recovering: ctx.rollbackApp,
    activate: async ({ space, app, who, store }, target, expectedVersion) =>
      await released(await lent(ctx), space, app, who, store, {
        target,
        expectedVersion,
      }),
    source: async (version) => await versionSource(await lent(ctx), version),
    serving: (app) => served(r2RawObjects(ctx.env.BLOBS), app, ctx.env),
  },
  trash: {
    bin: (args, over) => inBin(ctx, args, over),
    discard: (space, app, who) => trash(ctx.env, ctx.dir, space, app, who),
    restore: (space, app, who, slug) =>
      untrash(ctx.env, ctx.dir, space, app, who, slug),
    sharedWords: (space, app) => sharedWords(ctx.env, ctx.dir, space, app),
    requestErasure: (space, app) =>
      requested(ctx.env, ctx.dir, space, ctx.person, trashedApp, app.eid, app),
  },
  reported,
})

type Declared = {
  plugin: string
  options: Record<string, unknown>
  definition: ToolDefinition
}

// A declared tool's code, run once as the caller.
let ran = async (
  { plugin, options, definition }: Declared,
  ctx: Ctx,
  args: Comp,
  reported: AppWork['reported'] = () => {},
  part: 'runs' | 'recovers' = 'runs',
): Promise<Bundle[]> => {
  let name = definition.name!
  let facet = await load(plugin, 'tools')
  // The tool takes its graphs from the reach: the connector is a door over
  // many stores and has no host or graph of its own.
  let run = facet?.[part]?.({} as Host, {
    ...options,
    ...plugin == 'yak/app-tools' ? { apps: appWork(ctx, reported) } : {},
    reach: reachOf(ctx, reported),
  })[name]
  if (!run) throw new Error(`${plugin} declares ${name} and ${part} nothing`)
  return await run({
    entity: { eid: ctx.call ?? mint() },
    call: { args },
    $actor: { by: ctx.person },
  }, undefined as unknown as Graph)
}

// The published schema says nothing of arguments it does not know.
let inputOf = ({ inputSchema }: ToolDefinition) => {
  let { additionalProperties: _, ...input } = inputSchema as
    & Record<string, unknown>
    & Shape
  return input
}

let bound = (declared: Declared): Tool => {
  let { inputSchema: _, security, outlasts, ...definition } =
    declared.definition
  let name = definition.name!
  let input = inputOf(declared.definition)
  // The answer, and the space it says it worked in, else the one entered.
  let reporting = async (
    ctx: Ctx,
    args: Comp,
    part: 'runs' | 'recovers',
  ): Promise<[Bundle[], Out['space']]> => {
    let report: { space: Out['space'] } | undefined
    let said = await ran(declared, ctx, args, (space) => {
      report = { space }
    }, part)
    return [said, report ? report.space : ctx.entered?.space]
  }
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
    ...name == 'app_files'
      ? { looksUp: (args: Comp) => !writesFiles(fileOperation(args)) }
      : {},
    run: async (ctx, args) => {
      let checked = declared.plugin == 'yak/app-tools'
        ? args
        : validateToolInput(
          { inputSchema: input },
          args,
          (message) => refuse('arguments', message),
        )
      return outOf(...await reporting(ctx, checked, 'runs'))
    },
    ...outlasts?.recovers
      ? {
        recover: async (ctx: Ctx, args: Comp) => {
          let [said, space] = await reporting(ctx, args, 'recovers')
          return said.length ? outOf(said, space) : undefined
        },
      }
      : {},
  }
}

let declarations: Declared[] = (connector.plugins ?? []).flatMap((p) => {
  let plugin = used(p), facets = facetsOf(p)
  if (facets && !facets.includes('tools')) return []
  return toolsSaid((vocabFacets[plugin]?.docs ?? []).map(aimed))
    .map((definition) => ({
      plugin,
      options: given(p),
      definition: plugin == 'yak/guide'
        ? slotted(definition, guideSlots)
        : definition,
    }))
})

/** Every declared tool the connector offers beside its stores' own, but those
 * {@link connectorRows} lists. */
export let connectorTools: Tool[] = declarations
  .filter((d) => !d.definition.applied).map(bound)

/** The declared tools that answer rows a store already holds (`applied`)
 * rather than words, bound to this caller. */
export let connectorRows = (ctx: Ctx): NamedTool[] =>
  declarations.filter((d) => d.definition.applied).map((d) => ({
    ...d.definition,
    name: d.definition.name!,
    inputSchema: inputOf(d.definition),
    run: (call) => ran(d, { ...ctx, call: call.entity.eid }, argsOf(call)),
  }))
