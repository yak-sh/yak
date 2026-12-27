import type { Proposing } from '@yaks/release/app-proposal-tool'
import { lentStore } from './machine.ts'
import { connectorOf } from '@yaks/connector/connector-roster'
import { permit, previewing } from '@yaks/directory/newcomer'
import type { Supporting } from '@yaks/connector/support-tools'
import { NARROW, PAGES, uriOf, whole } from '../../plugins/yaks-app/guide.ts'
import { publics, servedGuideText, what } from './preauth.ts'
import { faultFeedback } from './feedback.ts'
import type { Browsed } from '@yaks/browser/tools'
import type { Places } from '@yaks/maps/tools'
import type { Space } from '@yaks/platform/directory-types'
import { browserHost } from './managed-browser-tools.ts'
import type { Mailboxing } from '@yaks/connections/gmail-mailbox-tool'
import type { Operated } from '@yaks/operator/operator-tools'
import { operatorsHost } from './operator-tools.ts'
import type { Numbered } from '@yaks/phone/number-tools'
import { numberHost, type NumberRows } from './number-host.ts'
import type { Befriending } from '@yaks/friends/tools'
import { friendHost } from './friends.ts'
import { invitation } from './referral.ts'
import { RAN } from '@yaks/operator/operator-timing'
import { bench } from './sandbox.ts'
import { onHold } from './model-spend.ts'
import { signer } from '@yaks/secrets/signed'
import { entered } from '@yaks/host/documents'
import { observer, within as observing } from '@yaks/workerd/defects'
import { released, versionSource } from '@yaks/release/app-release'
import { gitLoan, held } from '@yaks/directory/directory-git'
import { importReleases } from '@yaks/git/app-source'
import { step } from '@yaks/visits/funnel-step'
import { start } from '@yaks/store/starting'
import { ledgerOf } from './visit.ts'
import { installWarning } from '@yaks/serving/installed-icons'
import { vocabAt } from './reach.ts'
import { platformFee } from './sell.ts'
import { archive, countedIn, serve } from './unseen.ts'
import { unwritten } from '@yaks/store/manifest-words'
import { guideSlots } from '@yaks/connector/vocab'
import type { Guiding } from '@yaks/connector/guide-tools'
// The connector's declared tools (config.ts `connector`), each bound to the
// person calling: its words and schema are its package's declaration, its code
// is that package's `./tools`, and what it reaches is lent here as the caller.
import type { Screening } from '@yaks/operator/screen-tools'
import type { Loading } from '@yaks/store/store-load-tool'
import { storeLoadReach } from './store-load-reach.ts'
import { type Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Reach as Connecting } from '@yaks/connections/reach'
import type { Reach as Serving } from '@yaks/mcp-client/tools'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import type { ReachingCommands } from '@yaks/connector/command-tools'
import { KEPT_DAYS } from '@yaks/cloudflare/analytics-engine'
import { system } from '@yaks/fp'
import type { Reach as Crediting } from '@yaks/connections/credential-tools'
import {
  signUpload,
  UPLOAD_LIFETIME,
  UPLOAD_PATH,
} from '@yaks/blob/connector-upload'
import { apex, url as hostUrl } from '@yaks/platform/host'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { vaulted } from '@yaks/connections/vault'
import { refuse, text } from '@yaks/tools/arguments'
import { attachmentBytes, attachmentStream } from './build-door.ts'
import { operatorRecovery } from './build-door.ts'
import { withdrew } from './withdrawn.ts'
import { requested } from './confirm.ts'
import { sharedWords, trash, trashedApp, untrash } from './erase.ts'
import type { AppWork } from '@yaks/release/tools'
import { showcase } from '@yaks/gallery/showcase'
import type { Publishing } from '@yaks/gallery/tools'
import { blobPrefix } from '@yaks/blob/blob-prefix'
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
import { addingAt, pageOf } from '@yaks/connections/connection-reads'
import {
  appRoleFor,
  appRoleReviewer,
  appRoleRows,
  mailbox,
  stamp,
  stamping,
  url as appUrl,
} from './directory.ts'
import { codeReviewLetter, ownerLetter } from '@yaks/gallery/review-letters'
import { pictureOf } from '@yaks/gallery/app-picture'
import { submission } from '@yaks/gallery/gallery-review'
import { payments, plans } from './payments.ts'
import { demonstrate } from '@yaks/gallery/gallery-demo'
import { letterRows, mail } from './mail-host.ts'
import { sharedSkills } from '@yaks/gallery/shared-skill'
import { storeSkillCopy, storeSkills } from './build-door.ts'
import { domainReach } from './domain-reach.ts'
import { integrationsReach } from './connection-tools.ts'
import { declarationOf } from './declaration.ts'
import { commandReach, type Reached } from './declared.ts'
import { load } from './gateway-load.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vocabFacets } from './vocab-load.ts'
import { peopleReach } from './people-reach.ts'
import { workerKey } from './platform-keys.ts'
import { titling } from '@yaks/identity/session'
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
  owns,
  ownSpace,
  reacquire,
  renew,
  retainedApp,
  seatIn,
} from './tool.ts'
import { acceptsOf, belowFloor, uploaded } from './uploads.ts'
import { statsFor, statsOf, trail } from '@yaks/visits/page-views'
import { appVocab } from './vocab.ts'
import { served } from '@yaks/release/written'
import type { LinkRewriter } from '@yaks/serving/page-links'
import { spaceToolReach } from './space-tool-reach.ts'
import type { SpaceReach } from '@yaks/directory/tools'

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
  & Numbered<NumberRows>
  & Operated
  & Supporting
  & Browsed<Space>
  & Mailboxing
  & Screening
  & Guiding
  & Reach
  & { spaces: SpaceReach }
  & ReachingCommands<Reached>
  & Connecting
  & Serving
  & Crediting
  & Pick<Places, 'outside'>
  & ReturnType<typeof peopleReach>
  & ReturnType<typeof domainReach>

// A link the caller may send one file to, dying with their own credential.
let linking =
  (ctx: Ctx, secret: string): Reach['uploadLink'] => async (ticket) => {
    let until = Math.min(
      (ctx.env.CLOCK ?? system).now() + UPLOAD_LIFETIME,
      (ctx.who?.until ?? Infinity) * 1000,
    )
    let token = await signUpload(signer(secret), {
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
  guide: {
    slugs: PAGES.map((page) => page.slug),
    read: (slug) =>
      servedGuideText(
        ctx.env,
        slug ? uriOf(slug, ctx.env) : whole(ctx.env),
      ),
  },
  spaces: spaceToolReach(ctx, workedIn),
  commands: {
    ...commandReach(ctx),
    entry: (space, app, commands) => appEntry(ctx, space, app, commands),
    workedIn,
    platform: ctx.listed,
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
  outside: () => ({ clock: ctx.env.CLOCK, observe: observer() }),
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
      observe: observer(),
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

// tools.ts loads this file, and the release's host loads tools.ts.
// The Workers runtime's.
declare let HTMLRewriter: { new (): LinkRewriter }

let lent = async (ctx: Ctx) =>
  (await import('./release-host.ts')).releaseHost(ctx)

export let proposalHost = (ctx: Ctx): Proposing => ({
  person: ctx.person,
  actor: ctx.who?.actor,
  instrument: ctx.who?.instrument,
  site: ctx.env,
  clock: ctx.env.CLOCK,
  // A getter, since reacquiring a target replaces the caller's directory.
  get directory() {
    return ctx.dir
  },
  standing: (space, app, person) =>
    appRoleFor(ctx.env, ctx.dir, space, app, person),
  reviewer: (space, app, role) => appRoleReviewer(ctx.env, space, app, role),
  roles: (space, app) => appRoleRows(ctx.env, space, app),
  release: () => lent({ ...ctx, buildApp: 'member' }),
  drafting: async () =>
    (await import('./draft-files.ts')).draftHost(ctx.env, ctx.dir),
  queue: async (space, app, proposal) => {
    let [{ queueProposalReview }, { directoryAt }, { kernelOf }] = await Promise
      .all([
        import('@yaks/operator/operator-proposal'),
        import('./directory.ts'),
        import('./build-door.ts'),
      ])
    await queueProposalReview(
      directoryAt(ctx.env),
      kernelOf(ctx.env, space.eid),
      space,
      app,
      proposal,
    )
  },
  only: ctx.contentApp,
  scope: ctx.proposalReview,
})

// What the app tools and the publishing tools work over, the first with the
// gallery lent to it.
let appWork = (
  ctx: Ctx,
  reported: AppWork['reported'],
): Publishing => {
  let work: Omit<Publishing, 'showcase'> = {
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
      // Only an agent is told who else is on an app: a person's own page asks
      // the space's store nothing for it.
      working: ctx.who?.agent ? ctx.following?.working : undefined,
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
      working: ctx.who?.agent
        ? async (space, app, role, administrative) =>
          await ctx.following?.working({
            space,
            app,
            who: {
              ...asCaller(ctx, role),
              ...administrative ? { administrative } : {},
            },
          }) ?? { lines: [], rows: [] }
        : undefined,
      tracker: ctx.env.TRACKER,
      plans: () => plans(ctx.env),
      fee: () => platformFee(ctx.env),
    },
    operatorRecovery: (space) => operatorRecovery(ctx.env, space),
    recordRestore: async (entities) => {
      await stamp(ctx.env, { entities })
    },
    refreshServing: (app) => withdrew(ctx.env, app),
    attachmentBytes: (space, id, who) =>
      attachmentBytes(ctx.env, space, id, who),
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
      skills: sharedSkills({
        person: ctx.person,
        instrument: ctx.who?.instrument,
        site: ctx.env,
        get directory() {
          return ctx.dir
        },
        stamp: stamping(ctx.env),
        mail: (letter) => mail(ctx.env)(letter),
        space: (args) => inSpace(ctx, args, true),
        owns: (args) => owns(ctx, args),
        admin: () => admin(ctx),
        skills: (space, who) => storeSkills(ctx, space, who.role),
        keep: (space, who, copy) =>
          storeSkillCopy(ctx.env, space, asCaller(ctx, who.role), copy),
      }),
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
      task: ctx.following,
      start: (store) => start(lentStore(ctx.env), store),
      previewing: (space) => previewing(space),
      roles: (space, app) => appRoleRows(ctx.env, space, app),
      visits: ledgerOf(ctx.env),
      carried: (space, copy, source) => carried(ctx.env, space, copy, source),
      imported: (app) =>
        importReleases(gitLoan(lentStore(ctx.env)), held(meta(ctx.env)), app),
      first: async () =>
        step(
          ctx.env,
          'first_app',
          undefined,
          await ctx.dir.stepper(ctx.person),
        ),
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
      serving: (app) =>
        served(r2RawObjects(ctx.env.BLOBS), app, gitLoan(lentStore(ctx.env))),
    },
    trash: {
      bin: (args, over) => inBin(ctx, args, over),
      discard: (space, app, who) => trash(ctx.env, ctx.dir, space, app, who),
      restore: (space, app, who, slug) =>
        untrash(ctx.env, ctx.dir, space, app, who, slug),
      sharedWords: (space, app) => sharedWords(ctx.env, ctx.dir, space, app),
      requestErasure: (space, app) =>
        requested(
          ctx.env,
          ctx.dir,
          space,
          ctx.person,
          trashedApp,
          app.eid,
          app,
        ),
    },
    reported,
  }
  return Object.assign(work, { showcase: showcase(work) })
}

/** The connector's declared tools: `connectorTools` bound but unguarded,
 * `TOOLS` as they are offered, and `connectorRows` those that answer rows a
 * store already holds. */
export let { bound: connectorTools, tools: TOOLS, rows: connectorRows } =
  connectorOf<Ctx>({
    plugins: connector.plugins ?? [],
    docs: (plugin, words) => entered(vocabFacets[plugin], words, plugin),
    slots: { '@yaks/connector': guideSlots(PAGES) },
    tools: (plugin) => load(plugin, 'tools'),
    lent: (plugin, ctx, reported) => ({
      ...plugin == '@yaks/release' || plugin == '@yaks/gallery'
        ? { apps: appWork(ctx, reported) }
        : {},
      reach: reachOf(ctx, reported),
    }),
    permit: (ctx, name) => permit(ctx, name),
  })
