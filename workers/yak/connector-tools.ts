import { appEntry } from './standing.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { connectorOf } from '@yaks/connector/connector-roster'
import { permit } from '@yaks/directory/newcomer'
import { readsThread } from '@yaks/feedback/hosted'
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
import { bench } from './sandbox.ts'
import { onHold } from './model-spend.ts'
import { entered } from '@yaks/host/documents'
import { observer } from '@yaks/workerd/defects'
import { ledgerOf } from './visit.ts'
import { vocabAt } from './reach.ts'
import { platformFee } from './sell.ts'
import { archive, countedIn, serve } from './unseen.ts'
import { guideSlots } from '@yaks/connector/vocab'
import type { Guiding } from '@yaks/connector/guide-tools'
// The connector's declared tools (config.ts `connector`), each bound to the
// person calling: its words and schema are its package's declaration, its code
// is that package's `./tools`, and what it reaches is lent here as the caller.
import type { Screening } from '@yaks/operator/screen-tools'
import type { Loading } from '@yaks/store/store-load-tool'
import { storeLoadReach } from './store-load-reach.ts'
import { type Comp } from '@yaks/graph'
import type { Reach as Connecting } from '@yaks/connections/reach'
import type { Reach as Serving } from '@yaks/mcp-client/tools'
import type { Reach } from '@yaks/platform/tool-reach'
import { toolReach } from '@yaks/connector/tool-reach'
import type { Env } from './env.ts'
import type { ReachingCommands } from '@yaks/connector/command-tools'
import { KEPT_DAYS } from '@yaks/cloudflare/analytics-engine'
import type { Reach as Crediting } from '@yaks/connections/credential-tools'
import { apex, url as hostUrl } from '@yaks/platform/host'
import { KERNEL } from '@yaks/store/meta'
import { vaulted } from '@yaks/connections/vault'
import { refuse } from '@yaks/tools/arguments'
import { attachmentBytes, attachmentStream } from './build-door.ts'
import { kernelOf, operatorRecovery } from './build-door.ts'
import { withdrew } from './withdrawn.ts'
import { requested } from './confirm.ts'
import { sharedWords, trash, trashedApp, untrash } from './erase.ts'
import { publishingWork } from '@yaks/gallery/publishing-work'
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
  directoryAt,
  stamping,
  url as appUrl,
} from './directory.ts'
import { payments } from './payments.ts'
import { letterRows, mail } from './mail-host.ts'
import { storeSkillCopy, storeSkills } from './build-door.ts'
import { domainReach } from './domain-reach.ts'
import { integrationsReach } from './connection-tools.ts'
import { declarationOf } from './declaration.ts'
import { commandReach, type Reached } from './declared.ts'
import { load } from './gateway-load.ts'
import { vocabFacets } from './vocab-load.ts'
import { peopleReach } from './people-reach.ts'
import { workerKey } from './platform-keys.ts'
import { asCaller, vouched } from '@yaks/platform/caller'
import { meta } from './speaks.ts'
import {
  admin,
  type Ctx,
  inApp,
  inAppFiles,
  inAppRows,
  inBin,
  inPreviewApp,
  inSpace,
  owns,
  ownSpace,
  reacquire,
  retainedApp,
} from './tool.ts'
import { acceptsOf, belowFloor, uploaded } from './uploads.ts'
import { statsFor, statsOf, trail } from '@yaks/visits/page-views'
import { appVocab } from './vocab.ts'
import type { LinkRewriter } from '@yaks/serving/page-links'
import { spaceToolReach } from './space-tool-reach.ts'
import type { SpaceReach } from '@yaks/directory/tools'

import { publicUpload } from '@yaks/serving/public-files'
import { publicRoot } from '@yaks/gallery/public-site'
import { fullFiles } from './usage.ts'

let { appAt, linking, everyConnection } = toolReach<Env, Ctx>({
  // Read when used: these modules load one another.
  inSpace: (...args) => inSpace(...args),
  ctxOf: (...args) => ctxOf(...args),
  connectionsOf: (...args) => connectionsOf(...args),
  spaceConnections: (...args) => spaceConnections(...args),
  declaration: (...args) => declarationOf(...args),
  vocab: (words) => appVocab(words),
  publishing: (ctx, { space, app, who }) => (path) =>
    publicUpload(
      {
        env: ctx.env,
        dir: ctx.dir,
        space,
        app,
        at: '/',
        root: publicRoot(ctx.env, space, app),
        room: (space, writes) => fullFiles(ctx.env, space, writes),
      },
      who,
      path,
    ),
  belowFloor: (...args) => belowFloor(...args),
  acceptsOf: (...args) => acceptsOf(...args),
  uploaded: (...args) => uploaded(...args),
  connectService: async (...args) =>
    await (await import('./service-call.ts')).connectService(...args),
})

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
    approved: ctx.surface == 'operator',
    // Asked for here, as `call` is: the Operator's doors load this file.
    ...ctx.person && !ctx.app
      ? {
        ask: async (space, tool, args) => {
          let at = await inSpace(ctx, { space: space.slug }, true)
          let { operatorsHost } = await import('./operator-tools.ts')
          return String(
            await operatorsHost(ctx).call(at.space, at.who, tool, args),
          )
        },
      }
      : {},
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

// The Workers runtime's.
declare let HTMLRewriter: { new (): LinkRewriter }

// Lent as it is used: tools.ts loads this file, and the release's host, the
// previews and the drafts load tools.ts.
export let { proposalHost, appWork } = publishingWork<Env, Ctx>(() => ({
  inAppFiles,
  inBin,
  inPreviewApp,
  inSpace,
  owns,
  ownSpace,
  reacquire,
  archive,
  countedIn,
  serve,
  preparedDraft: async (...args) =>
    await (await import('./preview.ts')).preparedDraft(...args),
  unbranched: async (...args) =>
    await (await import('./preview.ts')).unbranched(...args),
  sharedWords,
  trash,
  untrash,
  declarationOf,
  directory: (env) => friendHost(env).directory,
  copied: directoryAt,
  meta,
  stamping,
  stores: lentStore,
  ledger: ledgerOf,
  vocabAt,
  appRoleFor,
  appRoleReviewer,
  appRoleRows,
  kernelOf,
  release: async (ctx) => (await import('./release-host.ts')).releaseHost(ctx),
  drafting: async (env, dir) =>
    (await import('./draft-files.ts')).draftHost(env, dir),
  payments,
  fee: platformFee,
  onHold,
  bench,
  carried,
  letterRows,
  mail,
  storeSkills,
  storeSkillCopy,
  attachmentBytes,
  operatorRecovery,
  withdrew,
  erasing: (env, dir, space, person, app) =>
    requested(env, dir, space, person, trashedApp, app.eid, app),
  rewriter: () => new HTMLRewriter(),
  call: async (...args) => await (await import('./tools.ts')).call(...args),
}))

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
    permit: async (ctx, name, args) => {
      // Reading the reply we delivered does not require keeping the build.
      // The feedback door still checks who can read that thread.
      if (name == 'feedback' && readsThread(args)) return
      await permit(ctx, name)
    },
  })
