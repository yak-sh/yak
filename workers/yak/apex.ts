import { lentStore } from '@yaks/platform/hosted-children'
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
import { answering, type Passing } from '@yaks/api/routed'
import * as apps from './apps.ts'
import { packageAt } from '@yaks/serving/kept'
import { installFile } from '@yaks/serving/install-icons'
import * as billing from './billing.ts'
import * as owner from './plan.ts'
import * as browse from './browse.ts'
import * as dirPart from './directory.ts'
import { directory, directoryOf } from './directory.ts'
import { copyOf } from '@yaks/directory/directory-copy'
import { bound, type Env, type Handler } from './env.ts'
import { REVIEW as GALLERY_REVIEW } from '@yaks/gallery/review-ticket'
import {
  appPage,
  galleryReview,
  publisherPage,
  skillPage,
} from './listing-pages.ts'
import * as install from './install.ts'
import { addresses as publishedAddresses } from '@yaks/gallery/publisher-page'
import { isListing, UI_GUIDE } from '@yaks/serving/kept-page'
import { sprite } from '@yaks/dashboard/icons'
import { copying } from '@yaks/dashboard/page-presentation'
import { lost } from '@yaks/site/status-pages'
import { page } from '@yaks/site/document'
import { sessionPerson } from '@yaks/identity/session'
import { sessionReading } from './session.ts'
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
import { ADMIN_BROWSE, BROWSE, INSTALL, START } from '@yaks/platform/routes'
import * as pageReport from './page-report.ts'
import { PATH as REPORT_PATH } from '@yaks/serving/page-report'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { DOOR as REPLAY } from '@yaks/replay/privacy'
import { releaseAsset, releaseScript } from '@yaks/web/release-assets'
import { paymentDoor } from './payment-doors.ts'
import * as sell from './sell.ts'
import { meta } from './speaks.ts'
import * as support from './support-door.ts'
import { SUPPORT } from '@yaks/feedback/support'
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

// A phone's doors, for any provider config.ts `phoneConfig` lends as `via`
// (phones.ts): its texts, their outcomes and its calls ringing, as it
// posts them (@yaks/operator/operator-text-arrivals); a call's audio, streamed
// to the Operator it reached (@yaks/operator/operator-call-doors); and the
// texts to a number a space bought (number-door.ts) or to a person's own
// number, as its callback sends them under the ticket it was given
// (@yaks/connections/own-number-door). A speech provider whose own line
// carries calls rings `/<provider>/calls` (@yaks/operator/operator-carried).
let phoneDoor = async (
  req: Request,
  env: Env,
  path: string,
): Promise<Response | null> => {
  let [, via, door] = /^\/([^/]+)\/([^/]+)$/.exec(path) ?? []
  if (via && door == 'events') {
    let event = await (await import('./chat.ts')).events(env, req, via)
    if (event) return event
  }
  if (via && door == 'calls') {
    let { carriedDoor, carrierNamed } = await import(
      '@yaks/operator/operator-carried'
    )
    let carrier = carrierNamed(via)
    if (carrier) {
      let { callsHost } = await import('./calls-host.ts')
      return carriedDoor(req, callsHost(env), carrier)
    }
  }
  let phone = via &&
    await import('./phones.ts').then((p) => p.phoneNamed(env, via))
  if (phone && door == 'webhook') {
    let { textDoor } = await import('./operator-texts.ts')
    return textDoor(req, env, via)
  }
  // A chat platform's voice room streams the way a call does
  // (@yaks/operator/operator-voice-rooms).
  let voiced = via && door == 'stream' &&
    (await import('./chat.ts')).PLATFORMS.get(via)?.voice
  if ((phone || voiced) && door == 'stream') {
    let [{ streamDoor }, { callsHost }] = await Promise.all([
      import('@yaks/operator/operator-call-doors'),
      import('./calls-host.ts'),
    ])
    return streamDoor(req, callsHost(env))
  }
  if (phone && phone.own) {
    let { heldDoor } = await import('./number-door.ts')
    let { slowly } = await import('@yaks/phone/number-door')
    let { lineDoor } = await import('./operator-line.ts')
    return await slowly(
      async () =>
        await heldDoor(req, env, via, phone.own!, phone) ??
          await lineDoor(req, env, via, phone.own!),
    )
  }
  return null
}

// What yaks.app changed that bears on a space's apps, told to its Operator
// and its connected agents (@yaks/mail/platform-news), by whoever owns the
// `yak` space.
let news = async (req: Request, env: Env): Promise<Response> => {
  let at = await sell.platformOwner(req, env, 'a space is told of changes')
  if (at instanceof Response) return at
  let { dir, who } = at
  let { kernelOf } = await import('./build-door.ts')
  return newsDoor(req, {
    space: (slug) => dir.space(slug),
    apps: (space) => dir.apps(space),
    ask: async (space, say, request, id) => {
      let [owner] = await dir.owners(space)
      if (!owner) return false
      let response = await kernelOf(env, space.eid)('/operator/receive', {
        say,
        request,
        options: { id },
      }, { 'x-yak-person': owner })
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

// A route of the apex: `paths` as @yaks/api/routed matches them.
let on = (
  paths: string | string[],
  handle: (
    req: Request,
    path: string,
  ) => Response | null | Promise<Response | null>,
  method = '*',
): Passing[] =>
  [paths].flat().map((path) => ({
    method,
    path,
    handle: (req) => handle(req, new URL(req.url).pathname),
  }))

// A path and everything beneath it.
let under = (path: string) => [path, `${path}/*`]

/** The apex's routes: the platform's own pages and doors, asked in this order.
 * The order is what decides between two that match. The owner's `/api/` doors
 * stand before the connector's, which answers every other `/api/` path with a
 * JSON 404, and none of them is a tool: the connector's roster is fixed and
 * public (T-34541). A space's own address stands last but the site's files, so
 * a space never stands where the apex serves anything of its own. */
export let routes = (env: Env): Passing[] => {
  let dirOf = () => directory(bound(env.DIRECTORY, dirPart.fetch, env))
  // The directory as a public page reads it: the serving copy will do.
  let listed = () =>
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    })
  let toApps = (req: Request) => bound(env.APPS, apps.fetch, env).fetch(req)
  return [
    ...on(
      '*',
      (req, path) =>
        releaseScript.test(path)
          ? releaseAsset(req, env.ASSETS, env.BLOBS)
          : null,
      'GET',
    ),
    ...on(
      under(MANAGED_BROWSER),
      async (req) =>
        (await import('./managed-browser.ts')).managedDoor(req, env),
    ),
    ...on(
      '/mail/resend-box',
      async (req) => (await import('./mail-receipts.ts')).box(req, env),
    ),
    ...on('/mail/*', async (req, path) => {
      let noticed = path.match(/^\/mail\/([a-z0-9-]+)$/)
      return noticed &&
        (await import('./mail-receipts.ts')).receipts(req, env, noticed[1])
    }),
    // Package modules (@yaks/esbuild/file) and the compiler's packs, on the
    // origin common to every app. Files caches them by content, without a
    // tenant or release discriminator.
    ...on(
      [`${MODULES_AT}*`, '/__packages/*'],
      async (req, path) =>
        (await import('@yaks/serving/file-reads')).door(env).fetch(
          new Request(packageAt(path), {
            method: req.method,
            headers: req.headers,
          }),
        ),
    ),
    // Map tiles and fonts for every app's maps (@yaks/maps/door).
    ...on(
      '/maps/*',
      async (req) => (await import('@yaks/maps/door')).mapsDoor(req, env),
    ),
    ...on('/icons.svg', () =>
      new Response(sprite(), {
        headers: {
          'content-type': 'image/svg+xml',
          'cache-control': 'public, max-age=3600',
        },
      })),
    ...on(AGENT_APPROVAL, async (req) => {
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
    }),
    ...on(
      '/connect/service',
      async (req) =>
        (await import('./service-call.ts')).serviceConsent(req, env),
    ),
    // A person's spaces and account (apps.ts `manage`).
    ...on(under(MANAGE), toApps),
    // The home app's own doors (site.ts `HOME_API`): its pages are the apex's,
    // and its `api/` the address it has on its space's hostname, where the
    // request is carried and served as any app's door is: the pencil's
    // drafts and saves, and every open tab's release check (public/release.js).
    ...on(`${site.HOME_API}api/*`, (req) => homeDoor(req, env, true)),
    // A texted link approving one act its Operator was asked for by a number
    // alone (@yaks/operator/operator-approval-answer).
    ...on(
      APPROVE,
      async (req) => {
        let [{ approvalDoor }, { sessionAt }, { page }, { kernelOf }] =
          await Promise.all([
            import('@yaks/operator/operator-approval-link'),
            import('./session.ts'),
            import('@yaks/site/document'),
            import('./build-door.ts'),
          ])
        return approvalDoor(req, env, {
          secret: () => {
            if (!env.SESSION_SECRET) {
              throw new Error('SESSION_SECRET is not set')
            }
            return env.SESSION_SECRET
          },
          person: async (req) => (await sessionAt(req, env))?.person ?? null,
          space: (eid) => directoryOf(env.STORE).at(eid),
          page: (at, ...parts) => page(env, at, ...parts),
          answer: async (eid, asked) => {
            let answer = await kernelOf(env, eid)('/operator/approval', asked)
            if (!answer.ok) throw new Error(`approval: ${await answer.text()}`)
            return await answer.json()
          },
        })
      },
    ),
    // The whole of a text that went cut to fit (@yaks/operator/operator-whole).
    ...on('/text/*', async (req, path) => {
      let whole = wholed(path)
      return whole &&
        (await import('./text-whole.ts')).wholeDoor(req, env, whole)
    }),
    // A TV paired by a code (screen.ts): its page, and the phone's.
    ...on(
      under('/tv'),
      async (req) => (await import('./screen.ts')).fetch(req, env),
    ),
    // An invite's QR code as a PNG, which a member letter shows, signed out.
    ...on('*', (req) => inviteQrDoor(req, env, qrPng)),
    // A member's one-click unsubscribe from yaks.app's letters to its members
    // (@yaks/mail/member-letters), signed out.
    ...on(UNSUBSCRIBE, (req) => {
      let secret = env.SESSION_SECRET
      return unsubscribeDoor(req, {
        person: async (t) => secret ? await ticketed(t, secret) : null,
        off: (person) =>
          dirOf().stamp({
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
    }),
    // Signing in and out, invitations and OAuth. Closing a space (identity.ts
    // `closing`, T-33166) is a signed-in page and its form, so it belongs with
    // the rest of the cookie's surface rather than at the connector door an
    // agent speaks to.
    ...on([
      ...under('/login'),
      '/connect',
      START,
      ...under(INVITE),
      `${INVITED}*`,
      LOGOUT,
      '/space/*',
      '/oauth/*',
      '/.well-known/oauth-*',
    ], (req) => bound(env.IDENTITY, identity, env).fetch(req)),
    // Checkout and the billing portal (billing.ts), reachable only from a
    // signed-in page and never from a tool answer (C-33033).
    ...on(
      '/api/billing/*',
      (req) => bound(env.BILLING, billing.fetch, env).fetch(req),
    ),
    ...on(UPLOAD_PATH, (req) => {
      let c = clock()
      return c.counting(async () => {
        let [{ receiveUpload }, { reachOf }] = await Promise.all([
          import('@yaks/blob/upload-door'),
          import('./connector-tools.ts'),
        ])
        let answer = await receiveUpload(req, {
          signer: env.SESSION_SECRET ? signer(env.SESSION_SECRET) : undefined,
          now: () => (env.CLOCK ?? system).now(),
          refusing: (error) =>
            refusing(error, { request: `PUT ${UPLOAD_PATH}` }),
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
    }),
    // The payment provider's webhook doors (payment-doors.ts), each its own
    // endpoint with its own signing secret. A provider posts with no Origin,
    // which the guard every write passes allows (@yaks/platform/routes
    // `sameOrigin`).
    ...on('*', (req) => paymentDoor(req, env)),
    ...on('*', (req, path) => phoneDoor(req, env, path)),
    // What the platform takes from a sale (sell.ts `fees`, T-34554), and which
    // spaces sell on its own account (`houses`), read and set by whoever owns
    // the `yak` space.
    ...on('/api/fee', (req) => sell.fees(req, env)),
    ...on('/api/space-fee', (req) => sell.fees(req, env, true)),
    ...on('/api/house', (req) => sell.houses(req, env)),
    ...on(NEWS, (req) => news(req, env)),
    // How every Operator's calls are answered (@yaks/admin/calls).
    ...on(
      '/api/operator-calls',
      async (req) => {
        let { callsDoor } = await import('@yaks/admin/calls')
        let { speechKeyed } = await import('./speech.ts')
        return callsDoor(req, {
          meta: meta(env),
          on: () => speechKeyed(env),
          owner: (req) => sell.platformOwner(req, env, 'calls are set'),
          stamp: (...write) => dirPart.stamp(env, ...write),
        })
      },
    ),
    // What a speech provider answers a session's setup, asked with yaks.app's
    // own key (@yaks/speech/speech-setup).
    ...on(SPEECH_SETUP, async (req) => {
      let at = await sell.platformOwner(req, env, 'a speech setup is checked')
      if (at instanceof Response) return at
      let { speechOn } = await import('./speech.ts')
      let { upgrading } = await import('@yaks/workerd/socket')
      let { speechSetup } = await import('@yaks/speech/speech-setup')
      return speechSetup(req, {
        on: speechOn(env),
        open: upgrading({ request: 'speech setup' }),
        words: PLATFORM_WORDS,
      })
    }),
    // A space's model budget (@yaks/billing/budget-door, T-137556).
    ...on('/api/budget', (req) => owner.budget(req, env)),
    ...on(
      CONTRACTS,
      async (req) =>
        (await import('./support-contracts.ts')).supportDoor(req, env),
    ),
    ...on('/api/comp', (req) => owner.comp(req, env)),
    ...on('/api/plan', (req) => owner.plan(req, env)),
    ...on('/api/spaces', (req) => owner.freeSpaces(req, env)),
    ...on('/api/invite-credit', (req) => owner.inviteCredit(req, env)),
    // A page of ours in Cloudflare's browser, for the platform's test accounts
    // (@yaks/admin/browse-door, T-1637).
    ...on(
      [BROWSE, ADMIN_BROWSE],
      (req, path) => browse.fetch(req, env, path),
    ),
    // Shep's answers to support threads (support-door.ts).
    ...on(support.PATH, (req) => support.fetch(req, env)),
    ...on(
      '/api/feedback',
      async (req) =>
        (await import('./feedback.ts')).pageFeedback(req, env, dirOf()),
    ),
    // A support thread's screenshot, and its own page (feedback.ts), signed
    // in: the link the feedback tool answers with.
    ...on(
      '/support/*',
      async (req, path) =>
        /^\/support\/[^/]+\/screenshot\.jpg$/.test(path)
          ? (await import('./feedback.ts'))
            .pageScreenshot(req, env, dirOf(), path)
          : null,
    ),
    ...on(
      `${SUPPORT}/*`,
      async (req, path) =>
        (await import('./feedback.ts')).threadPage(req, env, dirOf(), path),
    ),
    // The tunnel a space has to a machine (tunnel.ts, T-39585), and what that
    // machine calls out through (machine-link.ts, T-3914).
    ...on('/api/tunnel', (req) => tunnel.fetch(req, env)),
    // The bare names the redirect host sends on (@yaks/redirect).
    ...on(
      '/api/redirects',
      async (req) => (await import('./domains.ts')).redirectList(env, req),
    ),
    ...on(
      [
        '/api/machine',
        '/api/machine/fetch',
        '/api/machine/sandbox',
        '/api/machine/export',
      ],
      async (req) => (await import('./machine-link.ts')).fetch(req, env),
    ),
    ...on(POSTER_SOURCE, (req) =>
      posterSource(
        req,
        r2RawObjects(env.BLOBS),
        env.SESSION_SECRET ? signer(env.SESSION_SECRET) : undefined,
      )),
    // The store mover's sweep (sweep.ts, D-45640): the owner's door onto every
    // store's rehearsal and wake.
    ...on(sweep.SWEEP_PATHS, (req) => sweep.fetch(req, env)),
    // What breaks in the platform's own pages (page-report.ts).
    ...on(REPORT_PATH, (req) => pageReport.answer(req, env)),
    ...on(INTERACTION_PATH, (req) => pageReport.interactions(req, env)),
    // A click on a home-page call to action (@yaks/visits/funnel-step), a home
    // page's visit, and typing in its box, counted by its script.
    ...on(funnel.CLICKED, (req) => funnel.clicked(req, stepping(env))),
    ...on(funnel.LOADED, (req) => funnel.loaded(req, stepping(env))),
    ...on(funnel.TYPED, (req) => funnel.typed(req, stepping(env))),
    ...on(funnel.PLAYED, (req) => funnel.played(req, stepping(env))),
    // A page's recording for replay (replays.ts).
    ...on(REPLAY, async (req) => (await import('./replays.ts')).door(req, env)),
    // The funnel as data for the box's admin_funnel tool (admin.ts).
    ...on(
      '/api/funnel',
      async (req) => (await import('./admin.ts')).funnelDoor(req, env),
    ),
    // Whether the Worker's secrets are set, their Stripe mode and which hold
    // one value, here and on the peer deployment (@yaks/admin/secret-check).
    ...on(
      '/api/secret-check',
      async (req) => (await import('./admin.ts')).secretDoor(req, env),
    ),
    ...on(
      '/api/secret-check/peer',
      async (req) => (await import('./admin.ts')).secretPeerDoor(req, env),
    ),
    ...on(
      '*',
      (req, path) =>
        connectorPath(path) || path.startsWith('/api/')
          ? bound(env.MCP, mcp, env).fetch(req)
          : null,
    ),
    // The one static token OpenAI's apps directory fetches to verify the
    // domain, served from a secret so the repo carries no token, and 404 when
    // unset.
    ...on(
      '/.well-known/openai-apps-challenge',
      () =>
        env.OPENAI_APPS_CHALLENGE == null ? lost(env) : new Response(
          env.OPENAI_APPS_CHALLENGE,
          { headers: { 'content-type': 'text/plain; charset=utf-8' } },
        ),
    ),
    // Crawlers, connection callbacks, a seller's connected account and the
    // catalog's logos.
    ...on('*', (req, path) =>
      seo(req, path, env, () =>
        publishedAddresses(
          directory(bound(env.DIRECTORY, dirPart.fetch, env), {
            copy: copyOf(env),
            time: env.CLOCK,
            public: true,
          }),
          env,
        ))),
    ...on('*', (req, path) => callback({ env, req, path, space: null })),
    ...on('*', (req, path) => sell.callback({ env, req, path, space: null })),
    ...on('*', (_req, path) => logoDoor(env, path)),
    ...on(
      '*',
      (req, path) => installFile(path) ? homeDoor(req, env) : null,
      'GET',
    ),
    // The apex's public pages are cached behind a separate entrypoint; only
    // these paths reach it, without credentials or unbounded query strings.
    ...on('*', async (req, path) => {
      if (!isListing(path)) return null
      let page = await site.forward(req, env, path)
      if (isHome(req, path, page)) funnel.step(env, 'home', req)
      return page
    }, 'GET'),
    ...on(INSTALL, (req) => install.answer(req, env, listed())),
    // A published app's own page (@yaks/gallery/app-page): read from the offers on every
    // visit, so an unpublished app's page is gone the moment it is. A listed
    // skill's (skill-page) and a publisher's (publisher-page) are too.
    ...on(
      `${PAGE}*`,
      (req, path) => appPage(req, env, path, listed()),
    ),
    ...on(
      `${SKILLS}*`,
      (req, path) => skillPage(req, env, path, listed()),
    ),
    ...on(
      `${PUBLISHER}*`,
      (req, path) => publisherPage(req, env, path, listed()),
    ),
    // The gallery's ticketed review stays on this uncached gateway.
    ...on(GALLERY_REVIEW, async (req, path) => {
      let { call } = await import('./tools.ts')
      return galleryReview(req, env, path, listed(), call)
    }),
    // The MCP tools called by hand (@yaks/connector/mcp-repl): a signed-in page
    // of the apex's own, the one origin `/mcp` takes a cookie from.
    ...on(MCP_REPL, async (req) => {
      let claims = await sessionReading(req, env, listed())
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
    }, 'GET'),
    // @yaks/ui's own guide, public like the site's style guide beside it.
    ...on(
      UI_GUIDE,
      async (req) => (await import('@yaks/site/ui-guide')).answer(req, env),
      'GET',
    ),
    // The platform admin's directory, signed in and uncached like the review.
    ...on('*', (req, path) => {
      if (!adminPath(path)) return null
      let c = clock()
      return c.counting(async () => {
        let admin = await c.time('page_modules', () => import('./admin.ts'))
        return timed((await admin.answer(req, env, path, listed(), c))!, c)
      })
    }),
    // A space's own address, its Operator (D-473).
    ...on('*', (req, path) => spaced(path) ? toApps(req) : null),
    ...on(
      '*',
      (req, path) =>
        site.statics(req, env, path, listed(), (req) => homeDoor(req, env)),
    ),
  ]
}

/** What the apex answers. */
export let answer = async (req: Request, env: Env): Promise<Response> =>
  await answering(routes(env), req) ?? lost(env)
