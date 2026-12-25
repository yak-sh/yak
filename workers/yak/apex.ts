import { lentStore } from './machine.ts'
import { gitLoan } from '@yaks/directory/directory-git'
import { connectorPath } from '@yaks/connector/listings'
import { MANAGED_BROWSER } from '@yaks/browser/managed-wire'
import { AGENT_APPROVAL } from '@yaks/connector/agent-token'
import { toolsOf } from './declaration.ts'
import { CONTRACTS } from '@yaks/selling/support-contract'
import { system } from '@yaks/fp'
import { signer } from '@yaks/secrets/signed'
import { refusing } from '@yaks/workerd/defects'
import { UPLOAD_PATH } from '@yaks/blob/connector-upload'
import { NEWS, newsDoor } from '@yaks/mail/platform-news'
import { UNSUBSCRIBE, unsubscribeDoor } from '@yaks/mail/member-letters'
import { qrPng } from '@yaks/dashboard/qr'
import { inviteQrDoor, ticketed } from '@yaks/directory/letter-links'
// The apex's own pages and doors (kernel.ts routes here): the home page and
// the listings Site caches, sign-in, the dashboard, the admin's directory,
// money, phones and the owner's doors. Loaded on the first request to the
// apex, so an isolate woken for a space's page never compiles them (T-148886).
import * as apps from './apps.ts'
import { packageAt } from '@yaks/serving/kept'
import { installFile } from '@yaks/serving/install-icons'
import * as billing from './billing.ts'
import * as budget from './budget.ts'
import * as comp from './comp.ts'
import * as plan from './plan.ts'
import * as freeSpaces from './free-spaces.ts'
import * as inviteCredit from './invite-credit.ts'
import * as browse from './browse.ts'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { copyOf } from '@yaks/directory/directory-copy'
import { bound, type Env, type Handler } from './env.ts'
import * as gallery from './gallery.ts'
import * as skillPage from './skill-page.ts'
import * as install from './install.ts'
import * as appPage from './app-page.ts'
import * as publisherPage from './publisher-page.ts'
import { isListing, UI_GUIDE } from '@yaks/serving/kept-page'
import { sprite } from '@yaks/dashboard/icons'
import { copying, lost, page } from './pages.ts'
import { sessionPerson, sessionReading } from './session.ts'
import { callback } from './connections.ts'
import { logoDoor } from '@yaks/connections/connection-catalog'
import { answer as seo } from './seo.ts'
import {
  adminPath,
  aim,
  APPROVE,
  LOGOUT,
  MANAGE,
  MCP_REPL,
  PAGE,
  PUBLISHER,
  SKILLS,
  spaced,
  SPEECH_SETUP,
  wholed,
} from '@yaks/platform/routes'
import { apex } from '@yaks/platform/host'
import { mcpReplView } from '@yaks/connector/mcp-repl'
import { INVITE, INVITED, PLATFORM_WORDS } from '@yaks/platform/names'
import { START } from '@yaks/platform/routes'
import * as pageReport from './page-report.ts'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { DOOR as REPLAY } from '@yaks/replay/privacy'
import { releaseAsset, releaseScript } from '@yaks/web/release-assets'
import { paymentDoor } from './payment-doors.ts'
import * as sell from './sell.ts'
import * as support from './support-door.ts'
import { SUPPORT } from './support.ts'
import { POSTER_SOURCE, posterSource } from '@yaks/blob/stream-posters'
import { r2RawObjects } from '@yaks/platform/bucket'
import { MODULES_AT } from '@yaks/esbuild/file'
import * as sweep from './sweep.ts'
import * as tunnel from './tunnel.ts'
import * as site from './site.ts'
import * as funnel from '@yaks/visits/funnel-step'
import { takerOf } from '@yaks/visits/own-network'
import { isHome } from '@yaks/visits/view-point'
import { clock, timed } from '@yaks/workerd/timing'

// Doors loaded when a request first reaches one (T-37977). What they import,
// the MCP SDK and zod, the OAuth provider, is evaluated only by an isolate
// that serves one of them, not by every cold start.
export let identity: Handler = async (req, env) =>
  (await import('./identity.ts')).fetch(req, env)
let mcp: Handler = async (req, env) =>
  (await import('./mcp.ts')).fetch(req, env)

// The apex routes the home app's files and API through its space's current address.
let homeDoor = async (req: Request, env: Env, api = false) => {
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    copy: copyOf(env),
    time: env.CLOCK,
  })
  let home = await site.homeTarget(dir)
  return home
    ? bound(env.APPS, apps.fetch, env).fetch(
      aim(req, apex(env), api ? { ...home, app: null } : home, env),
    )
    : lost(env)
}

// What a page's own script posts its funnel steps to.
let stepping = (env: Env): funnel.StepDoor => ({
  env,
  taker: async (req) =>
    takerOf(req, await sessionPerson(req, env), {
      dir: dirPart.directoryAt(env),
      secret: env.SESSION_SECRET,
    }),
})

// The apex: the platform's own pages and doors.
export let answer = async (req: Request, env: Env, path: string) => {
  if (
    (req.method == 'GET' || req.method == 'HEAD') && releaseScript.test(path)
  ) {
    return releaseAsset(req, env.ASSETS, env.BLOBS)
  }
  if (path == MANAGED_BROWSER || path.startsWith(MANAGED_BROWSER + '/')) {
    return (await import('./managed-browser.ts')).managedDoor(req, env)
  }
  if (path === '/mail/resend-box') {
    return (await import('./resend-box.ts')).box(req, env)
  }
  let noticed = path.match(/^\/mail\/([a-z0-9-]+)$/)
  if (noticed) {
    return (await import('./mail-receipts.ts')).receipts(req, env, noticed[1])
  }
  // Package modules (@yaks/esbuild/file) and the compiler's packs, on the
  // origin common to every app. Files caches them by content, without a
  // tenant or release discriminator.
  if (path.startsWith(MODULES_AT) || path.startsWith('/__packages/')) {
    return (await import('./files.ts')).door(env).fetch(
      new Request(packageAt(path), {
        method: req.method,
        headers: req.headers,
      }),
    )
  }
  // Map tiles and fonts for every app's maps (maps.ts, @yaks/maps).
  if (path.startsWith('/maps/')) {
    return (await import('./maps.ts')).fetch(req, env)
  }
  if (path == '/icons.svg') {
    return new Response(sprite(), {
      headers: {
        'content-type': 'image/svg+xml',
        'cache-control': 'public, max-age=3600',
      },
    })
  }
  if (path == AGENT_APPROVAL) {
    let { agentConsent } = await import('@yaks/connector/agent-consent')
    let dir = dirPart.directoryAt(env)
    return agentConsent(req, env, {
      session: () => sessionReading(req, env, dir),
      appAt: dir.appAt,
      standing: (space, app, person) =>
        dirPart.appRoleFor(env, dir, space, app, person),
      friend: dir.friendOfOwner,
      tools: (space, app) => toolsOf(env, space, app),
      address: (space, app) => dirPart.url(space, app, env),
      lost: () => lost(env),
      page: (at, ...parts) => page(env, at, ...parts),
      copying,
    })
  }
  if (path == '/connect/service') {
    return (await import('./service-consent.ts')).serviceConsent(req, env)
  }
  // A person's spaces and account (apps.ts `manage`).
  if (path == MANAGE || path.startsWith(`${MANAGE}/`)) {
    return bound(env.APPS, apps.fetch, env).fetch(req)
  }
  // The home app's own doors (site.ts `HOME_API`): its pages are the apex's,
  // and its `api/` the address it has on its space's hostname, where the
  // request is carried and served as any app's door is: the pencil's
  // drafts and saves, and every open tab's release check (public/release.js).
  if (path.startsWith(`${site.HOME_API}api/`)) {
    return homeDoor(req, env, true)
  }
  // A texted link approving one act its Operator was asked for by a number
  // alone (operator-approvals.ts).
  if (path == APPROVE) {
    return (await import('./operator-approvals.ts')).approvalDoor(req, env)
  }
  // The whole of a text that went cut to fit (text-whole.ts).
  let whole = wholed(path)
  if (whole) {
    return (await import('./text-whole.ts')).wholeDoor(req, env, whole)
  }
  // A TV paired by a code (screen.ts): its page, and the phone's.
  if (path == '/tv' || path.startsWith('/tv/')) {
    return (await import('./screen.ts')).fetch(req, env)
  }
  // An invite's QR code as a PNG, which a member letter shows, signed out.
  let code = await inviteQrDoor(req, env, qrPng)
  if (code) return code
  // A member's one-click unsubscribe from yaks.app's letters to its members
  // (@yaks/mail/member-letters), signed out.
  if (path == UNSUBSCRIBE) {
    let { page } = await import('./pages.ts')
    let secret = env.SESSION_SECRET
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
    return unsubscribeDoor(req, {
      person: async (t) => secret ? await ticketed(t, secret) : null,
      off: (person) =>
        dir.stamp({
          entities: [{
            entity: { eid: person },
            unsubscribed: { at: new Date().toISOString() },
          }],
        }),
      page: (title, lead, status, ...parts) =>
        page(env, {
          title,
          lead,
          status,
          headers: { 'cache-control': 'no-store' },
        }, ...parts),
    })
  }
  if (
    path == '/login' || path.startsWith('/login/') || path == '/connect' ||
    path == START ||
    path == INVITE || path.startsWith(INVITE + '/') ||
    path.startsWith(INVITED) || path == LOGOUT ||
    // Closing a space (identity.ts `closing`, T-33166): a signed-in page and
    // its form, so it belongs with the rest of the cookie's surface rather
    // than at the connector door an agent speaks to.
    path.startsWith('/space/') ||
    path.startsWith('/oauth/') || path.startsWith('/.well-known/oauth-')
  ) {
    return bound(env.IDENTITY, identity, env).fetch(req)
  }
  // Money, before the connector. `/api/*` at the apex is otherwise all
  // mcp.ts's, a door that answers a JSON 404 to everything but `/mcp`. The
  // checkout and portal doors sit under that prefix because they are the same
  // part (billing.ts) and are reachable only from a signed-in page — never
  // from a tool answer (C-33033).
  if (path.startsWith('/api/billing/')) {
    return bound(env.BILLING, billing.fetch, env).fetch(req)
  }
  if (path == UPLOAD_PATH) {
    let c = clock()
    return c.counting(async () => {
      let [{ receiveUpload }, { reachOf }] = await Promise.all([
        import('@yaks/blob/upload-door'),
        import('./connector-tools.ts'),
      ])
      let answer = await receiveUpload(req, {
        signer: env.SESSION_SECRET ? signer(env.SESSION_SECRET) : undefined,
        now: () => (env.CLOCK ?? system).now(),
        refusing: (error) => refusing(error, { request: `PUT ${UPLOAD_PATH}` }),
        reach: ({ person, actor, instrument }) =>
          reachOf({
            env,
            dir: directory(bound(env.DIRECTORY, dirPart.fetch, env), {
              git: gitLoan(lentStore(env)),
              copy: copyOf(env),
              time: env.CLOCK,
            }),
            person,
            who: { person, actor, instrument, via: 'grant' },
          }),
      })
      return timed(answer, c)
    })
  }
  // The payment provider's webhook doors (payment-doors.ts), each its own
  // endpoint with its own signing secret. Not under `/api/` — that prefix is
  // the graph's — and guarded all the same, as every write is (@yaks/platform/routes
  // `guarded`). It costs them nothing: a provider posts server to server with
  // no Origin at all, and an absent Origin is allowed (@yaks/platform/routes `sameOrigin`).
  let paid = await paymentDoor(req, env)
  if (paid) return paid
  // A phone's doors, for any provider config.ts `phoneConfig` lends as `via`
  // (phones.ts): its texts, their outcomes and its calls ringing, as it
  // posts them (operator-texts.ts); a call's audio, streamed to the Operator
  // it reached (operator-calls.ts); and the texts to a number a space bought
  // (number-door.ts) or to a person's own number, as its callback sends them
  // under the ticket it was given (operator-line.ts). A speech provider whose own line carries calls
  // rings `/<provider>/calls` (operator-carried.ts).
  let [, via, door] = /^\/([^/]+)\/([^/]+)$/.exec(path) ?? []
  if (via && door == 'events') {
    let event = await (await import('./chat.ts')).events(req, env, via)
    if (event) return event
  }
  if (via && door == 'calls') {
    let { carriedDoor, carrierNamed } = await import('./operator-carried.ts')
    let carrier = carrierNamed(via)
    if (carrier) return carriedDoor(req, env, carrier)
  }
  let phone = via &&
    await import('./phones.ts').then((p) => p.phoneNamed(env, via))
  if (phone && door == 'webhook') {
    let { textDoor } = await import('./operator-texts.ts')
    return textDoor(req, env, via)
  }
  // A chat platform's voice room streams the way a call does (chat-voice.ts).
  let voiced = via && door == 'stream' &&
    (await import('./chat.ts')).PLATFORMS.get(via)?.voice
  if ((phone || voiced) && door == 'stream') {
    let { streamDoor } = await import('./operator-calls.ts')
    return streamDoor(req, env)
  }
  if (phone && phone.own) {
    let { heldDoor, slowly } = await import('./number-door.ts')
    let { lineDoor } = await import('./operator-line.ts')
    return await slowly(
      env,
      via,
      async () =>
        await heldDoor(req, env, via, phone.own!, phone) ??
          await lineDoor(req, env, via, phone.own!),
    )
  }
  // What the platform takes from a sale (sell.ts `fees`, T-34554), read and
  // set by whoever owns the `yak` space. Before the connector, for the reason
  // the billing doors are: `/api/*` at the apex is otherwise all mcp.ts's, and
  // this is not a tool — the connector's roster is fixed and public (T-34541),
  // and a rate is the owner's own door, not a thing an agent may move.
  if (path == '/api/fee') return sell.fees(req, env)
  if (path == '/api/space-fee') return sell.fees(req, env, true)
  // Which spaces sell on the platform's own account (sell.ts `houses`), the
  // same owner's door for the same reason.
  if (path == '/api/house') return sell.houses(req, env)
  // What yaks.app changed that bears on a space's apps, told to its Operator
  // and its connected agents (@yaks/mail/platform-news): the same
  // owner's door for the same reason.
  if (path == NEWS) {
    let at = await sell.platformOwner(req, env, 'a space is told of changes')
    if (at instanceof Response) return at
    let { dir, who } = at
    let { builderOf, SPACE } = await import('./build-door.ts')
    return newsDoor(req, {
      space: (slug) => dir.space(slug),
      apps: (space) => dir.apps(space),
      ask: async (space, say, request, id) => {
        let [owner] = await dir.owners(space)
        if (!owner) return false
        let response = await builderOf(env, space.eid)(() =>
          new Request('https://builder/operator/receive', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-yak-person': owner,
              [SPACE]: space.eid,
            },
            body: JSON.stringify({ say, request, options: { id } }),
          })
        )
        if (!response.ok) {
          throw Error(`the Operator refused the news (${response.status})`)
        }
        await response.body?.cancel()
        return true
      },
      keep: (space, body) =>
        dirPart.stamp(env, {
          entities: [{ entity: { eid: space.eid }, platform_news: { body } }],
        }, { actor: { by: who.actor ?? who.person!, via: who.via } }),
    })
  }
  // How every Operator's calls are answered (speech.ts `callsDoor`), the
  // same owner's door for the same reason.
  if (path == '/api/operator-calls') {
    let { callsDoor } = await import('./speech.ts')
    return callsDoor(req, env)
  }
  // What a speech provider answers a session's setup, asked with yaks.app's
  // own key (@yaks/speech/speech-setup).
  if (path == SPEECH_SETUP) {
    let { platformOwner } = await import('./sell.ts')
    let at = await platformOwner(req, env, 'a speech setup is checked')
    if (at instanceof Response) return at
    let { speechOn, upgrading } = await import('./speech.ts')
    let { speechSetup } = await import('@yaks/speech/speech-setup')
    let open = upgrading({ request: 'speech setup' })
    return speechSetup(req, {
      on: speechOn(env),
      open,
      words: PLATFORM_WORDS,
    })
  }
  // A space's model budget, set by the same owner (budget.ts, T-137556),
  // before the connector for the same reason as the fee's.
  if (path == '/api/budget') return budget.fetch(req, env)
  if (path == CONTRACTS) {
    return (await import('./support-contracts.ts')).supportDoor(req, env)
  }
  if (path == '/api/comp') return comp.fetch(req, env)
  if (path == '/api/plan') return plan.fetch(req, env)
  if (path == '/api/spaces') return freeSpaces.fetch(req, env)
  if (path == '/api/invite-credit') return inviteCredit.fetch(req, env)
  // A page of ours in Cloudflare's browser, for the platform's test accounts
  // (browse.ts, T-1637), before the connector for the same reason as the fee's.
  if (path == browse.PATH || path == browse.ADMIN_PATH) {
    return browse.fetch(req, env, path)
  }
  // Shep's answers to support threads (support-door.ts), the owner's
  // door, before the connector for the same reason as the fee's.
  if (path == support.PATH) return support.fetch(req, env)
  if (
    path == '/api/feedback' || /^\/support\/[^/]+\/screenshot\.jpg$/.test(path)
  ) {
    let { pageFeedback, pageScreenshot } = await import('./feedback.ts')
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
    return path == '/api/feedback'
      ? pageFeedback(req, env, dir)
      : pageScreenshot(req, env, dir, path)
  }
  // A support thread's own page (feedback.ts), signed in: the link the
  // feedback tool answers with.
  if (path.startsWith(`${SUPPORT}/`)) {
    let { threadPage } = await import('./feedback.ts')
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
    return threadPage(req, env, dir, path)
  }
  // The tunnel a space has to a machine (tunnel.ts, T-39585): the owner's own
  // door, before the connector for the same reason as the fee's.
  if (path == '/api/tunnel') return tunnel.fetch(req, env)
  // What that machine calls out through (machine-link.ts, T-3914).
  if (
    path == '/api/machine' || path == '/api/machine/fetch' ||
    path == '/api/machine/sandbox' || path == '/api/machine/export'
  ) {
    return (await import('./machine-link.ts')).fetch(req, env)
  }
  if (path == POSTER_SOURCE) {
    return posterSource(
      req,
      r2RawObjects(env.BLOBS),
      env.SESSION_SECRET ? signer(env.SESSION_SECRET) : undefined,
    )
  }
  // The store mover's sweep (sweep.ts, D-45640): the owner's door onto every
  // store's rehearsal and wake, before the connector for the same reason.
  if (
    path == sweep.PATH || path == sweep.IDLE_PATH ||
    path == sweep.ACCOUNT_PATH || path == sweep.RELOCATE_PATH ||
    path == sweep.OPERATOR_PATH || path == sweep.STORE_COPY_PATH ||
    path == sweep.GRAVES_PATH || path == sweep.USES_PATH ||
    path == sweep.OPERATOR_GRAPH_PATH || path == sweep.ICONS ||
    path == sweep.VIDEO_POSTERS
  ) {
    return sweep.fetch(req, env)
  }
  // What breaks in the platform's own pages (page-report.ts), before the
  // connector for the same reason as the fee's.
  if (path == pageReport.PATH) return pageReport.answer(req, env)
  if (path == INTERACTION_PATH) {
    return pageReport.interactions(req, env)
  }
  // A click on a home-page call to action (@yaks/visits/funnel-step), before
  // the connector for the same reason.
  if (path == funnel.CLICKED) return funnel.clicked(req, stepping(env))
  // A home page's visit, counted by its script (`loaded`).
  if (path == funnel.LOADED) return funnel.loaded(req, stepping(env))
  // A page's recording for replay (replays.ts), loaded when one arrives.
  if (path == REPLAY) return (await import('./replays.ts')).door(req, env)
  // The funnel as data for the box's admin_funnel tool (admin.ts
  // `funnelDoor`), the owner's door, before the connector for the same reason.
  if (path == '/api/funnel') {
    return (await import('./admin.ts')).funnelDoor(req, env)
  }
  if (connectorPath(path) || path.startsWith('/api/')) {
    return bound(env.MCP, mcp, env).fetch(req)
  }
  // The one static token OpenAI's apps directory fetches to verify the domain.
  // Not identity.ts's — the oauth well-known is that door's metadata; this is a
  // separate single verification string, served from a secret so the repo
  // carries no token, and 404 when unset.
  if (path == '/.well-known/openai-apps-challenge') {
    return env.OPENAI_APPS_CHALLENGE == null ? lost(env) : new Response(
      env.OPENAI_APPS_CHALLENGE,
      { headers: { 'content-type': 'text/plain; charset=utf-8' } },
    )
  }
  // Crawlers, connection callbacks, a seller's connected account and the
  // catalog's logos are the apex's own doors.
  let said = await seo(req, path, env, () =>
    publisherPage.addresses(
      directory(bound(env.DIRECTORY, dirPart.fetch, env), {
        copy: copyOf(env),
        time: env.CLOCK,
        public: true,
      }),
      env,
    )) ??
    await callback({ env, req, path, space: null }) ??
    await sell.callback({ env, req, path, space: null }) ??
    await logoDoor(env, path)
  if (said) return said
  if (installFile(path) && (req.method == 'GET' || req.method == 'HEAD')) {
    return homeDoor(req, env)
  }
  // The apex's public pages are cached behind a separate entrypoint; only
  // these paths reach it, without credentials or unbounded query strings.
  if ((req.method == 'GET' || req.method == 'HEAD') && isListing(path)) {
    let page = await site.forward(req, env, path)
    if (isHome(req, path, page)) funnel.step(env, 'home', req)
    return page
  }
  // The gallery's ticketed review stays on this uncached gateway.
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    copy: copyOf(env),
    time: env.CLOCK,
  })
  if (path == install.PATH) return install.answer(req, env, dir)
  // A published app's own page (app-page.ts): read from the offers on every
  // visit, so an unpublished app's page is gone the moment it is.
  if (path.startsWith(PAGE)) {
    return appPage.answer(req, env, path, dir)
  }
  // A listed skill's page (skill-page.ts), read the same way.
  if (path.startsWith(SKILLS)) {
    return skillPage.answer(req, env, path, dir)
  }
  // A publisher's page (publisher-page.ts): what a space shares in public.
  if (path.startsWith(PUBLISHER)) {
    return publisherPage.answer(req, env, path, dir)
  }
  if (path == gallery.REVIEW) {
    let { call } = await import('./tools.ts')
    let shown = await gallery.answer(req, env, path, dir, call)
    if (shown) return shown
  }
  // The MCP tools called by hand (@yaks/connector/mcp-repl): a signed-in page
  // of the apex's own, the one origin `/mcp` takes a cookie from.
  if (path == MCP_REPL && (req.method == 'GET' || req.method == 'HEAD')) {
    let claims = await sessionReading(req, env, dir)
    if (!claims) {
      return new Response(null, {
        status: 303,
        headers: {
          location: `/login?return=${encodeURIComponent(MCP_REPL)}`,
          'cache-control': 'no-store',
        },
      })
    }
    return page(env, {
      title: 'MCP tools',
      lead: 'Call every tool, resource and prompt an agent gets, signed in ' +
        'as yourself.',
      layout: 'McpPage',
      headers: {
        'cache-control': 'no-store',
        'content-security-policy': "frame-ancestors 'none'",
      },
    }, mcpReplView(claims.person))
  }
  // @yaks/ui's own guide, public like the site's style guide beside it.
  if (path == UI_GUIDE && (req.method == 'GET' || req.method == 'HEAD')) {
    return (await import('./ui-guide.ts')).answer(req, env)
  }
  // The platform admin's directory, signed in and uncached like the review.
  if (adminPath(path)) {
    let c = clock()
    return c.counting(async () => {
      let admin = await c.time('page_modules', () => import('./admin.ts'))
      return timed((await admin.answer(req, env, path, dir, c))!, c)
    })
  }
  // A space's own address, its Operator (D-473): last but the site's files,
  // so a space never stands where the apex serves anything of its own.
  if (spaced(path)) return bound(env.APPS, apps.fetch, env).fetch(req)
  return site.statics(req, env, path, dir)
}
