// The kernel's router (D-32318 §The meta-space): where a request goes, and
// nothing else. Each part of the kernel is a module exporting a plain
// `fetch(req, env)` — identity.ts, mcp.ts, directory.ts, apps.ts — and the
// router composes them by calling those handlers; a part split into its own
// Worker later is a service binding in env.ts and no change here. Every route
// runs inside one catch: a throw reaches the platform tracker — our code
// fell over, whatever app the URL named
// (T-33234, defects.ts `defect`) — and a soft page, so no failure goes unseen
// (D-32318 §Errors, V-32361). A door's deliberate no is not a failure and
// files nothing; it is logged and returned with its 4xx, in JSON at the
// connector and API doors and as a page elsewhere (unseen.ts `refusal`).
//
// It imports nothing only the runtime can load, so a test serves it under
// Deno over the in-memory platform (probe.ts `kernel`) exactly as the
// kernel's `./worker` facet (facets/kernel-worker.ts) hands it to the runtime.
//
// A write, or a request at a graph door, whose `Origin` names another
// address is refused before it is served (@yaks/platform/routes `admitted`),
// and asked before the router rewrites a custom domain's address, while the
// hostname the browser addressed is still there to compare.
//
// There is no heartbeat: every store owes its own wakes and arms its own
// Durable Object alarm for them (graph.ts, D-37562).
//
// The route table. Above every line of it sits what the platform owns
// (@yaks/platform/routes `platform`): the whole `/.well-known/` prefix on our own
// hostnames, because that is where a site grants authority over its own name
// and `<space>.yaks.app` is our name, not the space's. A customer's own
// domain is their name, so there the prefix is the app's, all of it:
//   yaks.app (and any dev host)
//     /                       the home page and its variants, pricing, help
//                             and the legal pages: the home app's (site.ts
//                             `HOME`), else ./public
//     /home/api/*             the home app's own doors (site.ts `HOME_API`),
//                             which its pencil uses
//     /login, /login/code     identity.ts: the email-code sign-in
//     /manage, /manage/*      apps.ts: a space's settings and the account
//     /updates, /<space>/*    apps.ts: a space's Operator (D-473), after the rest
//     /admin, /admin/*        admin.ts: the directory, for the platform admin
//     /invite                identity.ts: an invitation's one click (invite.ts)
//     /support/<thread>       feedback.ts: a support thread, signed in
//     /tv, /tv/*              screen.ts: a TV paired by a code, and the
//                             phone's page that pairs and unpairs it
//     /connect                identity.ts: sends a person to the dashboard's
//                             Agents page
//     /oauth/*                identity.ts: the OAuth 2.1 door for agents
//     /.well-known/oauth-*    identity.ts: the provider's metadata
//     /api/billing/*          billing.ts: checkout and the customer portal
//     /<via>/<door>           payment-doors.ts: what the payment provider
//                             config.ts `payments` lends as `via` heard at
//                             each door it lends (/stripe/webhook,
//                             /stripe/connect)
//     /<via>/webhook          operator-texts.ts: texts and calls to the
//                             Operator, for each phone phones.ts lends
//     /<via>/stream           @yaks/operator/operator-call-doors: a call's audio
//     /mcp, /api/*            mcp.ts (T-32329; a JSON 404 until then)
//     /robots.txt, /sitemap.xml, /llms.txt, /llms-full.txt,
//     /.well-known/security.txt
//                             seo.ts: the site said as a list, generated —
//                             answered directly by this router
//     anything else           ./public, else a soft 404
//   <space>.yaks.app          apps.ts, Git and connection hooks ahead of it, and
//                             one door of its own:
//     /_yaks/hooks/*          connections.ts: a service's webhooks
//     /_yaks, /_yaks/*        apps.ts: the dashboard's old addresses, moved
//                             to the apex
//     POST /deploy            drop.ts: a zip of files, or one index.html,
//                             dropped on the space's page — an app made or
//                             updated, by the member who dropped it
//     /                       the space's front page — its home app, served
//                             here; "nothing here" if it has none
//     POST /api/build         build-door.ts `forwarded`: the old builder
//                             door's line, said to the person's Operator as
//                             a request for a new app
//     /<app>                  302 to /<app>/, or to / when <app> is the front
//                             page, whose address is the bare hostname
//     /<app>/api/graph        the store's identity and who is asking, to a reader
//     /<app>/api/query        the filter grammar over the app's store
//     /<app>/api/vocab.json   every word the app's store speaks, as documents
//     /<app>/api/apply        a batch into the app's store (a writer)
//     /<app>/api/files/<p>    PUT one file into the app's blob store (a writer)
//     /<app>/<path>           the app's file at that path, a directory's index
//     anything else           the front page's own file, page or api door at
//                             that path: the space's apps own the first path
//                             segment, the front page answers what is left
import { FRIENDS_PANE } from '@yaks/friends/friends-pane'
import { PILOT_ROOT } from '@yaks/browser/managed-pilot'
import { compose, type WorkerFacet } from '@yaks/workerd/compose'
import { headed } from '@yaks/workerd/upgrade'
import { background, caught, defect } from '@yaks/workerd/defects'
import { gateway } from '@yaks/serving/gateway'
import { arriving } from '@yaks/serving/handover'
import { type Hostnames, hostnames } from '@yaks/serving/hostnames'
import { gateOf } from './gate.ts'
import * as apps from './apps.ts'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { copyOf } from '@yaks/directory/directory-copy'
import { anonymousPage } from '@yaks/identity/browser-cookie'
import { bound, type Env, type Inbound } from './env.ts'
import { lost, provisioning } from '@yaks/site/status-pages'
import { conversionOf, keep } from '@yaks/visits/platform-arrival'
import { badgeFollowed, isPage } from '@yaks/visits/view-point'
import {
  hostOf,
  previews,
  type Route,
  route,
  spaced,
  spaceDoor,
} from '@yaks/platform/routes'

// Where a request is, once `hosting` below has carried it to its address on
// our own zone.
let at = (req: Request, env: Env): Route =>
  route(hostOf(req, env), new URL(req.url).pathname, env)

let seen = (req: Request, env: Env, page: Response) => {
  let conversion = isPage(req, page) && conversionOf('view', req)
  if (conversion) {
    background(
      import('@yaks/visits/ads').then(({ told }) => told(env, conversion))
        .catch((error) => caught(error, { request: 'apex view conversion' })),
    )
  }
  let app = badgeFollowed(req, page)
  if (app) {
    background(
      import('@yaks/visits/funnel-step').then(({ step }) =>
        step(env, 'badge', req, { button: app })
      )
        .catch((error) => caught(error, { request: 'apex badge visit' })),
    )
  }
  return keep(req, page)
}

/** A space's bare dashboard has already passed the apex's reserved names
 * (`spaced`). It goes straight to the same apps binding as the other space
 * pages, without loading the apex's payment, phone and listing doors. */
export let atApex = async (req: Request, env: Env) => {
  let r = at(req, env)
  if (r.space != null) return null
  let atSpace = spaced(r.path)
  let dashboard = atSpace && 'view' in atSpace && atSpace.view == 'dashboard'
  let answer = dashboard
    ? await bound(env.APPS, apps.fetch, env).fetch(req)
    : await (await import('./apex.ts')).answer(req, env)
  if (dashboard && env.CF_VERSION_METADATA?.id) {
    let headers = new Headers(answer.headers)
    headers.append(
      'server-timing',
      `dashboard_version;desc="${env.CF_VERSION_METADATA.id}"`,
    )
    answer = headed(answer, headers)
  }
  return seen(req, env, answer)
}

/** A space's hostname, and nothing at the apex. */
export let atSpace = (req: Request, env: Env) => {
  let { space } = at(req, env)
  return space == null ? null : inSpace(req, env, space)
}

// A space's hostname: its previews, its drops, its hooks and its apps.
let inSpace = async (req: Request, env: Env, space: string) => {
  let asked = new URL(req.url).pathname
  if (
    space == 'checks' &&
    (asked == PILOT_ROOT || asked.startsWith(PILOT_ROOT + '/'))
  ) {
    return (await import('./managed-browser.ts')).pilotDoor(req, env)
  }
  if (previews(asked)) {
    return (await import('./preview.ts')).fetch(req, env)
  }
  // The one path on a space's hostname the kernel answers itself (drop.ts,
  // T-34230): a file dropped on the space's own page, which becomes an app.
  // POST only, so an app whose slug happens to be `deploy` still serves its
  // own pages at the same address.
  if (req.method == 'POST' && asked == '/deploy') {
    return (await import('./drop.ts')).fetch(req, env)
  }
  // Git and connection hooks belong to the space's hostname, ahead of
  // its apps and the home app's catch-all worker.
  if (spaceDoor(asked)) {
    let arrived = { env, req, path: asked, space }
    let mine = await (await import('./git_door.ts')).answer(arrived) ??
      await (await import('./connections.ts')).hook(arrived)
    if (mine) return mine
  }
  return bound(env.APPS, apps.fetch, env).fetch(req)
}

// The slice of a handler's context the letter door needs (`email` below).
export type Lent = { waitUntil: (work: Promise<unknown>) => void }

// What this Worker lends the hostname pipeline (@yaks/serving/hostnames).
let hosted = (env: Env): Hostnames<dirPart.Host> => ({
  env,
  // This lookup reads the host's route. An unfenced copy may supply it for a
  // write, which the gateway still dispatches once through the app's own door.
  domain: (req) => {
    let write = req.method != 'GET' && req.method != 'HEAD'
    let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: write || anonymousPage(req) ? copyOf(env) : undefined,
      currentFallback: write,
      time: env.CLOCK,
    })
    return (name) => dir.domain(name)
  },
  // An unattached name is only looked up, so a misconfigured one is heard.
  look: async (name, host) => {
    let { customOf, look } = await import('./domains.ts')
    if (host) return look(env, host)
    await customOf(env, name)
  },
  early: async (req, path) => {
    if (/^\/_operator-panel(?:\/|$)/.test(path)) {
      return (await import('./operator-panel.ts')).answerPanel(req, env)
    }
    if (path == FRIENDS_PANE) {
      return (await import('./friends-pane.ts')).answerFriendsPane(req, env)
    }
    return null
  },
  handoff: async (req) =>
    bound(env.IDENTITY, (await import('./apex.ts')).identity, env).fetch(req),
  arrive: (req, space) =>
    arriving(
      req,
      space,
      directory(bound(env.DIRECTORY, dirPart.fetch, env), { time: env.CLOCK }),
      env,
    ),
  guide: (req) => env.ASSETS.fetch(req),
  lost: () => lost(env),
  provisioning: (name, stage) => provisioning(name, stage, env),
})

export let wrap = (
  req: Request,
  env: Env,
  next: (req: Request) => Promise<Response>,
): Promise<Response> => gateway(req, gateOf(env), next, hostnames(hosted(env)))

// The third entry point, and the one no URL names: a letter (T-33684,
// T-33687). Email Routing's catch-all on the yaks.app zone points every
// address the specific rules did not claim at this Worker, and mail-arrivals.ts
// files it in the store its local part named.
//
// Three outcomes, and they are not interchangeable. A letter that lands is
// an entity in an app's store. An address that is nobody's is refused — a
// bounce the sender reads, since a drop is silence and silence is the one
// answer that cannot be corrected later. And a failure of ours is neither:
// it is written where every other break is, and the message is left
// unanswered so the sending server tries again — refusing there would turn
// our outage into somebody's lost mail.
//
// The log carries the recipient's domain and nothing else: not the local
// part, not the sender, never the body. A letter is somebody's, and the
// question this line answers is only which of our names people write to.
export let email = async (
  message: Inbound,
  env: Env,
  _ctx?: Lent,
): Promise<void> => {
  let { arrived, reading, Refused } = await import('./mail-arrivals.ts')
  try {
    await arrived(await reading(message, env), env)
  } catch (e) {
    if (!(e instanceof Refused)) {
      defect(e, { request: `EMAIL ${message.to.split('@').pop()}` })
      throw e
    }
    console.log(`yak: mail refused for ${message.to.split('@').pop()}`)
    await message.setReject(e.message)
  }
}

/** The kernel as a Worker's plugin gives it (@yaks/workerd `compose`): the
 * hostname pipeline around the apex's routes and a space's, and the letter
 * door. facets/kernel-worker.ts hands the runtime the same, loaded on the
 * first call. */
export let kernel: WorkerFacet = {
  wrap: (_options, env) => (req, next) => wrap(req, env as Env, next),
  routes: (_options, env) => [
    { method: '*', path: '*', handle: (req) => atApex(req, env as Env) },
    { method: '*', path: '*', handle: (req) => atSpace(req, env as Env) },
  ],
  email: (_options, env) => (message: Inbound, ctx: Lent) =>
    email(message, env as Env, ctx),
}

/** The kernel alone, served in process (probe.ts). */
export let handler = compose({ plugins: ['yak/kernel'] }, {
  'yak/kernel': kernel,
}).default
