import { childrenOf, lentStore } from './machine.ts'
import { gitLoan } from '@yaks/directory/directory-git'
import { meta } from './speaks.ts'
import { noStore } from '@yaks/workerd/cache'
import type { Given, Handed } from '@yaks/connector/app-command'
import { appRoleStanding } from './directory.ts'
import { releasesPrefix } from '@yaks/blob/file-root'
import { carried, fitted, unpacked } from '@yaks/visits/arrival'
import { browsersOf } from '@yaks/identity/attribution'
import {
  firstImport,
  poured,
  readBody,
  refuse as refusedOptions,
  waits,
  whoDoor,
  writeBytes,
  writeOptions,
} from '@yaks/api'
import {
  ADDRESS,
  API_AT,
  APP_WARM,
  appWarmAt,
  bearing,
  chatPath,
  dashboardPath,
  decodedPath,
  domainOf,
  hostOf,
  iconAt,
  iconVersion,
  MANIFEST,
  markVersion,
  MOUNT,
  paged as pagePath,
  QUERY_PASS,
  queryPath,
  shownRoot,
  SIGNIN_PAGE,
  signInAppAt,
  signInAt,
  styleGuideRead,
} from '@yaks/platform/routes'
import { serves, stamped } from '@yaks/identity/site-data'
import { BINARY } from '@yaks/vocab/wire'
import {
  anonymousPage,
  anonymousRead,
  copyOf,
  possiblePerson,
  regionalOf,
} from '@yaks/directory/directory-copy'
import type { Region } from '@yaks/serving/regional-route'
import { APP } from '@yaks/platform/link-preview'
// The app-serving part: `<space>.yaks.app/<app>/…` — the deploy seam's first
// hosted implementation (D-32318 §v1 sequencing). One fetch handler: it
// reads the hostname and path (@yaks/platform/routes), resolves the space and app through
// the directory part (directory.ts, in-process or across a binding), verifies
// the session (session.ts), and serves the app's files out of its blob store
// with the graph API for its (space, app) store beside them —
// `/api/{apply,query,me,graph}` mapped onto the Store object's doors, the store
// named from the route, never by the client. `PUT /api/files/<path>` stages a
// member's file for app_deploy, and
// `/api/blob` is the door for a page's own bytes — a photo a visitor picks —
// content-addressed into the same bucket and named by a row in the app's
// store (T-32677). An app's own Worker answers before the files do, where it
// deployed one (dispatch.ts `ran`, T-32778): the same `vouched` headers, a
// 404 from it falling back to the files, and `/api/` never its. It answers
// ahead of the `private` gate as well (T-34303) — an app with a worker is one
// whose gatekeeper is its own code, and `env.APP` is what that code writes
// with.
//
// A page's own breaks come back here too (T-32486), without the page asking:
// every HTML response is rewritten on its way out to carry the reporter
// script (public/report.js), every app response carries `Reporting-Endpoints`
// and `NEL` so the browser itself reports CSP violations, crashes,
// deprecations and network errors, and both land on `POST /api/report`, which
// writes the same `exception` entity a route that threw does, by the rules
// every page's report door keeps (@yaks/tracker/report `door`). Rate-limited
// per app: a page in a loop is a bug to see once, not a write flood. What the
// door refused on purpose never becomes one (@yaks/tracker/report `meant`): a
// signed-out visitor sent to sign in is the platform working.
import { type Host, url as hostUrl } from '@yaks/platform/host'
import {
  r2Objects,
  r2RawObjects,
  releasedBytes,
  releaseIndex,
} from '@yaks/platform/bucket'
import { generatedIconKey } from '@yaks/model/app-icon'
import {
  iconPath,
  installFile,
  isInstallPath,
} from '@yaks/serving/install-icons'
import { installOut, installVersion } from './installed-icons.ts'
import { splashAsked, splashPrefix } from '@yaks/serving/splash'
import { monogram } from '@yaks/dashboard/monogram'
import { reportAudience } from '@yaks/tracker/report-audience'
import { CHECK } from '@yaks/browser/checking'
import { forwarded, NOBODY, NOT_A_WRITER } from './build-door.ts'
import { asset as siteAsset, client } from './sheets.ts'
import { apiOut, assetUrl } from '@yaks/serving/asset-url'
import { cssUrls } from '@yaks/platform/css-urls'
import { appReferralLink, spaceReferralLink } from '@yaks/member/app-referral'
import {
  appPreview,
  mapped,
  MAPPED_PAGE_BYTES,
  mapPolicy,
  packedAssets,
  released,
  reported as reportPage,
  weavePage,
} from '@yaks/serving/hosted-page'
import {
  appFile,
  fileCache,
  moduleNamed,
  moduleServed,
  pageTag,
  reporting,
  unchanged,
} from '@yaks/serving/app-file'
export { folderMove } from '@yaks/serving/app-file'
import {
  addressed as pinnedAsset,
  assetPath,
  fingerprintPath,
  releaseId,
  SHA,
} from '@yaks/platform/versions'
import { type Assets, publicPath } from '@yaks/platform/fingerprint'
import { etagOf, otherThanAsset } from '@yaks/serving/asset-response'
import {
  assetRedirect,
  releaseAsset,
  releasedAlias,
  versionedAsset,
} from '@yaks/serving/release-asset'
import { assetsIn, keptAsset, servingIn } from '@yaks/release/release-files'
import * as files from './files.ts'
import * as fileRules from '@yaks/platform/file-rules'
import * as fence from '@yaks/serving/files'
import { readView, type ServingIndex } from '@yaks/platform/release-index'
import { prefixOf } from './files.ts'
import { appCopy } from './page-copy.ts'
import { copyHeaders, copyPage, type PageCopy } from '@yaks/serving/page-copy'
import { included, type ReadPartial } from '@yaks/serving/partials'
import { languageAt, LANGUAGES } from '@yaks/copy'
import { door as publicDoor, served as publicFile } from './public-files.ts'
import {
  appStore,
  type Directory,
  directory,
  storeName,
  url as urlOf,
} from './directory.ts'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import { goesOn } from '@yaks/store/trash-expiry'
import * as dirPart from './directory.ts'
import { ahead, ran } from './dispatch.ts'
import {
  granted,
  grantedStore,
  itsApp,
  type Visitor,
} from '@yaks/release/app-worker-grant'
import { bound, type Env } from './env.ts'
import { warmable, warmApp } from './app-warm.ts'
import { pilled, standing } from './gallery-row.ts'
import {
  addressed,
  bodyOf,
  holding,
  prefixed,
  rangedOpen,
  stage,
} from '@yaks/blob'
import { declarationOf } from './declaration.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { Pending } from '@yaks/api/log'
import { FILED, IDEMPOTENCY, REFUSED } from '@yaks/api/headers'
import { belowFloor, blobDoor, blobImageSource } from './uploads.ts'
import { sourceParam } from '@yaks/blob/blob-images'
import { OWNED, writeOwnerRefusal } from '@yaks/store/write-owner'
import { uploadRefusal } from '@yaks/blob/uploads'
import {
  passCookie,
  passesAfter,
  passesHeld,
  passesIn,
  passLink,
  passOpening,
  passRows,
  passToken,
  type Rows,
  type Standing,
  standings,
  uploadedWith,
  working,
} from '@yaks/member/pass-links'
import { instrumentEid } from '@yaks/platform/instrument'
import {
  batched,
  lined,
  lineOf,
  minted,
  receipt,
  resend,
} from '@yaks/store/page-wire'
import {
  binned,
  editor,
  invitedTo,
  joinable as joinPage,
  nothingHere,
  passEnded,
  spaceBinned,
  spaceIndex,
} from './pages.ts'
import { platformPath } from '@yaks/serving/home-router'
import { APP_SIDECAR_FOLD, HOME_APP, platformSpace } from '@yaks/platform/names'
import { covered } from '@yaks/serving/home-router'
import {
  browsing,
  newcomer,
  SESSION,
  sessionPerson,
  sessionReading,
  titling,
  type Who,
  whoIs,
} from './session.ts'
import { nobody, vouched } from '@yaks/platform/caller'
import { asking } from './asking.ts'
import { held as sessionHeld } from './browser-sessions.ts'
import { agentPage, companion, MARKDOWN_GUIDE } from '@yaks/serving/agent-page'
import {
  agentAnswer,
  agentBearer,
  agentCaller,
  agentDenied,
  appActs,
} from '@yaks/connector/app-agent'
import { inviteFriend, queried, queryFriends } from './page-graph.ts'
import { local } from './homes.ts'
import { dataAsset, webAsset, webPage } from './web.ts'
import {
  appApi,
  behind,
  door,
  indexes,
  kernels,
  last,
  rung,
  webPath,
} from '@yaks/serving/ladder'
import type { Scripts } from '@yaks/serving/page-script'
import {
  badged,
  hasBase,
  installStart,
  manifesting,
  paintedColors,
  paintedManifest,
  pinnedPage,
} from '@yaks/serving/woven'
import { json, MEMBER, SAYS, WAITING } from '@yaks/tracker/refused'
import { mint, minted as generated } from '@yaks/graph/identity'
import { Refused } from '@yaks/graph/errors'
import { mistaken } from '@yaks/tracker/mistake'
import { edits, mode, reads, writes } from '@yaks/member'
import { ACROSS } from '@yaks/store/door'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import {
  asked,
  data as edgeData,
  keep,
  shown,
  told,
  unkept,
} from './page-cache.ts'
import { SITE_CHECKED } from '@yaks/serving/kept-page'
import {
  type Alone,
  assetKept,
  browserImmutable,
  CLIENT,
  dataAtEdge,
  fixed,
  keepable,
  loadsAsset,
  moduleAt,
  NAMED_CLIENT,
  passed,
  publicRead,
  recordsUse,
  uploaded,
  versionedIcon,
  workerMaxAge,
} from '@yaks/serving/kept'
import { immutable } from '@yaks/platform/answers'
import { sessionCookie } from './browser-cookie.ts'
import { noted, serving } from './unseen.ts'
import { door as reportDoor, flood } from '@yaks/tracker/report'
import {
  appCodes,
  appReads,
  appStanding,
  writer,
} from '@yaks/member/app-authority'
import { FORM } from '@yaks/forms/routes'
import {
  background,
  caught,
  defect,
  failing,
  invocationKey,
  onFile,
  refusing,
} from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'
import { sharing } from '@yaks/workerd/shared'
import {
  atApp,
  barOf,
  crowded,
  due,
  onSample,
  revisited,
  unborn,
  used,
  type Visit,
  visitable,
  type Visiting,
  visiting,
  visitOf,
} from '@yaks/visits/visits'
import {
  offeredSource,
  ownOf,
  releaseFor,
  tellBorn,
  toldStores,
} from '@yaks/visits/visit-serving'
import { classed } from '@yaks/visits/visitor'
import { ledgerOf } from './visit.ts'
import { born } from './visit-birth.ts'
import { MOVED } from '@yaks/sync'
import { SOCKET_ATTEMPT, socketAttempt } from '@yaks/trace/browser'
import { full } from './usage.ts'
import { scheduleBy } from '@yaks/directory/used'
import { wake } from '@yaks/store/starting'
import { seen } from './views.ts'
import { refuse } from '@yaks/tools/arguments'
import type { PoolCtx } from './declared.ts'
import { CallError } from '@yaks/tools/errors'
import { routes as commandRoutes } from '@yaks/tools/routes'
import { commandIn, commandsIn, toolsOf, usedBy } from './app-command.ts'
import { appMcp, isDoor } from './app-mcp.ts'
import type { Reply } from '@yaks/connector/app-command'
import { type Limiter, source, tooMany, within } from '@yaks/workerd/rate'
import {
  bearerOf,
  sandboxed,
  stored,
  tokenOf,
  walled,
} from '@yaks/platform/installs'
import { lasting, paged, paging, type Reaches } from './page-token.ts'
import { opens, reaching } from '@yaks/store/attached'

let senders = { classed, own: bearing, check: CHECK }

let visitReads = { scope: invocationKey, hold: background }

// The runtime's streaming HTML rewriter, the slice this file asks for, so
// `deno check` reads the Worker without @cloudflare/workers-types (env.ts).
type Html = { html: boolean }
type Rewriter = {
  on(
    selector: string,
    handlers: {
      element(el: {
        getAttribute(name: string): string | null
        setAttribute(name: string, value: string): void
        remove(): void
        prepend(s: string, o: Html): void
        before(s: string, o: Html): void
        onEndTag(fn: (end: { before(s: string, o: Html): void }) => void): void
      }): void
    },
  ): Rewriter
  onDocument(
    handlers: { end(end: { append(s: string, o: Html): void }): void },
  ): Rewriter
  transform(res: Response): Response
}
declare let HTMLRewriter: { new (): Rewriter }

/** An app's platform door, within its /api/ prefix. */
export type Asked = {
  env: Env
  req: Request
  path: string
  space: Space
  app: App
  who: Who
  refuse: (what?: string) => Promise<Response>
  json: (status: number, code: string, says?: string) => Response
}

/** An app door, or null when the path belongs elsewhere. */
export type Answer = (
  asked: Asked,
) => Promise<Response | null> | Response | null

let lineMetadata = () => import('./app-texts.ts').then((m) => m.lineAnswer)

// The app's platform doors under its /api/ prefix, by the first segment of
// the path each owns, loaded when a request first reaches one so serving a
// page compiles none of them (T-148886). Each still answers null to a path of
// its segment it does not serve.
let DOORS = /* @__PURE__ */ new Map<string, () => Promise<Answer>>([
  ['drafts', async () => (await import('./draft-door.ts')).draftDoor],
  ['pay', async () => (await import('./sale-bindings.ts')).saleDoor],
  ['stats', async () => (await import('./views.ts')).stats],
  ['connections', async () => (await import('./connections.ts')).own],
  ['env', async () => (await import('./outbound.ts')).envDoor],
  ['fetch', async () => (await import('./outbound.ts')).fetchDoor],
  ['tunneled', async () => (await import('./tunnel.ts')).reach],
  ['documents', async () => (await import('./document-search.ts')).documents],
  ['pdf', async () => (await import('./document-search.ts')).pdf],
  ['ai', async () => (await import('./models.ts')).modelRun],
  ['speech', async () => {
    let [{ speechDoor }, { listenDoor }] = await Promise.all([
      import('./speech.ts'),
      import('./listen.ts'),
    ])
    return async (asked) => await listenDoor(asked) ?? await speechDoor(asked)
  }],
  ['rtc', async () => (await import('./rtc.ts')).voice],
  ['notices', async () => (await import('./notices.ts')).notices],
  ['operator', async () => {
    let [{ chat, record, send, tell }, { startPanel }] = await Promise.all([
      import('./app-operator.ts'),
      import('./operator-panel.ts'),
    ])
    return async (asked) =>
      await chat(asked) ?? await startPanel(asked) ?? await record(asked) ??
        await send(asked) ??
        await tell(asked)
  }],
  ['form', async () => (await import('./forms.ts')).forms],
  ['line', lineMetadata],
])
/** A visitor sending a form's file, at a store's API `path`: whole at
 * `/blob`, or in parts at the file's SHA-256 (@yaks/blob/routes). */
let formFile = (path: string, req: Request) =>
  (req.method == 'POST' || req.method == 'PUT') &&
  /^\/blob(?:\/[0-9a-f]{64}(?:\/\d+)?)?$/.test(path) &&
  new URL(req.url).searchParams.has('form')

// The form door's paths, whose forms are the app's own whoever asks.
let formPath = (path: string, req: Request) =>
  path.startsWith('/api/form/') ||
  path.startsWith('/api/') && formFile(path.slice('/api'.length), req)

// Whether the owner already let `person` in and an invitation waits for them
// to accept (invite.ts), which is what a refusal then tells them
// (@yaks/tracker/refused `WAITING`).
export let waiting = async (
  dir: Pick<ReturnType<typeof directory>, 'invite'>,
  space: Space,
  app: App,
  person: string,
  what: string,
) => {
  let [mine, all] = await Promise.all([
    dir.invite(app.eid, person),
    dir.invite(space.eid, person),
  ])
  let held = mine ?? all
  return held && (what == 'not_a_reader' || held.role != 'viewer')
}

/** What a signed-in person is told when an app refuses them: the click in
 * their letter if the owner already let them in, else who can let them in. */
export let refusedSaid = async (
  dir: Parameters<typeof waiting>[0],
  space: Space,
  app: App,
  person: string,
  what: string,
) => await waiting(dir, space, app, person, what) ? WAITING : MEMBER[what]

/** Whether a page asking who is looking (`/who`) hears that an invitation
 * waits for them: signed in, unable to write here, and let in by the owner,
 * so the page can say so before they type. */
export let invitedHere = async (
  dir: Parameters<typeof waiting>[0],
  space: Space,
  app: App,
  person: string | null,
  mayRead: boolean,
  mayPost: boolean,
) =>
  !!person && !mayPost &&
  !!await waiting(
    dir,
    space,
    app,
    person,
    mayRead ? 'not_a_writer' : 'not_a_reader',
  )

let joinable: typeof import('./join-eligibility.ts').joinable = async (
  ...asked
) => (await import('./join-eligibility.ts')).joinable(...asked)

/** The page for a signed-in person an app's pages are shut to: that their
 * invitation waits, if the owner let them in, else Join where the app's own
 * rows list them (join.ts), else that nothing is here. `at` is the app's
 * address as served, where its join door is. */
export let shut = async (
  env: Env,
  dir: Parameters<typeof waiting>[0] & Parameters<typeof joinable>[1],
  space: Space,
  app: App,
  who: { person: string; role: Role | null; guest?: boolean },
  at: string,
) => {
  if (await waiting(dir, space, app, who.person, 'not_a_reader')) {
    return invitedTo(app.title || app.slug, env)
  }
  let role = await joinable(env, dir, space, app, who)
  return role
    ? joinPage(
      { title: app.title || app.slug, role, action: `${at}api/join` },
      env,
    )
    : nothingHere(env)
}

// What an error's answer tells the page: the wait it asks for (a stopped
// store's), and that it is already on file, so the page's reporter
// (@yaks/tracker/page) files it no second time.
export let carrying = (error: unknown): Record<string, string> => {
  let wait = waits(error)
  return {
    ...wait == null ? {} : { 'retry-after': String(wait) },
    ...onFile(error) ? { [FILED]: '1' } : {},
  }
}

// A refusal, or a store's answer it relays, keeps its HTTP status through the
// page's error envelope, and the wait it asks for. A failure raised here is
// reported with the door's tags and thrown on, never answered as the page's
// mistake (defects.ts `refusing`).
let rejection = (
  error: unknown,
  tags: Record<string, string>,
  hint?: string,
) => {
  // Reported first, so the answer can say it is on file.
  let status = refusing(error, tags)
  return Response.json({
    error: {
      code: 'refused',
      message: hint ?? (error instanceof Error ? error.message : String(error)),
      ...(error instanceof Error ? { name: error.name } : {}),
      ...(error instanceof Error && 'partial' in error && error.partial === true
        ? { partial: true }
        : {}),
    },
  }, { status, headers: carrying(error) })
}

// A store's answer read as `read` reads it, or, where it refused, the answer
// itself to relay as it came: its status, and a stopped store's wait.
let readOr = <T>(read: (res: Response) => Promise<T>) =>
async (
  res: Response,
): Promise<{ read: T } | { failed: Response }> =>
  res.ok
    ? { read: await read(res) }
    : { failed: new Response(await res.text(), res) }

// What the page's own code got wrong, as the store refused it: a break in the
// app, filed here at its door because the page may catch the refusal. The page
// still hears the refusal as it always has. It names the release the page
// ran, which client.js sends (mistake.ts).
let mistake = async (
  req: Request,
  env: Env,
  space: Space,
  app: App,
  e: unknown,
  entrypoint: 'query' | 'apply',
) => {
  try {
    let reportKey: string | undefined
    await mistaken(req, e, entrypoint, {
      note: (report) => {
        reportKey = mint()
        return noted(report, {
          env,
          space,
          app,
          request: req,
          entrypoint,
          reportKey,
          index: 0,
        })
      },
    })
    return reportKey
  } catch (why) {
    caught(why, {
      request: `report ${entrypoint} failure`,
      space: space.slug,
      app: app.slug,
    })
  }
}

// The refusal a mistake was judged by, telling the page's reporter what came
// of it: on file under `key` (`FILED`), or nobody's break (`REFUSED`), such as
// a query typed into the console.
let judged = (answer: Response, key: string | false | undefined) => {
  if (key) {
    answer.headers.set('x-yak-repair', key)
    answer.headers.set(FILED, '1')
  } else if (answer.status < 500) answer.headers.set(REFUSED, '1')
  return answer
}

let nothingAt = (pathname: string, env: Env) =>
  appApi(pathname)
    ? json(404, 'not_found', 'no app at that address')
    : nothingHere(env)

// Where a refusal sends someone who has not signed in (@yaks/platform/routes `signInAt`).
// At the file door the page to return to is the request itself; at an `/api/`
// door — nowhere to return to — it is the Referer, and the request's own
// address when the browser sent none.

export let redirect = (to: string, status = 302) =>
  new Response(null, { status, headers: { location: to } })

// What a browser is told when every pass it holds has uploaded all it may.
let PASS_USED = 'This link has added all the files it may. ' +
  'Ask whoever shared it for a new one.'

// An app's own rows, read as the platform: what a pass says, and how many
// files a browser uploaded with one (@yaks/member/pass-links).
let appRows = (env: Env, space: Space, app: App): Rows => (q) =>
  metaOf(appStore(env.STORE, space, app, env)).query(q, { trusted: true })

// What this browser may still do with each pass it holds: its uploads left,
// counted by the files it uploaded with each (`attachment{pass}`, its
// instrument). A browser with no instrument has nothing to count by, so it
// uploads nothing.
let passStandings = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
): Promise<Standing[]> => {
  if (!who.passes?.length) return []
  let read = appRows(env, space, app)
  let via = who.via ? instrumentEid(who.via) : null
  return standings(
    await passRows(read, who.passes),
    who.passes,
    async (pass, most) =>
      via ? (await read(uploadedWith(pass, via, most))).length : most,
    Date.now(),
  )
}

// An address the app has left, answered as the move it was. Permanent, so a
// link someone holds heals itself — 301 for a read, 308 for everything else,
// because a 301 is retried as a GET and a page writing to its old `/api/apply`
// would land on the new one as a read (C-32574 item 4).
export let moved = (req: Request, to: string) =>
  new Response(null, {
    status: req.method == 'GET' || req.method == 'HEAD' ? 301 : 308,
    headers: { location: to },
  })

// One of the platform's own scripts, from its assets, asked the way the
// browser asked: its validators ride along, so a page that already holds the
// file is answered 304 and no bytes, where a bare request re-sent the whole
// file on every load.
let platformFile = (req: Request, env: Env, path: string) =>
  env.ASSETS.fetch(
    new Request(new URL(path, req.url), {
      method: req.method,
      headers: [...req.headers].filter(([name]) => name.startsWith('if-')),
    }),
  )

// The store client under a name of its bytes (assets.ts), which never
// changes under it, so the browser keeps it. A page held from before a deploy
// names one this deploy no longer holds, and is sent to the client it has.
let namedClient = async (req: Request, env: Env, path: string) => {
  let file = await platformFile(req, env, `/_yak/_${path.slice(1)}`)
  if (file.status == 404) {
    await file.body?.cancel()
    return new Response(null, {
      status: 302,
      headers: { location: 'client.js' },
    })
  }
  let headers = new Headers(file.headers)
  headers.set('cache-control', immutable['cache-control'])
  return new Response(file.body, { status: file.status, headers })
}

// Pages revalidate to follow the live release and the visitor's standing.
export let keeping = fileCache

let sharedFiles = (app: App) => reads(mode(app.access), null) && !sandboxed(app)

// Icons named by their inputs can stay in the browser across page swaps.
// Unversioned requests and addresses from an earlier release revalidate.
// The release file an icon is drawn from: its icon.png, or else its icon.svg,
// which Files draws at icon.png (files.ts `icon`) and tags with the SVG's own
// version.
let iconFile = async (env: Env, app: App) => {
  let assets: Assets = await releaseAssets(env, app.source)
  return assets['icon.png'] ?? assets['icon.svg']
}

let iconArt = async (env: Env, app: App) => (await iconFile(env, app))?.sha

export let iconAddress = async (
  env: Env,
  space: Space,
  app: App,
  mount: string,
) => iconAt(mount, app, space, await iconArt(env, app))

// The version an icon's address names, so a browser may keep it: the list's
// mark (`display`, @yaks/platform/routes `appMark`) or the home screen's icon
// (`iconAt`). None for a mark the app has nothing to name by yet.
let iconNamed = async (
  env: Env,
  space: Space,
  app: App,
  display: boolean,
) =>
  display
    ? app.version && !app.source ? null : markVersion(app)
    : iconVersion(app, space, await iconArt(env, app))

let iconCaching = async (
  req: Request,
  env: Env,
  space: Space,
  app: App,
) => {
  let q = new URL(req.url).searchParams
  let display = q.has('display')
  let version = await iconNamed(env, space, app, display)
  return version && q.get('v') == version
    ? display || app.access != 'public'
      ? browserImmutable
      : immutable['cache-control']
    : keeping(app)
}

// What an image load of the icon names: whether its address names the
// current version (or there is none to name yet), where it is named, and,
// for a worker handing over the release's own icon (its icon.png, or its
// icon.svg drawn), that file's tag and how long it is kept.
let iconAsked = async (req: Request, env: Env, space: Space, app: App) => {
  let q = new URL(req.url).searchParams
  let display = q.has('display')
  let version = await iconNamed(env, space, app, display)
  let own = await iconFile(env, app)
  return {
    named: version == null || q.get('v') == version,
    at: (mount: string) =>
      `${mount}icon.png?${display ? 'display&' : ''}v=${
        encodeURIComponent(version ?? '')
      }`,
    etag: own ? etagOf(own.original.slice(0, 24)) : null,
    cache: await iconCaching(req, env, space, app),
  }
}

// The tag for a page: a hash of the document as sent, never of the bytes it
// was woven from. A page is its bytes plus what the platform weaves in at this
// mount (its base, its release's asset addresses, the app's colours, the
// platform's own tags), and any of those can move while the bytes stay put.
// Hashing what is sent is what keeps a refresh from being told it already
// holds a page it does not.
// The two addresses the kernel answers for an app that wrote neither file
// (T-34493), so the links @yaks/serving/woven `pinned` wove in are never
// dead. Both are the fallback and nothing more: an app with its own `icon.png`
// or its own `manifest.webmanifest` is served that, and one with an icon.svg
// is served its drawing (files.ts `icon`), because this is only reached where
// the files door had nothing.
//
// Apps without a release icon wear their generated artwork. While it is
// pending, lists wear an app monogram and installers wear the platform tile.
export let unwritten = async (
  req: Request,
  env: Env,
  space: Space,
  app: App,
  path: string,
  at: string,
  retry = false,
  publicWorker = false,
) => {
  if (path == '/icon.png') {
    let display = new URL(req.url).searchParams.has('display')
    let cache = await iconCaching(req, env, space, app)
    let drawn = app.generatedIcon && await r2RawObjects(env.BLOBS).open(
      generatedIconKey(space, app),
    )
    if (drawn) {
      let etag = etagOf(drawn.version)
      let headers = {
        'content-type': 'image/png',
        'cache-control': retry ? 'no-store' : cache,
        etag,
      }
      if (unchanged(req, etag)) {
        return new Response(null, { status: 304, headers })
      }
      return new Response(req.method == 'HEAD' ? null : await drawn.read(), {
        headers: {
          ...headers,
          'content-length': String(drawn.size),
        },
      })
    }
    if (app.generatedIcon) {
      caught(new Error('Generated app icon is missing'), {
        request: 'app icon',
        app: app.eid,
      })
    }
    if (display) {
      return new Response(
        req.method == 'HEAD' ? null : monogram(app.title || app.slug, app.eid),
        {
          headers: {
            'content-type': 'image/svg+xml',
            'cache-control': retry || app.generatedIcon ? 'no-store' : cache,
          },
        },
      )
    }
    let tile = await env.ASSETS.fetch(
      new Request(new URL('/connector-512.png', req.url), {
        method: req.method,
      }),
    )
    if (!tile.ok) return null
    return new Response(tile.body, {
      headers: {
        'content-type': 'image/png',
        'cache-control': retry || app.generatedIcon ? 'no-store' : cache,
      },
    })
  }
  if (path != `/${MANIFEST}`) return null
  let icon = await iconAddress(env, space, app, at)
  let painted = paintedColors(new URL(req.url))
  let name = publicWorker
    ? { slug: app.slug, theme: app.theme, splash: app.splash }
    : app
  return new Response(
    req.method == 'HEAD'
      ? null
      : JSON.stringify(manifesting(name, at, icon, painted), null, 2),
    {
      headers: {
        'content-type': 'application/manifest+json',
        'cache-control': keeping(app),
      },
    },
  )
}

// A worker can open its storefront while keeping its files private.
let storefront = async (
  start: Request,
  env: Env,
  space: Space,
  app: App,
  who: Who,
) => {
  let page = await ran(env, space, app, start, who)
  await page?.body?.cancel()
  return page?.status == 200 &&
    !!page.headers.get('content-type')?.startsWith('text/html')
}

// A folder asked for without its slash, sent to it: the location is relative,
// so it holds at any mount, and the query goes with it.
// The platform's scripts a page wears as the files door hands it: none when
// an app's worker asked for it, since what the worker answers is woven on its
// way out (`reported`), and the browser would run each script twice.
// Otherwise its badge is @yaks/serving/woven `badgeOf` and its bar `barOf`.
export let worn = (
  req: Request,
  space: Space,
  app: App,
  env: Host,
  who: Who,
): Scripts | null => bearing(req) ? null : wearing(req, space, app, env, who)

// What every page the door serves this caller wears. The release listener's
// and the pencil's doors are the app's own `api/` under its mount, unless the
// router said they are elsewhere for this browser (@yaks/platform/routes
// `API_AT`).
export let wearing = (
  req: Request,
  space: Space,
  app: App,
  env: Host,
  who: Who,
): Scripts => {
  let api = req.headers.get(API_AT)
  return {
    ...seenBadge(badged(space, app, env, req.headers.get(ADDRESS)), who),
    ...cornerOf(space, app, env, who),
    ...api ? { api } : {},
    bar: barOf(env, app, who),
  }
}

// Where someone who has not signed in is sent: the app's own sign-in page
// (@yaks/identity/signin-page), under the address the browser asked, to hand
// them back to that address. An `api/` door has nowhere to hand them back to,
// so it names the page that asked (`referred`, the Referer).
let appSignIn = (req: Request, env: Env, app: App, referred = false) => {
  let root = shownRoot(
    req,
    req.headers.get(MOUNT) ?? (app.home ? '/' : `/${app.slug}/`),
  )
  let from = (referred ? req.headers.get('referer') : null) ||
    req.headers.get(ADDRESS) || req.url
  return appReferralLink(
    signInAppAt(root, env, from),
    app.eid,
    hostUrl(env),
  )
}

/** The "Made with yaks.app" badge is for a visitor who is not signed in;
 * a person signed in has yaks.app's side-car, or nothing there. A preview's
 * badge, saying the page is not the site it resembles, stays for everyone. */
export let seenBadge = <B extends { badge: string | null; preview?: string }>(
  b: B,
  who: Pick<Who, 'person'>,
): B => who.person && !b.preview ? { ...b, badge: null } : b

let editsCopy = (who: Who) =>
  !!who.person && writes(who.role) && !who.visit && !who.appToken &&
  !who.service && !who.customer

/** The chat address for a pencil that can release or propose page wording. */
export let editOf = (space: Space, app: App, env: Host, who: Who) =>
  editsCopy(who) && !sandboxed(app)
    ? `${hostUrl(env, chatPath(space.slug))}?app=${
      encodeURIComponent(app.slug)
    }`
    : null

let sidecarOf = (who: Who) =>
  who.session && !who.render ? { person: who.person, sidecar: who.sidecar } : {}

/** The address the edit mode uses for the Operator and its app chat panel. */
export let cornerOf = (space: Space, app: App, env: Host, who: Who) => ({
  edit: editOf(space, app, env, who),
  propose: editsCopy(who) && !appCodes(who) && !sandboxed(app),
  chat: who.role && !who.visit && !who.appToken && !sandboxed(app)
    ? hostUrl(env, '/')
    : null,
  operator: space.operator,
  repair: !!who.role && !who.guest && !sandboxed(app),
  ...who.skin ? { skin: who.skin } : {},
  ...sidecarOf(who),
})

/** What the corner of the app at `at` offers the person `req`'s session
 * names (`cornerOf`), from one read of the directory, the read a page of it
 * makes: the site's sign-in check answers it for the home app, whose pages
 * are the same for everyone (site.ts `pencil`). */
export let cornerAt = async (
  req: Request,
  env: Env,
  target: (dir: Directory) => Promise<
    {
      space: { slug: string }
      app: { slug: string }
    } | null
  >,
) => {
  let none = {
    edit: null,
    propose: false,
    chat: null,
    operator: undefined,
    skin: undefined,
    person: null,
    sidecar: undefined,
  }
  let person = await sessionPerson(req, env)
  if (!person) return none
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    git: gitLoan(lentStore(env)),
    copy: copyOf(env),
    time: env.CLOCK,
  })
  let [page, session] = await Promise.all([
    target(dir).then((at) =>
      at && dir.page(at.space.slug, at.app.slug, person)
    ),
    sessionReading(req, env, dir),
  ])
  if (!page?.space || !page.app) {
    return session && !session.render && !session.space
      ? { ...none, person, sidecar: (await dir.panes(person)).sidecar }
      : none
  }
  let { space, app, role } = page
  let who = await whoIs(
    req,
    env,
    () => Promise.resolve(role ?? null),
    space.eid,
    dir,
  )
  let standing = await appRoleStanding(
    env,
    space,
    app,
    who.role,
    page.grants?.get(app.eid),
  )
  return cornerOf(space, app, env, {
    ...who,
    ...standing,
    skin: page.skin,
    sidecar: page.sidecar,
  })
}

/** Site shares a page drawn without a seat check among strangers. */
export let aloneOf = ({ person }: Pick<Who, 'person'>): Alone | null =>
  person ? null : 'stranger'

// A page served from a release compiled by a toolkit this platform has moved
// on from asks for that release to be made again as itself (@yaks/esbuild/compiler-toolkit,
// remake.ts), after the page is answered: a later page imports the shared
// modules the toolkit makes now. Asked once per release by a kernel
// deployment (its assets binding); an ask that failed is asked again by the
// next page, so a release is never left stale by one refused write (a Store
// still on the last deploy's code refuses the remake's words until it moves).
// When each source was asked, or Infinity once its ask is done: a value, never
// the asking's promise, which settles only in the request that made it
// (@yaks/fp `Scope`). A stale source is asked again after `ASKING`: the
// directory may have accepted the ask while still serving an older toolkit.
let remakes = new WeakMap<Env['ASSETS'], Map<string, number>>()
let ASKING = 60_000
export let refresh = (
  env: Env,
  space: Space,
  app: App,
): Promise<void> | undefined => {
  let source = app.source
  if (!source) return
  let refreshed = remakes.get(env.ASSETS) ?? new Map<string, number>()
  remakes.set(env.ASSETS, refreshed)
  let now = env.CLOCK?.now() ?? Date.now()
  if ((refreshed.get(source) ?? -Infinity) > now - ASKING) return
  // A refusal here is the platform's own write refused: every failure is ours.
  // Apart from the page's request: the ask is a directory write, and the
  // page neither waits on it nor reads its own directory lines again for it.
  let work = apart(async () => {
    let { stale } = await import('@yaks/release/stale')
    if (await stale(env, source)) {
      await (await import('./remake.ts')).ask(env, { app: app.eid, source })
    } else {
      refreshed.set(source, Infinity)
    }
  }).catch((e) => {
    refreshed.delete(source)
    defect(e, { request: 'toolkit refresh', space: space.slug, app: app.slug })
  })
  refreshed.set(source, now)
  for (let old of refreshed.keys()) {
    if (refreshed.size <= 512) break
    refreshed.delete(old)
  }
  background(work)
  return work
}

// Whether the app's files hold `path` — a file, or a folder to send it to —
// asked of the bucket without reading the bytes. The app's own 404.html is
// not a page at the address asked.
let held = async (env: Env, space: Space, app: App, path: string) => {
  let decoded = decodedPath(path)
  if (decoded == null || fileRules.inside(decoded)) return false
  let got = await files.fileBytes(
    env,
    app.eid,
    prefixOf(space, app),
    path,
    app.source ?? '',
    null,
    'HEAD',
  )
  await got.body?.cancel()
  return got.status != 404
}

let asset = (
  req: Request,
  env: Env,
  space: Space,
  app: App,
  who: Who,
  path: string,
  // Where this app is mounted for the browser that asked, which is what its
  // pages resolve their relative URLs against: `/<app>/`, or `/` when it is
  // the space's front page (T-33040). A sandboxed app's carries its page
  // token as its last segment (installed.ts), and `bare` is the same address
  // without it — what a manifest names, since a home screen keeps it.
  at: string,
  c: Clock,
  // The app's copy its page is filled with, read beside the page's bytes, or
  // null when it fills none (not a page, or a page its own worker asked for).
  copy: Promise<PageCopy | null> | null,
  bare = at,
  // A sandboxed app's page is woven these tags too: its storage (installed.ts
  // `stored`), asked for only once the file turns out to be a page.
  sandbox?: () => Promise<string>,
  openPage?: () => void,
) => {
  let prefix = prefixOf(space, app)
  let address = req.headers.get(ADDRESS) ?? req.url
  let partial = partialsFor(env, space, app)
  return appFile(req, path, at, c, {
    cache: keeping(app),
    fromWorker: bearing(req),
    module: (module) => files.door(env).fetch(new Request(moduleAt(module))),
    rooted: !!app.rooted,
    shared: sharedFiles(app),
    read: (name, range, method, asset) =>
      files.fileBytes(
        env,
        app.eid,
        prefix,
        name,
        app.source ?? '',
        range,
        method,
        asset,
      ),
    guide: {
      title: app.title || app.slug,
      address: new URL(at, address).href,
      read: partial,
    },
    missing: () => nothingHere(env),
    unwritten: (retry) => unwritten(req, env, space, app, path, bare, retry),
    links: () => pageLinksAt(env, app, at, address),
    manifest: (got) => paintedManifest(req, got, app),
    iconCache: () => iconCaching(req, env, space, app),
    refresh: () => {
      refresh(env, space, app)
    },
    weave: (original, base, tags, words) =>
      woven(
        env,
        original,
        at,
        bare,
        app,
        tags,
        worn(req, space, app, env, who),
        base,
        address,
        words,
        installVersion(app),
        app.source,
        bearing(req) ? undefined : partial,
        bearing(req) ? 'worker' : 'all',
      ),
    copy,
    sandbox,
    openPage,
  })
}

let fromAppGuide = (req: Request, path: string) =>
  !bearing(req) && styleGuideRead(req.method, path)

// The copy an app's pages are filled from: the copy.json of the files it
// serves, its release's, or in a preview its draft's (page-copy.ts). One that
// could not be read is reported, and the page is served as written.
export let copyFor = (
  env: Env,
  space: Space,
  app: App,
  req?: Request,
  at?: string,
) =>
  appCopy(env, app.eid, prefixOf(space, app), app.source ?? '', req, at).catch(
    (e) => {
      defect(e, { request: 'page copy', space: space.slug, app: app.slug })
      return null
    },
  )

let partials = new Map<string, string | null>()

export let partialsFor = (env: Env, space: Space, app: App): ReadPartial => {
  let prefix = prefixOf(space, app)
  return (path) =>
    files.ofRelease(
      partials,
      prefix,
      () => files.fileText(env, app.eid, prefix, app.source ?? '', path),
      `${prefix}/${path}`,
    ).catch((e) => {
      defect(e, { request: 'page partial', space: space.slug, app: app.slug })
      return null
    })
}

let pageWithPartials = (page: Response, read: ReadPartial) =>
  page.body && page.headers.get('content-type')?.startsWith('text/html')
    ? included(page, read)
    : page

let pageHost = (env: Env) => ({
  ...env,
  script: (name: string) => siteAsset(env, name),
  client,
  releaseAssets: (source?: string | null) => releaseAssets(env, source),
  pack: async (roots: string[], assets: Assets) =>
    (await import('@yaks/release/compiler')).pagePack(env, roots, assets),
  pageLinks: (
    source: string | null | undefined,
    at: string,
    address: string,
    assets?: Assets,
  ) => pageLinksAt(env, { source }, at, address, assets),
  failed: failing('page script'),
  share: sharing,
})

export let woven = (env: Env, ...args: Tail<Parameters<typeof weavePage>>) =>
  weavePage(pageHost(env), ...args)

export let reported = (
  env: Env,
  ...args: Tail<Parameters<typeof reportPage>>
) => reportPage(pageHost(env), ...args)

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest
  : never

let releaseAssets = (
  env: Env,
  source: string | null | undefined,
): Promise<Assets> =>
  releaseId(source)
    ? assetsIn(
      r2RawObjects(env.BLOBS),
      source!,
      releaseIndex(env),
      env.RELEASE_VIEWS?.get(source!),
    )
    : Promise.resolve({})

// The config a release was made with, read from its index.
let releaseServing = (env: Env, source: string) =>
  servingIn(
    r2RawObjects(env.BLOBS),
    source,
    releaseIndex(env),
    env.RELEASE_VIEWS?.get(source),
  )

export let pageLinksAt = async (
  env: Env,
  app: Pick<App, 'source'>,
  mount: string,
  address: string,
  assets?: Assets,
): Promise<fence.PageHref> => {
  let [serving, files] = await Promise.all([
    app.source ? releaseServing(env, app.source) : {} as fileRules.Serving,
    assets ??
      (app.source
        ? assetsIn(
          r2RawObjects(env.BLOBS),
          app.source,
          releaseIndex(env),
          env.RELEASE_VIEWS?.get(app.source),
        )
        : {}),
  ])
  return fence.pageHrefs(
    address,
    mount,
    serving.assets,
    (name) => Object.hasOwn(files, name),
  )
}

/** What an app's release says of the paths its worker is asked about
 * (@yaks/serving/files `workerFirst`): read only for an app with a worker,
 * from the index its release's files are read by. */
let declaredOf = async (env: Env, app: App) =>
  app.worker !== '' && releaseId(app.source)
    ? (await releaseServing(env, app.source!)).assets
    : undefined

let workerPage = async (
  env: Env,
  page: Response,
  app: App,
  at: string,
  bare: string,
  base: string,
  holds: (path: string) => boolean,
  assets: Assets,
) => {
  let held = await holding({ stream: page.body! }, MAPPED_PAGE_BYTES)
  if (!(held instanceof Uint8Array)) {
    return released(
      new Response(held.stream, page),
      at,
      bare,
      app.source,
      base,
      holds,
      assets,
      true,
    )
  }
  let original = new TextDecoder().decode(held)
  if (hasBase(original)) {
    let href: string | null = null
    await new HTMLRewriter().on('base[href]', {
      element: (el) => {
        href ??= el.getAttribute('href')
      },
    }).transform(new Response(original)).text()
    if (href == null || !URL.canParse(href, base)) {
      return new Response(held, page)
    }
    let resolved = new URL(href, base)
    if (resolved.origin != new URL(base).origin) {
      return new Response(held, page)
    }
    base = resolved.href
  }
  assets = await packedAssets(pageHost(env), original, at, bare, base, assets)
  let generated: string | undefined
  let html = mapped(
    original,
    at,
    bare,
    app.source,
    base,
    holds,
    assets,
    client(),
    (body) => generated = body,
  )
  let headers = new Headers(page.headers)
  await mapPolicy(headers, generated)
  headers.delete('content-length')
  headers.delete('etag')
  return released(
    new Response(html, {
      status: page.status,
      statusText: page.statusText,
      headers,
    }),
    at,
    bare,
    app.source,
    base,
    holds,
    assets,
  )
}

// What an app's worker answered, kept by the browser as a file page's loads
// are (T-3170). The worker writes its own addresses, so its page and its
// stylesheet are each read for the release's files they name, which move to
// the release's address, kept for good: a font or a picture the worker's page
// names is fetched once, not on every page. What it answers with a validator
// (its `env.FILES`' bytes carry one) is answered 304 when the browser
// already holds it, which the worker's own fetch of its files could not hear.
let kept = async (
  req: Request,
  env: Env,
  app: App,
  at: string,
  bare: string,
  page: Response,
) => {
  if (!['GET', 'HEAD'].includes(req.method) || page.status != 200) return page
  let type = page.headers.get('content-type') ?? ''
  let html = type.startsWith('text/html')
  let css = type.startsWith('text/css')
  let id = releaseId(app.source)
  let base = req.headers.get(ADDRESS) ?? req.url
  let [holds, assets] = id && (html || css) && page.body
    ? await Promise.all([
      files.holding(env, app.source!),
      releaseAssets(env, app.source),
    ]).catch((e) => {
      caught(e, { request: 'release files', app: app.eid })
      return [null, {}] as const
    })
    : [null, {}] as const
  if (html) {
    return holds
      ? workerPage(env, page, app, at, bare, base, holds, assets)
      : page
  }
  if (css && holds) {
    let sheet = cssUrls(
      await page.text(),
      (ref) => assetUrl(ref, at, bare, id!, platformPath, base, holds, assets),
    )
    let headers = new Headers(page.headers)
    headers.delete('content-length')
    headers.set('etag', await pageTag(sheet))
    page = new Response(sheet, { status: page.status, headers })
  }
  let etag = page.headers.get('etag')
  if (etag && unchanged(req, etag)) {
    await page.body?.cancel()
    let headers = new Headers()
    for (let name of ['cache-control', 'etag', 'vary', 'content-type']) {
      let value = page.headers.get(name)
      if (value) headers.set(name, value)
    }
    return new Response(null, { status: 304, headers })
  }
  return page
}

// Report a page's file that loads without reusable bytes, once per app and
// path while the isolate lives (T-3170).
let noticed = new Set<string>()
// One its answer says must not be kept (`no-store`, a picture whose consent
// can be taken back) is a decision, not a miss.
let mutable = (req: Request, app: App, page: Response) => {
  if (page.status != 200 || !loadsAsset(req)) return
  // A page answers whoever asks for it as a picture (a script sending an
  // image's headers): it is not a file, and is asked for again by design.
  if (page.headers.get('content-type')?.startsWith('text/html')) return
  let cache = page.headers.get('cache-control')
  if (assetKept(page.headers) || /no-store/i.test(cache ?? '')) return
  let path = new URL(req.url).pathname
  let key = `${app.eid} ${path}`
  if (noticed.has(key) || noticed.size > 1000) return
  noticed.add(key)
  // One bug per app: each of its files so loaded is an occurrence of it.
  defect(
    new Error('A page loads a file by an address the browser asks again'),
    { request: 'asset caching', app: app.eid, path, cache: cache ?? '' },
    { fault: `asset caching ${app.eid}` },
  )
}

// Reports per app per minute (@yaks/tracker/report `flood`): a page in a
// render loop that throws every frame must not write a thousand entities a
// second.
let over = flood(30)
let flooding = (space: Space, app: App) => over(`${space.eid}/${app.eid}`)

/** Whether a request reads one of the app's files by its address: an upload
 * (`/api/blob/<sha>` or `/api/blob/<sha>/<representation>`), a release's
 * asset (`/api/assets/<release>/<path>`), a platform module its pages
 * import (@yaks/serving/kept `fixed`) or an image of its splash, which an
 * iPhone asks for a few dozen of at once. Bytes, not the app's data. */
let fileRead = (req: Request, path: string) =>
  (req.method == 'GET' || req.method == 'HEAD') &&
  (path.startsWith('/api/blob/')
    ? !!addressed(path.slice('/api/blob/'.length))
    : fixed(path) || !!splashAsked(path.slice('/api'.length)))

/** Whether a request is one part of an upload in parts (`PUT
 * /api/blob/<sha>/<n>`, @yaks/blob/routes). A part goes to the bucket and
 * never to the store, and only after the upload's begin, which is counted,
 * said how many bytes it is. */
let partSent = (req: Request, path: string) =>
  req.method == 'PUT' && /^\/api\/blob\/[0-9a-f]{64}\/[1-9]\d*$/.test(path)

/** Whether the API door admits a request before any store traffic. Addressed
 * files are static reads, even when this stranger has exhausted API_RATE, and
 * an upload's parts are not counted: guests on one venue's Wi-Fi share one
 * address, and each photo is counted once, at its begin. */
export let apiAllowed = (
  req: Request,
  path: string,
  person: string | null,
  itself: boolean,
  limit: Limiter | undefined,
): Promise<boolean> =>
  itself || person || fileRead(req, path) || partSent(req, path)
    ? Promise.resolve(true)
    : within(limit, source(req), failing('rate limit'))

// What to call this person, for the store to write beside their rows: the
// write door's half of the vouch (session.ts `titling`), over this door's own
// directory. An app writing as itself (dispatch.ts `owning`, `env.APP`) is not
// a person, so the directory is not asked to name one — the store knows the
// app it holds and writes no person row for it (graph.ts `#vouching`).
export let named = (
  env: Env,
  who: Who,
  app?: App,
): Promise<Record<string, string>> => {
  if (app && itsApp(who, app)) return Promise.resolve({})
  if (who.title !== undefined) {
    return Promise.resolve<Record<string, string>>(
      who.title ? { 'x-yak-title': who.title } : {},
    )
  }
  return titling(
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
    }),
    who.person,
  )
}

// What a write answers, either way it was routed: the entities it touched, and
// the aliases the batch minted for the `$alias` names it was written with. One
// shape for both paths, so a caller never has to know which one ran.
type Wrote = { entities: string[]; aliases: Record<string, string> }

// The app's two acts, as one person: what a page does through the doors
// below, without a page. An app's own MCP tools are templates over exactly
// these (@yaks/tools/declared, T-32685), so a tool call goes the page's way — the
// app's `access` decides it, the vouched headers name the writer, the listing
// rule shapes the answer — and a refusal is the sentence a page would read.
// Anything a tool can do here, the person calling it could do on the page.
export let acting = (env: Env, space: Space, app: App, who: Who) => {
  let store = appStore(env.STORE, space, app, env)
  // Signed in and refused, it is the owner's to grant, so the sentence says
  // so; nobody reaches this door signed out, since the agent door has an
  // identity before it has a call (mcp.ts).
  let no = (what: string): never => {
    throw refuse('access', who.person ? MEMBER[what] : SAYS[what])
  }
  return {
    apply: async (mutation: unknown) => {
      if (!edits(mode(app.access), who.role)) no('not_a_writer')
      // A word this app uses lives in another app's store (T-32728), and
      // its store splits a bundle naming one the way the agent door does: the
      // borrowed word to its home, everything else there (graph.ts `#across`).
      let unread = 0
      let applied = await metaOf(store).apply(
        batched(mutation),
        { ...vouched(who), ...await named(env, who), [ACROSS]: '1' },
        { unread: (rows) => unread += rows },
      )
      return {
        entities: [...new Set(applied.map((b) => b.entity.eid))],
        aliases: minted(applied),
        ...unread && { unread },
      }
    },
    query: (line: string) => {
      if (!appReads(app.access, who)) no('not_a_reader')
      return queried(env, space, app, who, lined(line))
    },
    // An Operator attachment handed to the app: its bytes kept among the
    // app's uploads as the caller, the same write `POST ./api/blob` makes,
    // so the app's upload floor and what it accepts hold.
    file: async ({ attachment, name }: Given): Promise<Handed> => {
      let [{ attachmentStream }, uploads, { mimeOf }] = await Promise.all([
        import('./attachments.ts'),
        import('./uploads.ts'),
        import('@yaks/blob'),
      ])
      // An attachment is its person's, and only a member of the space has any:
      // a guest of one app, a visitor or a customer reaches none.
      if (!who.person || who.guest || who.visit || who.service) {
        throw refuse(
          'access',
          `Only a member of ${space.slug} hands an attachment to its apps.`,
        )
      }
      let denied = await uploads.belowFloor(env, space, app, who)
      if (denied) throw refuse('access', denied.message)
      let bytes = await attachmentStream(env, space, attachment, who)
      let called = name ?? `attachment-${attachment.slice(0, 12)}`
      let file = await uploads.uploaded(
        env,
        space,
        app,
        metaOf(store, { ...vouched(who), ...await named(env, who) }),
        bytes,
        {
          mime: mimeOf(called),
          name: called,
          accepts: await uploads.acceptsOf(env, space, app),
        },
      )
      return {
        url: `./api/blob/${file.path}`,
        sha: file.sha,
        name: file.name,
        type: file.mime,
        size: file.bytes,
      }
    },
  }
}

// These routes use the directory app and the caller's standing there.
let appDoor = async (
  asked: Asked,
  dir: ReturnType<typeof directory>,
  c: Clock,
  mount: string,
  worker: (req: Request) => Promise<Response | null>,
): Promise<Response | null> => {
  let { env, req, path, space, app, who, refuse, json } = asked
  let mayUse = appReads(app.access, who)
  if (path == '/feedback') {
    if (!mayUse || itsApp(who, app)) return refuse('not_a_reader')
    return (await import('./feedback.ts')).pageFeedback(req, env, dir, {
      person: who.person,
      app: { space, app },
    })
  }
  let fingerprint = fingerprintPath(path)
  if (fingerprint) {
    if (req.method != 'GET' && req.method != 'HEAD') {
      return json(405, 'method_not_allowed')
    }
    let decoded = fileRules.decoded(fingerprint.path)
    if (!decoded || fileRules.inside(decoded)) return json(404, 'no_such_file')
    let name = decoded.slice(1)
    let raw = r2RawObjects(env.BLOBS)
    let sha = fingerprint.sha
    let inRelease = async (source: string | null | undefined) => {
      let asset = releaseAsset(
        await releaseAssets(env, source),
        fingerprint.path,
      )
      // A module loads by its own name; no object holds its own address's.
      return asset?.sha == sha && !asset.module ? asset : null
    }
    let current = await inRelease(app.source)
    // A route this isolate remembered (@yaks/store/route-memory) can name
    // the release before one made elsewhere, and only what a release dropped
    // is kept apart from it (release.ts `departed`): a file it added is in
    // the release the directory says is live.
    if (!current && app.remembered) {
      app = await dir.app(space, app.slug) ?? app
      current = await inRelease(app.source)
    }
    let cache = sharedFiles(app) ? immutable['cache-control'] : browserImmutable
    if (current?.public) return releasedBytes(req, env, current, cache)
    if (mayUse) {
      if (current) return releasedBytes(req, env, current, cache)
      let asset = await keptAsset(raw, releasesPrefix(space, app), name, sha)
      return asset && await dir.released(app, asset.source)
        ? releasedBytes(req, env, asset, cache)
        : json(404, 'no_such_file')
    }
    let offered = await inRelease(await offeredSource(dir, app, visitReads))
    if (offered) return releasedBytes(req, env, offered, cache)
    if (!current || app.worker === '') return refuse('not_a_reader')
    let url = new URL(req.url)
    url.pathname = url.pathname.slice(0, -`/api${path}`.length) +
      fingerprint.path
    let grant = new Headers(req.headers)
    for (
      let name of ['range', 'if-range', 'if-none-match', 'if-modified-since']
    ) {
      grant.delete(name)
    }
    let own = await c.time(
      'worker',
      () => worker(new Request(url, { method: req.method, headers: grant })),
    )
    if (own && own.status != 200 && own.status != 404) return own
    if (own?.status != 200) {
      await own?.body?.cancel()
      return refuse('not_a_reader')
    }
    let other = await otherThanAsset(
      own,
      current,
      () => raw.open(pinnedAsset(current.original)),
    )
    if (other) {
      await other.body?.cancel()
      // A worker may use this pathname for a response of its own.
      return new Response(null, {
        status: 302,
        headers: {
          location: `${mount}${fingerprint.path.slice(1)}${url.search}`,
          'cache-control': 'private, no-store',
        },
      })
    }
    return releasedBytes(req, env, current, cache)
  }
  let versioned = assetPath(path)
  if (versioned) {
    if (req.method != 'GET' && req.method != 'HEAD') {
      return json(405, 'method_not_allowed')
    }
    // A release's module asking for `./api/client.js` is sent back out to the
    // app's API. Where it is sent never changes for that address, so the
    // browser keeps the hop instead of asking again on every load.
    let out = apiOut(versioned.path)
    if (out) {
      return new Response(null, {
        status: 302,
        headers: {
          location: out + new URL(req.url).search,
          'cache-control': browserImmutable,
        },
      })
    }
    let source = releasesPrefix(space, app) + versioned.release
    // On a private app the worker is the gatekeeper (T-34303): a page it
    // serves to someone who may not read the app was woven these addresses,
    // and its files are the worker's to give or refuse at their own path, as
    // that page would have asked before its addresses were the release's.
    // The release a published app offers is anyone's, as installing it hands
    // it out (`offered`), so Site can keep it (@yaks/serving/kept
    // `keepable`). Every other release is its own people's, a stranger's
    // sample visit included, but for the files the live release's config
    // makes public (wrangler's `assets.public`), here as at their hashes: a
    // module that could not be named by its hash (it resolves paths as it
    // runs) is loaded only here, and has no hash's entry to say so.
    let open = async () => {
      let name = fileRules.decoded(versioned.path)?.slice(1)
      return source == app.source && !!name &&
        publicPath(await releaseServing(env, source), name)
    }
    if (
      !mayUse && source != await offeredSource(dir, app, visitReads) &&
      !await open()
    ) {
      let url = new URL(req.url)
      url.pathname = url.pathname.slice(0, -`/api${path}`.length) +
        versioned.path
      let own = await c.time('worker', () => worker(new Request(url, req)))
      // What the worker gives of the live release is that release's file,
      // so the browser keeps it, privately: the worker decides who may.
      if (own?.status == 200 && source == app.source) {
        let headers = new Headers(own.headers)
        headers.set('cache-control', browserImmutable)
        let etag = own.headers.get('etag')
        if (etag && unchanged(req, etag)) {
          await own.body?.cancel()
          headers.delete('content-length')
          return new Response(null, { status: 304, headers })
        }
        return new Response(own.body, { status: 200, headers })
      }
      if (own && own.status != 404) return own
      await own?.body?.cancel()
      return refuse('not_a_reader')
    }
    if (mayUse && source != app.source && !await dir.released(app, source)) {
      return json(404, 'no_such_file')
    }
    let asked = new URL(req.headers.get(ADDRESS) ?? req.url).pathname
    let mount = asked.slice(0, asked.indexOf('/api/assets/') + 1)
    return versionedAsset(
      req,
      source,
      versioned.path,
      c,
      mount,
      (path, range, method) =>
        files.fileBytes(env, app.eid, source, path, source, range, method),
      sharedFiles(app) ? immutable['cache-control'] : browserImmutable,
    )
  }
  // An image of the app's splash (@yaks/serving/splash), named by its set's
  // key it was drawn from. It carries the app's icon and uses its access.
  let splash = splashAsked(path)
  if (splash) {
    if (!mayUse) return refuse('not_a_reader')
    if (req.method != 'GET' && req.method != 'HEAD') {
      return json(405, 'method_not_allowed')
    }
    let object = await r2RawObjects(env.BLOBS).open(
      `${splashPrefix(space, app)}${splash.key}/${splash.name}.png`,
    )
    if (!object) return json(404, 'no_such_file')
    return rangedOpen(object, req, {
      'content-type': 'image/png',
      'cache-control': sharedFiles(app)
        ? immutable['cache-control']
        : browserImmutable,
      etag: etagOf(splash.key),
    })
  }
  if (path == '/release') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!mayUse && !app.published) return refuse('not_a_reader')
    let value = new URL(req.url).searchParams.get('version')
    let version = value == null || !/^[0-9]+$/.test(value) ? NaN : Number(value)
    if (!Number.isSafeInteger(version)) return json(400, 'invalid_version')
    let { releaseStatus } = await import('./release-status.ts')
    let said = await releaseStatus(env, dir, app, version, !mayUse)
    if (!said) return json(404, 'no_such_release')
    let { version: live, reload } = said
    let hot = new URL(req.url).searchParams.get('hot') == '1'
    // The store client and the page scripts this deploy serves, each by the
    // name of its bytes, so a page that loaded older ones knows it is behind
    // (release-browser.js).
    let named = client()
    let scripts = hot
      ? await import('./page-script.ts').then(({ scriptsName }) =>
        scriptsName(env.ASSETS)
      )
      : null
    return Response.json(
      hot
        ? {
          ...said,
          ...named ? { client: named } : {},
          ...scripts ? { scripts } : {},
        }
        : { version: live, ...reload ? { reload } : {} },
      { headers: { 'cache-control': 'no-store' } },
    )
  }
  // A private app's customers reach the services it calls through its own
  // worker, which vouches for them (session.ts `customer`).
  if (path == '/service' || path.startsWith('/service/')) {
    if (
      !mayUse && !who.customer &&
      !(path == '/service/verify' && itsApp(who, app))
    ) {
      return refuse('not_a_reader')
    }
    let { serviceRoute } = await import('./service-api.ts')
    return serviceRoute(req, env, dir, { space, app }, who, path)
  }
  // `at` names a source outside the app (an MCP server, a connection, an app
  // service): the pool uses the person's grants and the connections the
  // app's space opened to this caller (declared.ts `grants`).
  let sourced = async () => {
    if (who.service) {
      throw new CallError('access', 'Sign in to use what you connected')
    }
    let { listCommands, runCommand } = await import('./declared.ts')
    let ctx: PoolCtx = {
      env,
      dir,
      person: who.person,
      app: { space, app, level: who.role },
    }
    return {
      list: (at: string) => listCommands(ctx, at),
      run: (at: string, name: string, args: Record<string, unknown>) =>
        runCommand(ctx, at, name, args),
    }
  }
  // Where an app sends the person using it to allow it what they connected:
  // their own connections page at the platform's address, which asks them
  // at its top, since the app's own address may not grant itself anything.
  // It names no hash: that page's hash is the address of a dialog.
  if (path == '/allow') {
    let to = new URL(hostUrl(env, '/manage/connections'))
    to.searchParams.set('grant', app.eid)
    to.searchParams.set(
      'at',
      new URL(req.url).searchParams.get('at') ?? 'mcp:',
    )
    return Response.redirect(to.href, 303)
  }
  // The app's own commands answer whoever the app lets in, and a command
  // declaring `floor: "person"` anyone signed in (app-command.ts `admits`):
  // the app opened that one to its customers. What a source outside the app
  // offers stays its readers'.
  let commander = { ...who, reads: mayUse }
  // Whether this caller may ask the command doors at all: one the app lets
  // in, or a person signed in where the app opened a command to them. Anyone
  // else is answered as an app with no such door would answer them.
  let opened = async () =>
    mayUse || !!who.person &&
      Object.values(await toolsOf(env, space, app))
        .some((tool) => tool.floor == 'person')
  if (
    (path == '/commands' || path == '/command') && !await opened()
  ) return refuse('not_a_reader')
  if (path == '/commands') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    let at = new URL(req.url).searchParams.get('at')
    if (at == null) {
      return Response.json(await commandsIn(env, space, app, commander))
    }
    if (!mayUse) return refuse('not_a_reader')
    try {
      return Response.json(await (await sourced()).list(at))
    } catch (e) {
      return rejection(e, {
        request: 'GET /api/commands',
        space: space.slug,
        app: app.slug,
      })
    }
  }
  if (path == '/command') {
    // A page reads what the command said; whether an Operator hears it as
    // outsiders' words (`heard`) is the Operator's alone.
    let said = ({ text, value }: Reply) => ({ text, value })
    let [route] = commandRoutes({
      command: async (name, args, at) => {
        let acts = appActs(req, at, acting(env, space, app, who))
        if (at == null) {
          return said(
            await commandIn(
              env,
              space,
              app,
              commander,
              name,
              args,
              acts,
            ),
          )
        }
        if (!mayUse) throw new CallError('access', MEMBER.not_a_reader)
        return await (await sourced()).run(at, name, args)
      },
    })
    return route.handle(req)
  }
  let mine = await platformDoor(asked)
  if (mine) return mine
  // Taking money (sell.ts, T-34525). A read door as far as this app is
  // concerned — it reads the products the cart names and writes nothing — so it
  // asks `mayUse` and not a writer's level: a public shop sells to a stranger,
  // which is what a shop is, and a private one sells to its members. It is
  // keyed on the app like the doors above, so a visit holds no level here: the
  // store a visit reads is a copy whose prices the visitor may have written.
  // The price comes off the app's own rows, never off the request, so what a
  // who can do here is buy what the seller put on the shelf at the price
  // the seller wrote.
  // Giving (sell.ts `giving`, T-3630) is a checkout too, under the same rule:
  // the fund comes off the app's own row and the amount is the donor's.
  // A buyer comes back where they bought: the app's root on the address they
  // asked, its own domain's where it has one (@yaks/platform/routes
  // `shownRoot`).
  let shown = () => shownRoot(req, mount)
  if (path == '/pay/give') {
    if (!mayUse) return refuse('not_a_reader')
    let params = new URL(req.url).searchParams
    if (req.method == 'GET' && params.has('payment')) {
      return (await import('./sell.ts')).giftStatus(env, space, app, params)
    }
    if (req.method == 'GET' && params.has('rates')) {
      return (await import('./sell.ts')).giftRates(env)
    }
    if (req.method == 'GET' && params.has('cents')) {
      return await (await import('./sell.ts')).covered(
        env,
        params.get('cents'),
        params.get('monthly') == 'true',
      )
    }
    if (
      req.method == 'GET' || req.method == 'HEAD' ||
      req.method == 'POST' &&
        req.headers.get('content-type')?.split(';')[0] ==
          'application/x-www-form-urlencoded'
    ) {
      return (await import('./sale-bindings.ts')).showGiving(asked, shown())
    }
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    return (await import('./sell.ts')).giving(env, {
      space,
      app: app.slug,
      root: shown().href,
      paymentDomain: shown().hostname,
      buyer: who.service?.person ?? who.person,
      via: who.via,
    }, await req.json().catch(() => null))
  }
  if (path == '/pay/fundraiser') {
    if (!mayUse) return refuse('not_a_reader')
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    return (await import('./sell.ts')).fundraising(env, {
      space,
      app,
      root: shown().href,
      paymentDomain: shown().hostname,
    }, await req.json().catch(() => null))
  }
  if (path == '/pay/checkout') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    if (!mayUse) return refuse('not_a_reader')
    let body = await req.json().catch(() => null)
    // How the buyer's browser first came: as the app's worker was handed it,
    // else as its cookie says, where the page asked itself.
    let came = unpacked(who.arrived) ?? carried(req, app.eid)
    return (await import('./sell.ts')).buying(
      env,
      {
        space,
        app: app.slug,
        root: shown().href,
        paymentDomain: shown().hostname,
        buyer: who.service?.person ?? who.person,
        via: who.via,
        source: who.service?.app ?? app.eid,
        merchant: who.person == app.eid,
        ...came ? { arrived: fitted(came) } : {},
      },
      body,
    )
  }
  if (path.startsWith('/files/')) {
    if (req.method != 'PUT') return json(405, 'method_not_allowed')
    // The file door is never widened (public/docs/sharing.md): a guest of
    // this app writes its data and never its bytes, whatever level the grant
    // gave them. An app takes a guest's rows and never a guest's deploy.
    //
    // Nor is a sandboxed app's (installed.ts): its API hears only its page
    // token, and that token is the page's — writing the app's code stays a
    // member's act through the tools, never something its own page does.
    if (!appCodes(who) || sandboxed(app)) return refuse()
    // Into the draft as app_files writes: a file the draft already holds as
    // sent is not sent again.
    let file = decodedPath(path.slice('/files/'.length))
    if (file == null) return nothingHere(env)
    try {
      let [{ drafted }, { draftHost }, { fullAt }] = await Promise.all([
        import('@yaks/release/draft-files'),
        import('./draft-files.ts'),
        import('./usage.ts'),
      ])
      // Streamed to the file's content address as it arrives, never held.
      let staged = await stage(
        prefixed(r2RawObjects(env.BLOBS), SHA),
        bodyOf(req),
      )
      let sent = [{
        path: file.replace(/^\/+/, ''),
        sha: staged.sha,
        size: staged.size,
      }]
      try {
        let stopped = await fullAt(env, space, sent)
        if (stopped) return json(413, 'space_full', stopped)
        await staged.keep()
      } finally {
        await staged.drop()
      }
      await drafted(draftHost(env), space, app, who, sent)
    } catch (e) {
      return rejection(e, {
        request: 'PUT /api/files',
        space: space.slug,
        app: app.slug,
      })
    }
    return Response.json({ ok: true, key: file })
  }
  if (path == '/copy') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!appReads(app.access, who)) return refuse('not_a_reader')
    let words = await copyFor(env, space, app, req, mount)
    return Response.json(words?.copy ?? {}, {
      headers: {
        'cache-control': 'private, no-cache',
        vary: 'Accept-Language, Cookie',
        'x-yak-copy-version': String(app.version ?? 0),
        ...copyHeaders(words),
      },
    })
  }
  if (path == '/copy/language') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    if (!appCodes(who) || sandboxed(app)) return refuse()
    try {
      let { addLanguage } = await import('./save.ts')
      return Response.json(
        await addLanguage(
          { env, dir, person: who.person!, clock: c },
          space,
          app,
          who,
          appStore(env.STORE, space, app, env),
          await req.json().catch(() => ({})) ?? {},
        ),
      )
    } catch (e) {
      return rejection(e, {
        request: 'POST /api/copy/language',
        space: space.slug,
        app: app.slug,
      })
    }
  }
  if (path == '/copy/suggest') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    if (!appReads(app.access, who) || sandboxed(app)) {
      return refuse('not_a_reader')
    }
    if (!req.headers.get('content-type')?.startsWith('application/json')) {
      return json(400, 'arguments', 'Send translation feedback as JSON.')
    }
    try {
      let sent = await req.json().catch(() => null)
      let { suggested } = await import('./save.ts')
      return Response.json(
        await suggested(
          { env, dir, person: who.person ?? '', clock: c },
          space,
          app,
          who,
          appStore(env.STORE, space, app, env),
          req,
          sent ?? {},
        ),
      )
    } catch (e) {
      return rejection(e, {
        request: 'POST /api/copy/suggest',
        space: space.slug,
        app: app.slug,
      })
    }
  }
  // The note edit mode shows with a person's changes, drafted for them.
  if (path == '/copy/note') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    if (!editsCopy(who) || sandboxed(app)) return refuse()
    try {
      let [{ edited }, { copyNote }, { copies }] = await Promise.all([
        import('@yaks/copy'),
        import('@yaks/release/copy-files'),
        import('./copy-files.ts'),
      ])
      let edit = edited(await req.json().catch(() => null))
      if (!edit) {
        return json(400, 'arguments', 'Send each change’s before and after.')
      }
      return Response.json({ note: await copyNote(copies(env), space, edit) })
    } catch (e) {
      return rejection(e, {
        request: 'POST /api/copy/note',
        space: space.slug,
        app: app.slug,
      })
    }
  }
  // Save sets the drafted snippets in copy.json. A content editor submits
  // the resulting files for review. A code editor can release them and undo
  // a release through the same authority as the file door.
  if (path == '/save' || path == '/save/undo') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    let direct = appCodes(who)
    if (!editsCopy(who) || sandboxed(app) || path == '/save/undo' && !direct) {
      return refuse()
    }
    try {
      let sent = await req.json().catch(() => ({})) as {
        copy?: unknown
        message?: unknown
        version?: unknown
        locale?: unknown
        source?: unknown
        propose?: unknown
        role?: unknown
      }
      let { proposedCopy, saved, snippets, undone } = await import('./save.ts')
      let ctx = { env, dir, person: who.person!, clock: c }
      if (path == '/save' && (!direct || sent?.propose === true)) {
        return Response.json(
          await proposedCopy(
            ctx,
            space,
            app,
            who,
            snippets(sent?.copy),
            sent?.message,
            sent,
          ),
        )
      }
      let store = appStore(env.STORE, space, app, env)
      return Response.json(
        path == '/save'
          ? await saved(
            ctx,
            space,
            app,
            who,
            store,
            snippets(sent?.copy),
            sent?.message,
            sent,
          )
          : await undone(ctx, space, app, who, store, sent?.version),
      )
    } catch (e) {
      let request = `POST /api${path}`
      let answer = rejection(e, { request, space: space.slug, app: app.slug })
      if (e instanceof (await import('./save.ts')).MalformedCopy) {
        let reportKey = mint()
        await noted({ request, message: e.summary, mirror: false }, {
          env,
          space,
          app,
          request: req,
          entrypoint: 'save',
          reportKey,
          index: 0,
        })
        answer.headers.set('x-yak-repair', reportKey)
        answer.headers.set(FILED, '1')
      }
      return answer
    }
  }
  // Publishing a file to anyone (public-files.ts) is the same member's act as
  // writing the app's files, and listing them is too: what this app put on
  // the public web is its members' business.
  if (path == '/public' || path.startsWith('/public/')) {
    if (!appCodes(who) || sandboxed(app)) return refuse()
    return await publicDoor(
      { req, env, dir, space, app, at: mount },
      path.slice('/public'.length),
    )
  }
  return null
}

/** The app's platform door under its /api/ prefix that `path` names (its
 * models, speech, voice and the rest of `DOORS`), or null where none does:
 * the released app's, and a preview link's for the doors it serves
 * (@yaks/platform/preview `PLATFORM_DOORS`). */
export let platformDoor = async (asked: Asked) => {
  let door = DOORS.get(asked.path.split('/')[1])
  return door ? await (await door())(asked) : null
}

/** A preview link's ask of one of the app's platform doors, as `who`. */
export let previewDoor = (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  app: App,
  path: string,
  who: Who,
) => platformDoor(apiAsk(req, env, dir, space, app, path, who))

let apiAsk = (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  app: App,
  path: string,
  who: Who,
): Asked => ({
  req,
  env,
  path,
  space,
  app,
  who,
  json,
  refuse: async (what = 'not_a_writer') =>
    who.person
      ? json(403, what, await refusedSaid(dir, space, app, who.person, what))
      : json(
        401,
        what,
        SAYS[what],
        appSignIn(req, env, app, true),
      ),
})

let api = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  served: { app: App; who: Who },
  source: { app: App; who: Who },
  path: string,
  c: Clock,
  mount: string,
  friendPage: boolean,
  visitor: Request,
  first?: FirstWrite,
) =>
  await appDoor(
    apiAsk(req, env, dir, space, source.app, path, source.who),
    dir,
    c,
    mount,
    // A rewritten asset path can still be the worker's own route, served
    // just as if the browser requested it directly.
    (request) => ran(env, space, served.app, request, served.who),
  ) ??
    await storeApi(
      req,
      env,
      dir,
      space,
      served.app,
      path,
      served.who,
      c,
      mount,
      friendPage,
      visitor,
      first,
    )

let pageVouch = async (
  { req, env, space, app, who }: Asked,
  dir: Directory,
  c: Clock,
  lenses: boolean,
) => {
  let headers = vouched(who)
  if (lenses && app.lenses) {
    try {
      Object.assign(
        headers,
        await c.time(
          'speaks',
          async () =>
            (await import('./lenses.ts')).pageSpeaks(
              req,
              dir,
              r2Objects(env.BLOBS),
              space,
              app,
              (await import('./vocab.ts')).appDoc,
            ),
        ),
      )
    } catch (e) {
      return rejection(e, {
        request: 'page vocabulary',
        space: space.slug,
        app: app.slug,
      })
    }
  }
  return headers
}

let queryStore = async (
  ask: Asked,
  dir: Directory,
  c: Clock,
  friendPage: boolean,
) => {
  let { req, env, space, app, who } = ask
  let headers = await pageVouch(ask, dir, c, true)
  if (headers instanceof Response) return headers
  if (!appReads(app.access, who)) return ask.refuse('not_a_reader')
  // The page writes its filter as the query string itself, or escaped once
  // as `?q=`, and either way in the page's grammar (`id=`, `limit=`), which
  // @yaks/store/page-wire `lineOf` turns into the Store's line. The ask
  // then carries the listing's own screen (listing.ts `asking`), so what a
  // count counts is what a list lists.
  let line: string | null = null
  try {
    let url = new URL(req.url)
    line = lineOf(url)
    if (line == null) throw new Refused('/query needs a query: ?q=…')
    let friends = await queryFriends(
      dir,
      app,
      friendPage ? who.person : null,
      line,
    )
    if (friends) return friends
    let live = url.searchParams.get('live') == '1'
    if (noStore(req)) headers['cache-control'] = 'no-store'
    return Response.json(
      await queried(env, space, app, who, line, live, headers, req.signal),
    )
  } catch (e) {
    if (req.signal.aborted && e === req.signal.reason) throw e
    // A missing query is a request error at this door. Once a line is
    // present, the Store can identify a query that fails against the app.
    let key = line != null && await mistake(req, env, space, app, e, 'query')
    let { queryRefusal } = await import('@yaks/store/query-refusal')
    let answer = rejection(
      e,
      { request: 'GET /api/query', space: space.slug, app: app.slug },
      (await queryRefusal(e, line ?? '', `${space.slug}/${app.slug}`, true))
        ?.message,
    )
    return judged(answer, key)
  }
}

type FirstWrite = (req: Request) => Promise<Visit | null>

// The graph and its uploaded files use the store and standing of the visit.
export let storeApi = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  app: App,
  path: string,
  who: Who,
  c: Clock,
  mount: string,
  friendPage = false,
  visitor = req,
  first?: FirstWrite,
) => {
  // The store client and its named modules come from the platform's assets.
  if (path == '/client.js') return platformFile(req, env, '/_client.js')
  if (path == '/operator-chat.js') {
    return platformFile(req, env, '/_operator-chat.js')
  }
  if (path == '/embedded-payment.js') {
    return platformFile(req, env, '/_embedded-payment.js')
  }
  if (NAMED_CLIENT.test(path)) return namedClient(req, env, path)
  if (CLIENT.includes(path)) return platformFile(req, env, path)
  let ask = apiAsk(req, env, dir, space, app, path, who)
  if (path == '/query') return queryStore(ask, dir, c, friendPage)
  if (path == '/line') return (await (await lineMetadata())(ask))!
  let { refuse: refused } = ask
  let store = appStore(env.STORE, space, app, env)
  // What the page (or the browser itself) says broke, filed as the app's
  // (@yaks/tracker/report `door`). A no somebody answered on purpose is not a
  // break, whoever answered it: the platform's own doors, or the app's worker
  // relaying an outside service's refusal (@yaks/tracker/report `meant` is
  // the rule). A break whose page named no version ran the one serving, read past
  // the directory's cache. Automated reports are counted apart from bugs.
  if (path == '/report') {
    // A beacon cannot send headers, so it carries its key in the URL.
    let key = new URL(req.url).searchParams.get('repair')
    let reportKey = key && generated(key)
      ? key
      : req.headers.get(IDEMPOTENCY) || undefined
    if (key && req.method == 'GET') {
      if (
        !reportKey || !who.person || !who.role || who.guest ||
        !appReads(app.access, who)
      ) {
        return refused('not_a_reader')
      }
      let { repairStatus } = await import('./app-errors.ts')
      let { FIXED } = await import('@yaks/tracker/app-recovery')
      let found = await repairStatus(env, space, who, app.eid, {
        reportKey,
        index: 0,
      })
      let message = found.get(app.eid)
      return Response.json({ message, fixed: message == FIXED }, {
        headers: { 'cache-control': 'private, no-store' },
      })
    }
    return reportDoor({
      ...reportAudience(visitor, 'app', senders),
      flooding: () => flooding(space, app),
      serving: () => serving(env, space, app),
      file: (broke, index) =>
        noted(broke, {
          env,
          space,
          app,
          request: req,
          reportKey,
          index,
        }),
    })(req)
  }
  let headers = await pageVouch(
    first ? { ...ask, who: { ...who, role: 'editor' } } : ask,
    dir,
    c,
    ['/apply', '/ws', '/vocab', '/vocab.json'].includes(path),
  )
  if (headers instanceof Response) return headers
  let mayRead = appReads(app.access, who)
  let mayPost = edits(mode(app.access), who.role)
  // Who is looking, before the first write (T-32679), as @yaks/api's `/who`
  // answers it: the actor the store signs this caller's writes as, and beside
  // it their standing here. A page could only learn this from a refusal,
  // which is too late twice over: on an `open` app a signed-out write has no
  // `created.by`, so the page must ask a guest their name and nothing said
  // so; on a `public` one the sign-in bounce arrives after the guest typed,
  // and their work goes with them (C-32675 items 5 and 6). `person` is null
  // signed out, `name` is what to call them (never an address — T-32654),
  // `reads`/`writes` are this app's own access answered for this caller, and
  // `signIn` is where a signed-out visitor signs in, holding this page as its
  // return address — null once they are in. `invited` is what a refusal would
  // tell a signed-in friend the owner let in (WAITING): their way through is
  // the click in the letter, so the page can say so before they type rather
  // than offer them nothing (T-124071). `visit` is null unless this is a
  // stranger served the app from its sample or a store of their own
  // (visit.ts), when `kept` says whether that store is an app of theirs yet:
  // an app can word its own prompt to keep what they made, beside the
  // platform's bar. Answered to anyone: a stranger learning they must sign in
  // is the point. `/me` is the same door by the name shipped pages ask it by
  // (@yaks/store/client.js `me()` before it asked `who`, and store.md's).
  if (path == '/who' || path == '/me') {
    return await whoDoor({
      authenticate: () => writer(new Request(req.url, { headers })),
      standing: async () => {
        let person = who.person
        // Asked together, so they travel as one trip (directory-copy.ts
        // `gathered`): each in turn was a round trip of the page's first
        // wait.
        let [name, invited, join, passes] = await Promise.all([
          who.title !== undefined
            ? who.title
            : person
            ? dir.nameAt(person)
            : null,
          invitedHere(dir, space, app, person, mayRead, mayPost),
          // The role pressing Join gives them, where the app's own rows list
          // them and it is more than they hold (join.ts), else null.
          joinable(env, dir, space, app, who),
          // Each pass this browser holds that works, and its uploads left
          // (@yaks/member/pass-links).
          passStandings(env, space, app, who),
        ])
        return {
          person,
          name,
          role: who.role,
          roles: who.roles ?? (who.role ? [who.role] : []),
          reads: mayRead,
          // A stranger reading the sample writes, and their first write gives
          // them a store of their own (visit.ts).
          writes: mayPost || onSample(app),
          writeOwner: true,
          signIn: person ? null : appSignIn(req, env, app, true),
          invited,
          join,
          visit: who.visit ?? null,
          passes,
        }
      },
    })(req)
  }
  // Joining an app whose own rows list them (join.ts): signed in, and the
  // rows asked again here rather than taken from the page that offered it.
  // A browser's form lands back on the app; anything else hears the role.
  if (path == '/join') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    if (!who.person) return await refused('not_a_reader')
    let role = await joinable(env, dir, space, app, who)
    if (!role) return json(403, 'not_listed')
    await (await import('./join.ts')).join(
      env,
      dir,
      space,
      app,
      who.person,
      role,
    )
    return req.headers.get('accept')?.includes('text/html')
      ? redirect(mount, 303)
      : Response.json({ joined: role })
  }
  if (path == '/graph') {
    if (!mayRead) return refused('not_a_reader')
    let r = await store.consume(
      '/graph',
      readOr((res) => res.json() as Promise<Record<string, unknown>>),
      {},
      headers,
    )
    if ('failed' in r) return r.failed
    return Response.json({ ...r.read, person: who.person, role: who.role })
  }
  // The app's trash, its editors' to read, restore from, and erase from for
  // good (@yaks/store/graph-trash).
  if (path == '/trash' || path == '/trash/restore' || path == '/trash/erase') {
    if (!who.person || !['owner', 'editor'].includes(who.role ?? '')) {
      return refused('not_a_writer')
    }
    let read = path == '/trash'
    if (req.method != (read ? 'GET' : 'POST')) {
      return json(405, 'method_not_allowed')
    }
    return store(
      path + new URL(req.url).search,
      read ? {} : {
        method: 'POST',
        body: req.body,
      },
      headers,
    )
  }
  // A pass's link (@yaks/member/pass-links), for whoever hands passes out: the
  // app's owners and editors, as its `pass` floor says. `page` is where the
  // link lands, relative to the app's root.
  let passing = /^\/pass\/([\w-]+)$/.exec(path)
  if (passing) {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!who.person || !['owner', 'editor'].includes(who.role ?? '')) {
      return refused('not_a_writer')
    }
    if (!env.SESSION_SECRET) return json(503, 'no_secret')
    let [row] = await passRows(appRows(env, space, app), [passing[1]])
    if (!row) return json(404, 'no_pass', 'No pass has that id.')
    let pass = row.pass as { from?: string; until?: string }
    return Response.json({
      link: await passLink(
        env.SESSION_SECRET,
        app.eid,
        new URL(mount, req.url).href,
        row.entity.eid,
        new URL(req.url).searchParams.get('page') ?? '',
      ),
      from: pass.from ?? null,
      until: pass.until ?? null,
    })
  }
  // The vocabulary a page's local graph loads: this store's words and the
  // borrowed words its own manifest uses, from their component homes, as
  // documents (`vocab.json`) or with the keywords they are written in.
  if (path == '/vocab') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!mayRead) return refused('not_a_reader')
    return store('/api/vocab', {}, { ...headers, [ACROSS]: '1' })
  }
  if (path == '/vocab.json') {
    if (!mayRead) return refused('not_a_reader')
    return store('/vocab.json', {}, { ...headers, [ACROSS]: '1' })
  }
  // A page listens to its store, which answers a watch of another app's word
  // across that word's home, told by the home of each commit (graph.ts
  // `#lending`). The handshake is a read, and writes use /apply.
  if (path == '/ws') {
    if (req.headers.get('upgrade') != 'websocket') {
      return json(426, 'expected_websocket')
    }
    if (!mayRead) return refused('not_a_reader')
    let attempt = socketAttempt(new URL(req.url))
    return store(
      attempt ? `/ws?${SOCKET_ATTEMPT}=${attempt}` : '/ws',
      req,
      headers,
      { readOnly: true },
    )
  }
  if (path == '/choose') {
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    // An open visitor can edit game rows, not pick the account's generated
    // media. This is the same editor-only door the connector offers.
    if (!who.person || !['owner', 'editor'].includes(who.role ?? '')) {
      return refused()
    }
    let body = await req.json() as { output?: unknown }
    if (typeof body.output != 'string') return json(400, 'output_required')
    try {
      let { callStored } = await import('@yaks/store/store-roster')
      let [answer] = await callStored(
        store,
        'builder_choose',
        { output: body.output },
        who,
        { title: await named(env, who) },
      )
      return Response.json({
        output: (answer.content as { body: string }).body,
      })
    } catch (e) {
      return rejection(e, {
        request: 'POST /api/choose',
        space: space.slug,
        app: app.slug,
      })
    }
  }
  if (path == '/apply') {
    let check: boolean
    try {
      check = writeOptions(req, [OWNED]).check
    } catch (e) {
      return refusedOptions(e)
    }
    if (req.method != 'POST') return json(405, 'method_not_allowed')
    let changed = writeOwnerRefusal(req, who.person)
    if (changed) return changed
    if (!first && !mayPost && (!mayRead || !who.person || !friendPage)) {
      return refused()
    }
    let type = req.headers.get('content-type')?.split(';')[0].trim()
    let write = async (
      send: (target: typeof store, check: boolean) => Promise<Response>,
    ) => {
      if (!first) return send(store, check)
      // The sample only rehearses the write. In particular, a caller's own
      // dry run never starts a visitor store or claims a birth slot.
      let checked = await send(store, true)
      if (check || !checked.ok) return checked
      await checked.body?.cancel()
      return commit((target) => send(target, false))
    }
    let commit = async (send: (target: typeof store) => Promise<Response>) => {
      let own = await first!(req)
      if (!own) return unborn(req, env, app.eid)
      let target = appStore(env.STORE, space, {
        ...app,
        store: own.store,
        blobs: own.blobs,
      }, env)
      let answer = await send(target)
      if (answer.ok && !bearing(req)) {
        tellBorn(visitor, who.via!, app.eid)
        answer = new Response(answer.body, answer)
        answer.headers.set(MOVED, '1')
      }
      return answer
    }
    if (poured(req)) {
      if (!mayPost && !first) return refused()
      let length = Number(req.headers.get('content-length'))
      let stopped = await full(
        env,
        space,
        Number.isSafeInteger(length) && length > 0 ? length : 0,
      )
      if (stopped) return json(413, 'space_full', stopped)
      let author = { ...headers, ...await named(env, who, app) }
      let send = (
        target: typeof store,
        checking: boolean,
        body: typeof req.body,
      ) =>
        target(`/apply${checking ? '?check=1' : ''}`, {
          method: 'POST',
          body,
          headers: { 'content-type': 'application/x-ndjson' },
        }, author)
      return first && !check
        ? firstImport(
          req,
          (body) => send(store, true, body),
          (body) => commit((target) => send(target, false, body)),
        )
        : send(store, check, req.body)
    }
    if (type == BINARY) {
      if (!mayPost && !first) return refused()
      let bytes = await writeBytes(req).catch((error) => {
        if (error instanceof Refused) return refusedOptions(error)
        throw error
      })
      if (bytes instanceof Response) return bytes
      let stopped = await full(env, space, bytes.byteLength)
      if (stopped) return json(413, 'space_full', stopped)
      let title = await named(env, who, app)
      return write((target, checking) =>
        target(`/apply${checking ? '?check=1' : ''}`, {
          method: 'POST',
          body: bytes,
          headers: { 'content-type': BINARY },
        }, {
          ...headers,
          ...(!first || !checking ? resend(req) : {}),
          ...title,
        })
      )
    }
    // A page that sends the write again after a 202 names it, and the store
    // answers the resend as it answered the first (@yaks/api/log `first`) rather
    // than keeping a second copy that its guards refuse once the first lands.
    // Each wire in, the same wire out (@yaks/store/page-wire): the page's
    // envelope is answered `{ok, aliases, bundles}`, and the Store's bare
    // array, which a page keeping its own copy sends, is answered with the
    // batch as applied.
    let sent: unknown
    try {
      let raw = await readBody(req)
      let stopped = await full(env, space, raw.length)
      if (stopped) return json(413, 'space_full', stopped)
      let bundles
      try {
        sent = JSON.parse(raw)
        bundles = batched(sent)
      } catch (e) {
        if (!mayPost && !first) return refused()
        throw e
      }
      let invited = !first && mayRead && friendPage &&
        await inviteFriend(env, dir, space, app, who, bundles, check)
      if (invited) return Response.json(receipt(sent, invited))
      if (!mayPost && !first) return refused()
      let title = await named(env, who, app)
      return await write(async (target, checking) => {
        let applied = await metaOf(target).apply(bundles, {
          ...headers,
          ...title,
          ...(!first || !checking ? resend(req) : {}),
          [ACROSS]: '1',
        }, { check: checking })
        return Response.json(receipt(sent, applied))
      })
    } catch (e) {
      // Kept by the store's write log (@yaks/api/log): the page's edit is safe
      // and lands when the app recovers, so it is not told it failed. Nothing
      // is applied yet, so the Store's wire hears an empty batch.
      if (e instanceof Pending) {
        return Response.json(
          Array.isArray(sent) ? [] : {
            ok: true,
            pending: true,
            message: e.message,
            aliases: {},
            bundles: [],
          },
          { status: 202, headers: carrying(e) },
        )
      }
      // A write the store's words cannot keep is the page's code wrong about
      // its own vocabulary. Every other no here (a name somebody holds, a
      // bound the schema sets, access, a pace) was meant.
      let key = await mistake(req, env, space, app, e, 'apply')
      let answer = rejection(e, {
        request: 'POST /api/apply',
        space: space.slug,
        app: app.slug,
      })
      return judged(answer, key)
    }
  }
  // What a sandboxed page keeps in localStorage (installed.ts,
  // public/storage.js): the person's own keys in this app's store, never
  // graph rows, which the app's other readers could query. Anybody who may
  // read the app keeps their own; a visitor who is not signed in keeps
  // theirs in the page alone.
  if (path == '/storage') {
    if (!who.person && !(app.shows && app.branch != null && who.via)) {
      return refused('not_a_reader')
    }
    if (!mayRead) return refused('not_a_reader')
    if (req.method != 'GET' && req.method != 'POST') {
      return json(405, 'method_not_allowed')
    }
    let body = req.method == 'POST'
      ? await readBody(req).catch((e) =>
        rejection(e, {
          request: 'POST /api/storage',
          space: space.slug,
          app: app.slug,
        })
      )
      : undefined
    if (body instanceof Response) return body
    return store('/storage', { method: req.method, body }, headers)
  }
  if (path == '/face/matches') {
    if (req.method != 'GET') return json(405, 'method_not_allowed')
    if (!mayRead || (who.role != 'editor' && who.role != 'owner')) {
      return refused()
    }
    let query = new URL(req.url).search
    let answer = await store('/face/matches' + query, {}, {
      ...headers,
      ...KERNEL,
    })
    let headersOut = new Headers(answer.headers)
    headersOut.set('cache-control', 'private, no-store')
    return new Response(answer.body, {
      status: answer.status,
      headers: headersOut,
    })
  }
  // The file door: bytes in, one content-addressed address out. Uploaded
  // bytes are app data, not the app's own files — a vote page's photo is the
  // visitor's, not the deploy's — so the app's `access` governs both halves:
  // its write rule the upload, its read rule the download. Deleting is the
  // content row's: its bytes follow it out (`delete_upload`), so whoever may
  // delete that row deletes the file, and this door takes no DELETE.
  // Who may upload (app-authority.ts `uploadFloor`), held here before any
  // bytes are kept, as the store's guard holds the rows that name them.
  let unfloored = async () => {
    let denied = await belowFloor(env, space, app, who)
    return denied
      ? rejection(
        denied,
        {
          request: 'POST /api/blob',
          space: space.slug,
          app: app.slug,
        },
      )
      : null
  }
  if (path == '/blob' || path.startsWith('/blob/')) {
    let source = new URL(req.url).searchParams.get(sourceParam)
    if (source != null) {
      return blobImageSource(req, env, space, app, path, source)
    }
    let writes = req.method == 'POST' || req.method == 'PUT'
    let looks = req.method == 'GET' || req.method == 'HEAD'
    let pass: string | null = null
    if (path == '/blob' ? req.method != 'POST' : !writes && !looks) {
      return json(405, 'method_not_allowed')
    }
    // A form's uploads are the app's own, whoever sends them (forms.ts): a
    // file whole, or a large one in parts, begun and finished at its address.
    let form = formFile(path, req)
    if (form) {
      let denied = await (await import('./forms.ts')).formUpload(req, store)
      if (denied) return denied
    } else if (writes) {
      // Somebody the app's access does not let write uploads with a pass
      // that has uploads left for their browser, and the file is marked
      // with it, which is how the next one is counted (@yaks/member/pass-links).
      // The owner who made the pass chose who uploads, so its floor is theirs.
      pass = mayPost ? null : (await passStandings(env, space, app, who))
        .find((s) => s.left > 0)?.pass ?? null
      if (!mayPost && !pass) {
        return who.passes?.length
          ? json(403, 'pass_used', PASS_USED)
          : refused()
      }
      let owner = uploadRefusal(req, who.person)
      if (owner) return owner
      let below = pass ? null : await unfloored()
      if (below) return below
    } else if (!mayRead) return refused('not_a_reader')
    return await blobDoor(req, env, space, app, store, path, {
      reader: headers,
      pass,
      owner: form ? null : who.person,
      writer: async () =>
        form ? headers : { ...headers, ...await named(env, who, app) },
    })
  }
  return json(404, 'not_found')
}

// The space's own address, listed: every app this person may open, and how
// many they may not. What a stranger must never learn is the name of a
// private app, so the filter is per app and it is `reads` — the same question
// the file door asks before it serves a page (T-33040).
//
// For its owner this is also where a fresh sign-in lands (T-34233), so it
// carries the two things the sign-in card stopped asking — what to call them
// and where their apps live — and the connect instructions, open until an
// agent has ever been let in as them (T-34236).
// A space's apps, the ones in the trash left in (only its owner is shown
// those), and the ones whoever is asking may open. An app before its first
// release answers nothing at its address (@yaks/directory/pages-graph), so only
// those who may write it are shown it.
export let shelf = (apps: App[], who: Who) => {
  let here = apps.filter((a) => !kernels(a))
  let all = here.filter((a) =>
    !a.trashed && (writes(who.role) || !!a.version || !!a.publishing?.length)
  )
  let mine = all.filter((a) => appReads(a.access, who))
  return { here, all, mine }
}

// A space's front door at `/`, when no app answers there (rung 4): its apps,
// as whoever is asking may see them, and to its owner the way to its
// dashboard. The apps and the asker's seat are the route's own read
// (directory.ts `page`), so the listing waits on no directory read of its own.
// A stranger's view can be kept at the edge. A member who may change the
// space is sent to its Dashboard at the apex (T-3702), the same page as
// yaks.app/<space>: what touches their Operator and Updates is drawn there,
// where no app's code on this origin can reach it.
export let index = async (
  req: Request,
  env: Env,
  space: Space,
  apps: App[],
  seatOf: (person: string) => Promise<Role | null>,
  dir?: Directory,
): Promise<{ page: Response; alone: Alone | null }> => {
  let who = await whoIs(req, env, seatOf, space.eid, dir)
  if (
    who.person && writes(who.role) && !space.trashed &&
    (req.method == 'GET' || req.method == 'HEAD')
  ) {
    return {
      page: redirect(hostUrl(env, dashboardPath(space.slug))),
      alone: null,
    }
  }
  if (who.person && !who.role && apps.some((app) => app.access == 'friends')) {
    who = { ...who, friend: await dir?.friendOfOwner(space.eid, who.person) }
  }
  let { mine } = shelf(apps, who)
  let unlisted = !shelf(apps, nobody).mine.length
  let warming = warmable(mine).filter((app) => app.worker !== '')
  if (req.method == 'GET') {
    for (let app of warming) {
      warmApp(env, space, app)
    }
  }
  let alone = aloneOf(who)
  let page = spaceIndex({
    space: space.slug,
    title: !unlisted || who.role || space.publicName ? space.title : 'Sign in',
    unlisted,
    // What the pill says about the gallery (gallery.ts, T-34476): listed,
    // said to anybody, since it is a public page. Waiting is news for its
    // owner alone, who is sent to the Dashboard.
    apps: mine.map((a) => ({
      eid: a.eid,
      slug: a.slug,
      title: a.title,
      home: a.home,
      access: a.access,
      gallery: standing(a) == 'listed' ? pilled(standing(a)) : '',
    })),
    warm: warming.map((app) => appWarmAt(`/${app.slug}`)),
    role: who.role,
    person: !!who.person,
    build: spaceReferralLink('/', space.eid, hostUrl(env)),
    signIn: spaceReferralLink(signInAt(req.url, env), space.eid, hostUrl(env)),
  }, env)
  return { page, alone }
}

// The platform's icon, for a browser's request for `/favicon.ico` on a space
// (ladder `last`): the file every page wears, which a page need not name.
let platformIcon = (env: Env) => redirect(siteAsset(env, 'favicon-32.png'))

let crawlerFile = async (
  req: Request,
  word: 'robots' | 'sitemap',
  env: Env,
  space: Space,
  { home, roster }: Pick<AppRoute['read'], 'home' | 'roster'>,
) => {
  let root = shownRoot(req, '/')
  let reply = (body: string, type: string) =>
    new Response(req.method == 'HEAD' ? null : body, {
      headers: { 'content-type': `${type}; charset=utf-8` },
    })
  let visible = shelf(roster ?? [], nobody).mine
  if (word == 'robots') {
    let { spaceRobots } = await import('./seo.ts')
    return reply(spaceRobots(root.origin, !!visible.length), 'text/plain')
  }
  // Use the same public releases as the signed-out space directory.
  if (!visible.length) return nothingAt(new URL(req.url).pathname, env)
  let urls = visible.flatMap((app) => {
    let href = new URL(new URL(urlOf(space, app, env)).pathname, root).href
    return app.version ? [href, href + MARKDOWN_GUIDE] : [href]
  })
  if (!home || kernels(home)) urls.unshift(root.href)
  return reply(fence.sitemap(root.origin, urls), 'application/xml')
}

// A space in the trash, at any of its addresses (erase.ts, T-34431). Nothing
// under it serves — not an app, not a file, not a store door — so this stands
// ahead of every rung of `served` below, and what it answers is what a wrong
// address answers. Its owner is the exception: they are told where their
// space went and given the button back, because they are the only person the
// news belongs to.
//
// The restore button lands on a new chat in the space, at the apex: a custom
// domain of a space that was in the trash a second ago is a hostname that has
// to warm up again.
export let closed = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
): Promise<Response> => {
  let who = await whoIs(
    req,
    env,
    (p) => dir.role(space, p),
    space.eid,
    dir,
  )
  if (who.role != 'owner' || !who.person) return nothingHere(env)
  if (req.method != 'POST') {
    return spaceBinned({
      slug: space.slug,
      title: space.title,
      goes: goesOn(space.trashed),
    }, env)
  }
  let form = await req.formData().catch(() => new FormData())
  if (String(form.get('restore-space') ?? '').trim() == space.slug) {
    await (await import('./erase.ts')).untrashSpace(env, dir, space, who)
  }
  return redirect(hostUrl(env, chatPath(space.slug)), 303)
}

// Rung 1½ (D-34197): the home app is the space's router, and `home.first`
// names the paths its worker sees before the app whose slug owns them. Null is
// "the order is unchanged" — no home app, no glob over this path, or a router
// that passed, threw or hung (dispatch.ts `ahead`, which fails open).
//
// The kernel's own paths are never routed, whatever the property holds
// (router.ts PLATFORM_PATHS): `app_set` refuses a glob that names one, and
// this is that same rule again at the door, since the graph tier writes the
// property too and a `/garden/*` an owner wrote in good faith already covers
// `/garden/api/query`.
//
// `home` is the app wearing `home`, globs and all, as routing read it beside
// the addressed app (directory.ts `routing`), and null for the spaces that
// have no front page at all.
// Whether the home app's router asked to see this path first (`home.first`),
// which it never may for a platform path.
let claims = (home: App | null, path: string): home is App =>
  covered(home, path)

let firstly = async (
  env: Env,
  space: Space,
  home: App | null,
  req: Request,
  who: Who,
  c: Clock,
) => {
  if (!claims(home, new URL(req.url).pathname)) return null
  // The app comes back beside the answer because the answer is the HOME app's
  // and the address is another app's: a page view is counted against whoever
  // actually served it (views.ts).
  let page = await c.time('first', () => ahead(env, space, home, req, who))
  if (page && page.status < 400) scheduleBy(lentStore(env), who, home.eid)
  return page && { page, app: home }
}

/** An address as Site keeps it (page-cache.ts): served to nobody, fresh.
 * A page Site draws around it reads the directory through its own `view`,
 * so the two share one trip and one stall's deadline, and its staleness. */
export let edged = async (
  req: Request,
  env: Env,
  view?: Directory,
  options?: { region?: Region; lang?: string },
) => {
  let copied = false
  let c = clock()
  let answer = await c.counting(async () =>
    timed(
      await served(
        req,
        env,
        c,
        true,
        () => {
          copied = true
        },
        req,
        view,
        options,
      ),
      c,
      'site_',
    )
  )
  if (copied) answer.headers.set('x-yak-directory-copy', '1')
  return answer
}

// A release check (public/release.js, `/api/release`) reads which release is
// out and uses no instrument, so it hands none out: the home app's is asked
// at the apex (apex.ts), where a cookie would make every visitor one Site no
// longer treats as a stranger (@yaks/serving/kept `stranger`).
let checking = (path: string) => /^(?:\/[^/]+)?\/api\/release$/.test(path)

let appFetch = (
  req: Request,
  env: Env,
  answer: (
    req: Request,
    c: Clock,
    visitor: Request,
    siteChecked: boolean,
  ) => Promise<Response>,
): Promise<Response> => {
  let c = clock()
  // Inside `counting`, so every store hop and bucket op the chain below makes
  // is counted on this request's own tally (hops.ts) and reported beside the
  // stages it took.
  return c.counting(async () => {
    let siteChecked = req.headers.has(SITE_CHECKED)
    if (siteChecked) {
      let headers = new Headers(req.headers)
      headers.delete(SITE_CHECKED)
      req = new Request(req, { headers })
    }
    // Every request gets a verified browser instrument before any app code
    // runs. Page tokens and machine credentials have their own instrument
    // and may arrive with the ambient cookie stripped: never replace that
    // unseen cookie with a signed-out one, even on a failed token or redirect.
    // Bytes the same for everyone (@yaks/serving/kept `fixed`) set none
    // either: a cookie would keep them out of every cache, and no door of
    // theirs uses the instrument.
    // Nor does a release check (`checking`).
    // The browser's own cookies are kept, and told which stores it holds
    // (visit.ts `ownOf`), only where it is the browser asking.
    let path = new URL(req.url).pathname
    let remember = !pagePath(path) && !bearing(req) &&
      !req.headers.has('authorization') && !fixed(path) && !uploaded(path) &&
      !checking(path) && !path.endsWith(APP_WARM) &&
      !isInstallPath(path)
    let res = await browsing(
      req,
      env,
      (r) =>
        siteChecked
          ? answer(r, c, req, true)
          : edgeData(r, env, c, (r) => answer(r, c, req, false)),
      remember,
    )
    return timed(
      told(
        stamped(
          req,
          remember ? toldStores(req, res, domainOf(req, env), SESSION) : res,
        ),
        c,
      ),
      c,
    )
  })
}

export let fetch = (req: Request, env: Env): Promise<Response> =>
  appFetch(
    req,
    env,
    (r, c, visitor, siteChecked) =>
      served(r, env, c, false, undefined, visitor, undefined, { siteChecked }),
  )

export let queryPass = () =>
  new Response(null, { status: 204, headers: { [QUERY_PASS]: '1' } })

/** Serve the query from the same route, standing and Store as the kernel.
 * An ambiguous address can resolve to a different door, such as a file in
 * an app named "api". Send that address on before opening the Store. */
export let query = (req: Request, env: Env): Promise<Response> =>
  appFetch(req, env, async (request, c, visitor) => {
    let routed = routeApp(request, env, c, false, () => {}, visitor)
    let { dir, identity, url } = routed
    let step = await routed.step
    if (step.to == 'nothing') return nothingAt(url.pathname, env)
    if (step.to == 'sent') return redirect(step.href, step.status)
    if (step.to != 'app' || !queryPath(step.path)) return queryPass()
    if (
      !keepable(step.app) &&
      !keepable(step.app, undefined, await declaredOf(env, step.app))
    ) unkept(request, env, step.bare, c)
    let access = await appAccess(
      request,
      env,
      c,
      dir,
      visitor,
      step,
      await identity(),
    )
    return access instanceof Response
      ? access
      : queryAnswer(env, dir, c, step, access, visitor)
  })

// A store of a stranger's own, born for their first write,
// or null where it costs too much now: a store costs the platform until it is
// installed, so a source makes only so many a minute, and an app's strangers
// hold only so many.
let birth = async (
  env: Env,
  req: Request,
  space: Space,
  app: App,
  { via, person }: Visitor,
): Promise<Visit | null> =>
  await within(env.BIRTH_RATE, source(req), failing('rate limit')) &&
    !await crowded(ledgerOf(env), app.eid)
    ? await born(env, space, app, via, person)
    : null

let routeApp = (
  req: Request,
  env: Env,
  c: Clock,
  edge: boolean,
  copied: () => void,
  visitor: Request,
  view?: Directory,
  kept?: typeof asked,
  region?: Region,
) => {
  let url = new URL(req.url)
  let direct = bound(env.DIRECTORY, dirPart.fetch, env)
  let serving = copyOf(env)
  let upload = uploaded(url.pathname)
  let publicDataRead = dataAtEdge(req, url.pathname)
  let nearby = region && edge && anonymousPage(req) &&
      !req.headers.has(MOUNT) && !fixed(url.pathname) && !upload
    ? regionalOf(env.SERVING_COPY, region)
    : undefined
  let dir = view ?? directory(direct, {
    git: gitLoan(lentStore(env)),
    copy: serving,
    time: env.CLOCK,
    memory: env.STORE && childrenOf(env.STORE),
    public: edge,
    // A versioned icon is read as a release asset is: a roster draws one per
    // app, and each read the space from the platform store, which queued
    // every space's reads behind it (T-8340, bug 52444713).
    copyFirst: edge &&
      (fixed(url.pathname) || upload || publicDataRead || versionedIcon(url)),
    used: copied,
    regional: region && nearby
      ? { region, door: nearby, spaces: env.REGIONAL_ROUTE_SPACES }
      : undefined,
  })
  // The person the cookie names, and a machine's bearer at an `/api/` door,
  // read once, when a hostname names a space. Site's request carries a cookie
  // only at a session's own key (@yaks/serving/kept `visitor`), where it
  // serves the person their own copy of a stranger's page.
  let ids: ReturnType<typeof identify> | undefined
  let identify = () =>
    Promise.all([
      sessionPerson(req, env),
      !edge && req.headers.has('authorization') && !bearing(req) &&
        !agentBearer(req) &&
        url.pathname.includes('/api/')
        ? asking(env, req)
        : null,
    ]).then(([cookied, authenticated]) => ({
      cookied,
      authenticated,
      person: authenticated?.who?.person ?? cookied,
    }))
  let identity = () => ids ??= identify()
  let reading = req.method == 'GET' || req.method == 'HEAD'
  // The directory as a read that names nobody asks it: the serving copy
  // first, the directory only where the copy cannot answer. One that names
  // nobody at all stands on the copy's kept row through a directory pause.
  let strangers = (anonymous: boolean) =>
    directory(direct, {
      git: gitLoan(lentStore(env)),
      copy: serving,
      time: env.CLOCK,
      copyFirst: true,
      public: anonymous,
      memory: env.STORE && childrenOf(env.STORE),
    })
  let step = rung({
    host: hostOf(req, env),
    method: req.method,
    pathname: url.pathname,
    search: url.search,
    mount: req.headers.get(MOUNT),
    socket: req.headers.get('upgrade') == 'websocket',
  }, {
    kept: async () => {
      if (edge || !kept) return null
      let { cookied } = await identity()
      let session = cookied && sessionCookie(req, env)
      return await kept(visitor, env, c, session || null)
    },
    // The space, the app at the address, the front page and the seat of the
    // person the cookie names, in one read of the directory: every rung asks
    // one of them, and asking each in turn was a round trip apiece.
    // A gateway read that names nobody, an upload, or a recursive address
    // seen at Site asks the serving copy first. A crawler can request many
    // distinct URLs that need the same routing line just to return a 404.
    // The copy answers only while it holds its
    // revision current and no write's fence is up (directory-copy.ts
    // `signedDirectory`), so the directory is asked once for them all. Site's
    // fill keeps its own reading, which says what it kept from a copy.
    page: async (space, app, path) => {
      let { person } = await identity()
      let recursive = edge && anonymousRead(req) && fence.loopedFromRoot(path)
      let route = reading && (upload || !person && (!edge || recursive))
        ? strangers(!person)
        : dir
      // Public data and addressed uploads use the same directory question at
      // Site and the gateway. Only a page render needs its release view.
      let views = edge && !upload && !publicDataRead &&
        fileRules.page(url.pathname)
      let data = !edge && appApi(url.pathname) &&
        (path.startsWith('/api/') || url.pathname.startsWith('/api/'))
      let remember = data && !checking(url.pathname) &&
        !url.pathname.endsWith('/api/ws') && !bearing(req) &&
        !req.headers.has('authorization') && !req.headers.has('upgrade')
      let candidate = (page: Awaited<ReturnType<Directory['page']>>) =>
        path.startsWith('/api/') ? page.app : !page.app ? page.home : null
      let read = c.time(
        'route',
        () =>
          route.page(
            space,
            app,
            person,
            false,
            app && !req.headers.has(MOUNT) &&
              (url.pathname == '/robots.txt' || url.pathname == '/sitemap.xml')
              ? 'live'
              : undefined,
            views,
            remember
              ? (page) => {
                let app = candidate(page)
                if (
                  !page.space || page.space.trashed || !app || app.trashed ||
                  app.access == 'friends' || sandboxed(app)
                ) return false
                let { role } = appStanding(
                  page.role,
                  page.grants?.get(app.eid),
                )
                return (reading ? reads : edits)(mode(app.access), role)
              }
              : undefined,
          ),
        (page) =>
          data && (path.startsWith('/api/') || !page.app)
            ? page.remembered
              ? '"memory"'
              : remember
              ? '"directory"'
              : '"fresh"'
            : null,
      )
      let credential = sessionReading(req, env, dir)
      return (await Promise.all([read, credential]))[0]
    },
    // A signed-in person's own reading waits on the directory itself; what
    // anyone is sent on by is read as a stranger's is, copy first.
    anyone: !edge && reading && possiblePerson(req)
      ? (space, app) =>
        c.time('forward', () => strangers(false).page(space, app))
      : undefined,
    formerly: (space) => c.time('moved', () => dir.formerly(space)),
    former: (space, app) => dir.former(space, app),
    transferred: async (space, slug) => {
      let at = await dir.transferredApp(space, slug)
      return at ? { space: at.space.slug, slug: at.app.slug } : null
    },
  }, env)
  return { step, identity, url, dir, direct }
}

type AppRoute = Extract<Awaited<ReturnType<typeof routeApp>['step']>, {
  to: 'app'
}>
type Identity = Awaited<ReturnType<ReturnType<typeof routeApp>['identity']>>

let seatOn = (
  dir: Directory,
  { space, read }: { space: Space; read: AppRoute['read'] },
  person: string | null,
) =>
(p: string) =>
  p == person && read.role !== undefined
    ? Promise.resolve(read.role)
    : dir.role(space, p)

let browserClaims = (
  route: AppRoute['read'],
  person: string | null,
  who: Who,
) => who.person && who.person == person ? route.browsers : undefined

let appAccess = async (
  req: Request,
  env: Env,
  c: Clock,
  dir: Directory,
  visitor: Request,
  step: AppRoute,
  { person, authenticated }: Identity,
  beforeGuest?: (
    req: Request,
    path: string,
    who: Who,
    paper: ReturnType<typeof tokenOf>,
  ) => Promise<Response | null>,
) => {
  let { app, path, space, bare, read: routing } = step
  let url = new URL(req.url)
  let walls = sandboxed(app)
  let seatOf = seatOn(dir, step, person)
  // A pass's link (@yaks/member/pass-links): the browser keeps the pass for
  // this app beside any it holds, and lands on the page the link names,
  // while the pass works.
  let opening = !walls && env.SESSION_SECRET ? passOpening(path) : null
  if (opening) {
    let secret = env.SESSION_SECRET!
    let [pass] = await passesIn(secret, app.eid, opening.token)
    let rows = pass ? await passRows(appRows(env, space, app), [pass]) : []
    if (!working(rows, [pass], Date.now()).length) return passEnded(env)
    let held = await passesHeld(req, secret, app.eid)
    let res = redirect(`${bare}${opening.page}${url.search}`, 303)
    res.headers.append(
      'set-cookie',
      passCookie(
        await passToken(secret, app.eid, passesAfter(held, pass)),
        bare,
      ),
    )
    return res
  }
  let paper = tokenOf(path)
  if (paper) {
    let reads = req.method == 'GET' || req.method == 'HEAD'
    if (reads && req.headers.get('sec-fetch-mode') == 'navigate') {
      return redirect(`${bare}${paper.rest.slice(1)}${url.search}`)
    }
    let clean = new URL(url)
    clean.pathname = url.pathname.slice(0, -path.length) + paper.rest
    req = new Request(clean, req)
    url = clean
    path = paper.rest
  }
  let appHandle = storeName(space, app)
  let store = appHandle
  // A page token opens its own sandboxed app, and the API of any app its app
  // is attached to (@yaks/store/attached), sandboxed or not. On an app out of the
  // sandbox, any other token names nothing.
  let reaches = paper || walls ? reaching(meta(env), app) : undefined
  let opened = paper && env.SESSION_SECRET
    ? await paged(paper.token, env, store, reaches)
    : null
  if (paper && !walls && !opened?.attached) return nothingHere(env)
  if (paper && (!opened || (opened.attached && !opens(path)))) {
    return json(401, 'not_a_reader', 'This page token does not open this app')
  }
  // A stranger's visit is served from the sample or from a store of their
  // own, so the worker it ran comes back holding grants for that store and
  // not the app's: it is served as the visit was (visit.ts `revisited`).
  //
  // The sample is every stranger's at once, so nothing writes there. The
  // worker's first write for a stranger on it gives them a store of their
  // own at the apply door, and from then on the worker is served
  // from that store, its reads after the write included.
  let theirs = app
  let grant = bearing(req) && !walls
    ? await grantedStore(req, env.SESSION_SECRET)
    : null
  // The store the grant must name: the app's own, or the one it revisits.
  let minted = store
  let sampleVisitor: Visitor | null = null
  let moving = false
  if (
    grant && grant.store != store &&
    revisited(storeName(space, app), app, grant.store)
  ) {
    let release = await releaseFor(dir, app, visitReads)
    app = revisited(storeName(space, app), app, grant.store, release)!
    store = minted = grant.store
    let visitor = onSample(app) ? grant!.visitor : null
    let own = visitor
      ? await visitOf(ledgerOf(env), visitor.via, theirs.eid)
      : null
    if (!own) sampleVisitor = visitor
    if (own && !own.adopted) {
      app = revisited(storeName(space, theirs), theirs, own.store, release)!
      store = own.store
      moving = true
    }
  }
  // The app acting as itself (`owning`) has no seat: its standing is its own.
  let itself = await granted(
    req,
    env.SESSION_SECRET,
    minted,
    app.policy,
    (p) => p == app!.eid ? Promise.resolve('editor') : seatOf(p),
  )
  if (bearing(req) && !itself) {
    return json(
      401,
      'not_a_reader',
      'This worker grant does not open this app',
    )
  }
  // On the sample the worker reads and writes nothing, as the app no more
  // than as its visitor; in the visitor's own store both are its editors.
  if (itself && onSample(app)) itself.role = 'viewer'
  if (itself && moving) itself.role = 'editor'
  if (itself?.person && !itsApp(itself, app)) itself.customer = true
  if (itself?.service) {
    let { verifyService } = await import('./service-authority.ts')
    if (
      itself.service.service != app.eid ||
      itself.person != itself.service.person ||
      !await verifyService(env, dir, itself.service)
    ) {
      return json(403, 'access', 'This service authority was revoked')
    }
    itself.role = null
  }
  // Machine clients use the same login bearer as the connector. Verify it
  // at the app door too, before the cookie/page-token path, and read the
  // caller's membership live. A narrowed CLI grant never crosses spaces;
  // an invalid credential never falls back to a public read or a cookie.
  let agent = await agentCaller(
    req,
    path,
    app.eid,
    env.SESSION_SECRET,
    (grant) => sessionHeld(env, grant, dir),
    seatOf,
  )
  if (agent instanceof Response) return agent
  let bearer: Who | undefined = agent ?? undefined
  // A sandboxed app already accepts its one-app page bearer. Keep that
  // credential on its existing path rather than treating it as a CLI login.
  let pageBearer = walls && env.SESSION_SECRET && bearerOf(req)
    ? await paged(bearerOf(req)!, env, store, reaches)
    : null
  if (
    !itself && !bearer && !pageBearer && path.startsWith('/api/') &&
    req.headers.has('authorization')
  ) {
    let { who: caller } = authenticated ?? await asking(env, req)
    if (
      !caller ||
      (caller.spaceEid
        ? caller.spaceEid != space.eid
        : caller.space && caller.space != space.slug)
    ) {
      return json(
        401,
        'not_a_reader',
        'Sign in with yak auth yaks.app for this app',
      )
    }
    bearer = {
      person: caller.person,
      role: await seatOf(caller.person),
      until: caller.until,
      ...(caller.instrument ? { via: caller.instrument } : {}),
    }
  }
  let who = itself ?? bearer ??
    await c.time(
      'who',
      () =>
        walls || paper
          ? presented(
            req,
            env,
            seatOf,
            space!,
            store,
            paper?.token,
            path,
            dir,
            reaches,
          )
          : whoIs(req, env, seatOf, space!.eid, dir),
    )
  if (path == '/api/apply' && req.method == 'POST') {
    let changed = writeOwnerRefusal(req, who.person)
    if (changed) return changed
  }
  if (person && who.person == person) {
    who = { ...who, skin: routing.skin, sidecar: routing.sidecar }
  }
  if (path.startsWith('/api/') && !itsApp(who, app)) {
    if (person && who.person == person) who = { ...who, title: routing.title }
    let browsers = browserClaims(routing, person, who)
    who = browsers ? { ...who, browsers } : await browsersOf(ledgerOf(env), who)
  }
  // And the page's own address for its relative URLs: a sandboxed page's
  // carries a token for whoever loaded it, dying with their cookie.
  let at = paper
    ? `${bare}~${paper.token}/`
    : walls && !path.startsWith('/api/') && env.SESSION_SECRET
    ? `${bare}~${await paging(env.SESSION_SECRET, store, app.eid, {
      person: who.person,
      exp: lasting(who.until),
      via: who.via,
      session: who.session,
      render: who.render,
    })}/`
    : bare
  let earlier = app.access != 'friends' && !agent && !agentPage(req, path)
    ? await beforeGuest?.(req, path, who, paper)
    : null
  if (earlier) return earlier
  // App grants replace the seat on this app. A space owner keeps owner access.
  if (who.person && who.role != 'owner' && !itsApp(who, app)) {
    let { grants } = routing
    let names = who.person == person && grants
      ? grants.get(app.eid)
      : await c.time('guest', async () =>
        (await dir.appGrants(app!, who.person!)).map((g) =>
          g.access
        ))
    let standing = await appRoleStanding(env, space, app, who.role, names)
    who = { ...who, ...standing, roles: standing.roles }
  }
  // A browser that holds nothing on the app stands by the passes it holds
  // that work now: a viewer, whose reads the store holds to what they open
  // and whose uploads each pass counts (@yaks/member/pass-links).
  if (
    !itself && !bearer && !paper && !walls && !who.role && env.SESSION_SECRET
  ) {
    let held = await passesHeld(req, env.SESSION_SECRET, app.eid)
    let passes = held.length
      ? working(
        await c.time('passes', () => passRows(appRows(env, space, app), held)),
        held,
        Date.now(),
      )
      : []
    if (passes.length) who = { ...who, role: 'viewer', passes }
  }
  if (app.access == 'friends' && !appReads(app.access, who)) {
    if (who.person && await dir.friendOfOwner(space.eid, who.person)) {
      who = { ...who, friend: true }
    } else {
      let format = agentPage(req, path)
      if (format) return agentDenied(env, app, who, format)
      return path.startsWith('/api/')
        ? apiAsk(req, env, dir, space, app, path, who).refuse('not_a_reader')
        : who.person
        ? nothingHere(env)
        : redirect(appSignIn(req, env, app), 303)
    }
  }
  // A stranger at a private published app is served the app from its sample,
  // or from a store of their own once they have written (visit.ts, D-134327),
  // unless the owner already let them in: then their way through is the
  // click in the letter, as it was. So too for somebody the app's own rows
  // list (join.ts): theirs is the Join button, not a copy (T-153688). Never the app's own worker coming back,
  // nor a sandboxed app, whose page tokens each open one store, nor the form
  // door: a form is the app's own, shown and filled by anyone (forms.ts), and
  // a sample or a copy holds none of the app's forms.
  let visit: Visiting | null = null
  if (!itself && !walls && visitable(app, who) && !formPath(path, req)) {
    let [own, release, invited] = await c.time('visit', () =>
      Promise.all([
        ownOf(
          ledgerOf(env),
          visitor,
          who.via!,
          app!.eid,
          newcomer(visitor, who.via!),
        ),
        releaseFor(dir, app!, visitReads),
        who.person
          ? Promise.all([
            waiting(dir, space!, app!, who.person, 'not_a_reader'),
            joinable(env, dir, space!, app!, who),
          ]).then(([letter, listed]) => !!letter || !!listed)
          : false,
      ]))
    if (!invited) {
      ;({ app, who, visit } = visiting(
        storeName(space, app),
        app,
        who,
        own,
        release,
      ))
    }
    if (own && due(own.seen)) {
      background(used(ledgerOf(env), who.via!, app.eid))
    }
    // Their store is an app of their own now: the page they open is there.
    let mine = visit == 'kept' && req.method == 'GET' &&
        req.headers.get('sec-fetch-mode') == 'navigate'
      ? await dir.appAt(own!.adopted!)
      : null
    if (mine && !mine.app.trashed && !mine.space.trashed) {
      return redirect(
        `${urlOf(mine.space, mine.app, env)}${path.slice(1)}${url.search}`,
        303,
      )
    }
  }
  return {
    req,
    url,
    path,
    app,
    who,
    itself,
    opened,
    at,
    visit,
    minted,
    appHandle,
    sampleVisitor,
  }
}

let queryAnswer = async (
  env: Env,
  dir: Directory,
  c: Clock,
  { space, app: original }: AppRoute,
  { req, app, path, who, itself, at, opened }: Exclude<
    Awaited<ReturnType<typeof appAccess>>,
    Response
  >,
  visitor: Request,
) => {
  let walls = sandboxed(original)
  // The browser still receives its new seal. Its first public read has no
  // standing on that instrument yet, so Store sees the same read as Site.
  let reader = !itself && !opened && app == original && !who.person &&
      who.via && newcomer(visitor, who.via) && publicData(app, req, path)
    ? { ...who, via: undefined }
    : who
  let answer = await apiAllowed(req, path, who.person, !!itself, env.API_RATE)
    ? await c.time('api', () =>
      queryStore(
        apiAsk(req, env, dir, space, app, '/query', reader),
        dir,
        c,
        !who.appToken && !itself && !opened?.attached && (!walls || !!opened),
      ))
    : tooMany()
  if (answer.ok && !who.administrative && recordsUse(req)) {
    scheduleBy(lentStore(env), who, app.eid)
  }
  let reported = reporting(answer, req, at, app)
  return walls ? walled(reported) : reported
}

// Site reads the same public projection as the query Worker. No visitor's
// instrument, credentials or personal copy reaches the fill. Site's key
// preserves the page version used for a query's vocabulary.
let publicData = (app: App, req: Request, path: string) =>
  mode(app.access) == 'public' && !sandboxed(app) && !!app.version &&
  dataAtEdge(req, path)

let aheadOfApp = async (
  env: Env,
  dir: Directory,
  { space, read: { home } }: AppRoute,
  req: Request,
  who: Who,
  c: Clock,
  edge: boolean,
) => {
  let url = new URL(req.url)
  if (edge && claims(home, url.pathname)) return passed()
  if (home && claims(home, url.pathname)) {
    if (who.person && who.role != 'owner') {
      let held = await dir.appGrants(home, who.person)
      who = {
        ...who,
        ...await appRoleStanding(
          env,
          space,
          home,
          who.role,
          held.map((g) => g.access),
        ),
      }
    }
    if (home.access == 'friends' && !appReads(home.access, who)) {
      if (!who.person || !await dir.friendOfOwner(space.eid, who.person)) {
        return null
      }
      who = { ...who, friend: true }
    }
  }
  let early = await firstly(env, space, home, req, who, c)
  // The answer is the home app's, so it reports as the home app — and is
  // counted as the home app's page view — at the bare hostname, which is
  // where the home app is mounted.
  if (early) {
    let page = shown(
      env,
      req,
      early.page,
      seen(space, early.app),
      !!who.person,
    )
    if (
      page.body &&
      page.headers.get('content-type')?.startsWith('text/html')
    ) {
      page = await reported(
        env,
        '/',
        copyPage(
          included(page, partialsFor(env, space, early.app)),
          await copyFor(env, space, early.app, req, '/'),
          req.headers.get(ADDRESS) ?? req.url,
          early.app.version ?? undefined,
        ),
        early.app.version ?? 0,
        {
          ...seenBadge(
            badged(space, early.app, env, req.headers.get(ADDRESS)),
            who,
          ),
          ...cornerOf(space, early.app, env, who),
          eid: early.app.eid,
        },
        appPreview(early.app, '/'),
        req.headers.get(ADDRESS) ?? req.url,
      )
    }
    let res = reporting(page, req, '/', early.app)
    return sandboxed(early.app) ? walled(res) : res
  }
  return null
}

// Serving an app, with the stopwatch running (@yaks/workerd/timing): every stage below
// that waits is named, so `Server-Timing` on the answer says where the time
// went — the directory, the app's own worker, the bytes — instead of leaving
// a second to guess at (T-33176).
//
// The order is a rule rather than an accident (@yaks/serving/ladder, which
// decides where an address stops from what this reads for it). One rung is
// opted into, between 1 and 2: the paths the home app named in `home.first`
// are its worker's before they are the owning app's (`firstly` above). Empty
// for almost every space, and it can only ever move a path from the app that
// owns it to the home app — never off the platform's own (rung 1), and never
// onto a space that asked for nothing.
//
// `edge` is the same order served for Site's cache (page-cache.ts): an
// anonymous visitor, the directory read fresh, nothing counted, and every
// answer that is not the same page for everyone passed back unfinished,
// before any app's own code runs for it.
let served = async (
  req: Request,
  env: Env,
  c: Clock,
  edge = false,
  copied: () => void = () => {},
  visitor = req,
  view?: Directory,
  { siteChecked, region, lang }: {
    siteChecked?: boolean
    region?: Region
    lang?: string
  } = {},
): Promise<Response> => {
  let routed = routeApp(
    req,
    env,
    c,
    edge,
    copied,
    visitor,
    view,
    siteChecked ? undefined : asked,
    region,
  )
  let { url, dir, direct, identity } = routed
  // A Site variant changes only copy selection. The app receives its own
  // request URL and query unchanged.
  let copyReq = lang ? new Request(languageAt(req.url, lang), req) : req
  let step = await routed.step
  // What Site keeps from a directory copy says so, and is kept for now only
  // (site.ts).
  let marked = (answer: Response) => {
    if (dir.stale) answer.headers.set('x-yak-directory-copy', '1')
    return answer
  }
  if (step.to == 'manage') {
    let { manage } = await c.time(
      'manage_modules',
      () => import('./manage.ts'),
    )
    return manage(req, env, c)
  }
  if (step.to == 'kept') return step.page
  // Its pages tell the browser whose this hostname's storage is now
  // (site-data.ts), on their way out of `fetch` below.
  if (step.space && !edge) serves(visitor, step.space.store)
  if (step.to == 'nothing') {
    let none = nothingAt(url.pathname, env)
    return edge && step.kept ? keep(none, step.space ?? null, null) : none
  }
  if (step.to == 'sent') return redirect(step.href, step.status)
  let { space, read: routing } = step
  if (routing.releaseViews?.length) {
    let views = new Map<string, ServingIndex>()
    await Promise.all(routing.releaseViews.map(async (view) => {
      try {
        views.set(view.source, await readView(view))
      } catch (error) {
        caught(error, { request: 'read release view', source: view.source })
      }
    }))
    env = { ...env, RELEASE_VIEWS: views }
  }
  let identified = await identity()
  let { person } = identified
  let seatOf = seatOn(dir, step, person)
  // Site keeps what is the same for everyone (@yaks/serving/kept
  // `keepable`): the own files of an app anyone may read (public or open),
  // and the release
  // files of one anyone may install. From a directory copy a moment old it
  // keeps only a public app's.
  let keeps = (app: App, path: string, assets?: fileRules.Assets) =>
    keepable(app, path, assets) && !(dir.stale && app.access != 'public')
  if (step.to == 'closed') return closed(req, env, dir, space)
  // The space's old builder door, still posted to by a page drawn before
  // the New app screen asked the Operator (M-37853): its line is forwarded
  // into the person's conversation (build-door.ts `forwarded`). Its socket
  // is gone, so such a page's script falls back to posting the form.
  if (step.to == 'build') {
    if (req.method != 'POST') {
      return new Response(null, { status: 405, headers: { allow: 'POST' } })
    }
    let who = await c.time(
      'who',
      () => whoIs(req, env, seatOf, space.eid, dir),
    )
    if (!who.person) {
      return json(401, 'not_a_writer', NOBODY, signInAt(url.href, env))
    }
    if (!writes(who.role)) return json(403, 'not_a_writer', NOT_A_WRITER)
    return forwarded(env, space, req, who)
  }
  // Only the space's own people are told where a trashed app went, since a
  // stranger learning that an app was deleted here learns something that is
  // not theirs.
  if (step.to == 'binned') {
    let who = await c.time(
      'who',
      () => whoIs(req, env, seatOf, space.eid, dir),
    )
    return who.role == 'owner'
      ? binned({
        space: space.slug,
        title: step.app.title || step.app.slug,
        goes: goesOn(step.app.trashed),
      }, env)
      : nothingHere(env)
  }
  if (step.to == 'favicon') return edge ? passed() : platformIcon(env)
  let crawler = last(url.pathname)
  if (
    step.to == 'robots' || step.to == 'sitemap' ||
    step.to == 'app' && !req.headers.has(MOUNT) &&
      (crawler == 'robots' || crawler == 'sitemap') &&
      !shelf(routing.roster ?? [], nobody).mine.length
  ) {
    let word = step.to == 'app' ? crawler as 'robots' | 'sitemap' : step.to
    return edge ? passed() : await crawlerFile(req, word, env, space, routing)
  }
  if (step.to == 'index') {
    // Site keeps the stranger's view. Signed-in visitors go through the
    // kernel's access check (kept-page.ts `asked`).
    let { page, alone } = await index(
      req,
      env,
      space,
      routing.roster!,
      seatOf,
      dir,
    )
    if (!edge) return page
    return alone ? marked(keep(page, space, null, [200], alone)) : passed()
  }
  if (step.to == 'slash') {
    // Site keeps the forward as it keeps the page behind it, so a visitor
    // following one waits on no directory read and is given no cookie, and
    // the visitor's query is put back on as it is served (kept-page.ts
    // `asked`).
    // The forward may come from nobody's reading (@yaks/serving/ladder
    // `anyone`), so the person's seat is read behind it where only a seat
    // reads the app.
    let slash = redirect(step.href)
    if (person && req.method == 'GET' && step.app.worker !== '') {
      let { app } = step
      let warming = (role: Role | null) =>
        reads(mode(app.access), role) && (warmApp(env, space, app), true)
      if (!warming(null)) {
        background(
          dir.role(space, person).then(
            (role) => void warming(role),
            (error) => caught(error, { request: 'warm app', app: app.slug }),
          ),
        )
      }
    }
    if (!edge) return slash
    return keeps(step.app, '')
      ? marked(keep(slash, space, step.app, [302]))
      : passed()
  }
  let { front, bare } = step
  let app = step.app
  let path = step.path
  if (path == '/api/' + APP_SIDECAR_FOLD) {
    if (edge) return passed()
    let [{ sidecarFold }, who] = await Promise.all([
      import('./sidecar-fold.ts'),
      whoIs(req, env, () => Promise.resolve(null), space.eid, dir),
    ])
    return sidecarFold(req, dir, who.session ? who.person : null, env.CLOCK)
  }
  // The app's own MCP server (app-mcp.ts), ahead of its worker and its
  // access: its caller signs in through OAuth for this app, and is admitted
  // command by command (@yaks/connector/app-command `admits`).
  if (isDoor(path)) {
    if (edge) return passed()
    // Under the address the client asked, which is the one it signs in to: a
    // home app's pages are mounted at `/`, where its `/<app>/mcp` is not.
    let asked = new URL(req.headers.get(ADDRESS) ?? req.url)
    let at = new URL(asked.pathname.slice(0, 1 - path.length), asked.origin)
    return appMcp(
      req,
      env,
      directory(direct, { git: gitLoan(lentStore(env)) }),
      space,
      app,
      path,
      at.href,
      (who) => acting(env, space, app, who),
    )
  }
  // The app's own sign-in page (@yaks/identity/signin-page), ahead of the
  // walls a signed-out visitor meets and of the app's files and worker.
  if (path == SIGNIN_PAGE) {
    if (edge) return passed()
    // Sign-in uses the platform icon, not private release artwork.
    if (url.searchParams.has('icon')) {
      return installOut(req, env, space, app, bare, 'icon-192.png')
    }
    let { appSignInPage } = await import('./identity.ts')
    return appSignInPage(req, env, { space, app, mount: bare })
  }
  let accessFor = () =>
    appAccess(
      req,
      env,
      c,
      dir,
      visitor,
      step,
      identified,
      (request, path, who, paper) =>
        !front && !bearing(request) && !paper && !webPath(path)
          ? aheadOfApp(env, dir, step, request, who, c, edge)
          : Promise.resolve(null),
    )
  if (edge && app.access == 'friends') return passed()
  let restricted = app.access == 'friends' ? await accessFor() : null
  if (restricted instanceof Response) return restricted
  let install = installFile(path)
  if (install && (req.method == 'GET' || req.method == 'HEAD')) {
    if (
      edge && (install == MANIFEST ||
        url.searchParams.get('v') != installVersion(app))
    ) return passed()
    let access = restricted ?? (sharedFiles(app) ? null : await accessFor())
    if (access instanceof Response) return access
    let answer = await installOut(
      req,
      env,
      space,
      app,
      bare,
      install,
      access ? appReads(app.access, access.who) : sharedFiles(app),
    )
    return edge && answer.headers.get('cache-control')?.includes('immutable')
      ? marked(keep(answer, space, app))
      : edge
      ? passed()
      : restricted
      ? reporting(answer, req, bare, app)
      : answer
  }
  if (path == APP_WARM && (req.method == 'HEAD' || req.method == 'GET')) {
    if (edge) return passed()
    let { role } = await appRoleStanding(
      env,
      space,
      app,
      routing.role,
      person ? routing.grants?.get(app.eid) : undefined,
    )
    if (app.worker !== '' && (restricted || reads(mode(app.access), role))) {
      warmApp(env, space, app)
    }
    return new Response(null, {
      status: 204,
      headers: { 'cache-control': 'no-store' },
    })
  }
  // The app's own worker, coming back through its service binding for its
  // store or its files (dispatch.ts): the grant says who it is acting as, so
  // there is no cookie to read — and a request holding one is never sent back
  // to the worker, which is what keeps `env.FILES.fetch('/index.html')` from
  // being a loop.
  // A sandboxed app (installed.ts): its page's own requests arrive with its
  // page token leading the path, `/<app>/~<token>/…`. The segment is taken
  // off here, so everything below — the app's worker included — sees the
  // clean address. A top-level navigation to one (a link the page followed,
  // its own address copied) goes to the clean address instead, which loads
  // the page afresh and never shows a token in the address bar. On an app
  // that is not sandboxed the segment names nothing.
  let walls = sandboxed(app)
  // A file the app published (public-files.ts) answers its address before
  // anything of the app's own runs: the home router, the worker, the private
  // gate. The app's row, read above, lists the paths it published at, so a
  // request anywhere else asks nothing more. One at a listed path asks for
  // its row straight from the directory, so a walk over many addresses
  // leaves its serving copy alone. The file's own row is read fresh. Only
  // HTML varies by sign-in, for its badge and feedback pill.
  let open = walls || !app.publishing?.length || !!agentPage(req, path) ||
      (!sharedFiles(app) && iconPath(fileRules.decoded(path) ?? ''))
    ? null
    : await c.time('public', () =>
      publicFile(
        {
          req,
          env,
          dir: directory(direct, { git: gitLoan(lentStore(env)) }),
          space: space!,
          app: app!,
          at: bare,
        },
        path,
        dir.stale,
      ))
  if (open) {
    let html = open.headers.get('content-type')?.startsWith('text/html')
    if (html) {
      let signed = person && !edge
        ? await whoIs(req, env, () => Promise.resolve(null), space.eid, dir)
        : nobody
      open = pinnedPage(
        pageWithPartials(open, partialsFor(env, space, app)),
        bare,
        app,
        '',
        !local(app),
        new HTMLRewriter(),
        { at: bare, version: installVersion(app) },
      )
      open = await reported(
        env,
        bare,
        copyPage(
          open,
          await copyFor(env, space!, app, copyReq, bare),
          req.headers.get(ADDRESS) ?? req.url,
          app.version ?? undefined,
        ),
        app.version ?? 0,
        {
          ...seenBadge(
            badged(space, app, env, req.headers.get(ADDRESS)),
            signed,
          ),
          ...sidecarOf({ ...signed, sidecar: routing.sidecar }),
          eid: app.eid,
        },
        APP,
        req.headers.get(ADDRESS) ?? req.url,
      )
    }
    let page = reporting(open, req, bare, app)
    if (edge) {
      return keep(page, space, app, undefined, html ? 'stranger' : undefined)
    }
    return shown(env, req, page, seen(space, app), !!person)
  }
  // The legacy root base applies to worker-backed apps too. A crawler can
  // otherwise receive the same shell at each nested address and load its
  // uploads and data again from every one.
  if (
    app.rooted && !walls && !person && !bearing(req) &&
    (req.method == 'GET' || req.method == 'HEAD') &&
    fence.loopedFromRoot(path)
  ) {
    let none = new Response(null, { status: 404 })
    return edge ? marked(keep(none, space, app, [404])) : none
  }
  // Nor does the gateway ask Site about the addresses of an app it keeps
  // nothing of for a while. An app with a worker may declare the paths it is
  // asked about (its release's `assets`), and every other path is its files'.
  // Fixed assets and uploads have their own door, including any release
  // settings it needs to check access. Site can classify them from the path.
  let fixedBytes = fixed(path) || uploaded(path)
  let data = edge && publicRead(path)
  if (
    data && (person || app.fence || dir.stale || !publicData(app, req, path))
  ) {
    return passed(true)
  }
  let assets = fixedBytes || data ? undefined : await declaredOf(env, app)
  let sharedWorker = app.worker !== '' && mode(app.access) == 'public' &&
    !!app.version && !walls && !fixedBytes &&
    assets?.cache_worker !== false && assets?.cache_worker?.length !== 0
  let edgeWorker = edge && sharedWorker && !person && !dir.stale &&
    !app.fence && fence.cacheWorker(assets, path)
  if (edge && !data && !edgeWorker && !keeps(app, path, assets)) {
    return passed()
  }
  if (
    !edge && !fixedBytes && !sharedWorker &&
    !keepable(app, undefined, assets)
  ) {
    unkept(req, env, bare, c)
  }
  let calendarToken = /^\/calendar\/([a-zA-Z0-9_-]+)\.ics$/.exec(path)?.[1]
  if (path == '/calendar.ics' || calendarToken) {
    if (edge) return passed()
    // The app's own worker answers its feed first, as it answers every other
    // address of its own (rung 2): the township's adds its meetings. Its 404
    // passes to the platform's feed of the app's `event` rows, as a page's
    // passes to its files. Never the worker's own request coming back, which
    // would ask it again, and a sandboxed app's worker hears no cookie's
    // person: its page tokens are what open it.
    let own = bearing(req) ? null : await c.time('worker', async () =>
      ran(
        env,
        space!,
        app!,
        req,
        restricted?.who ?? (walls
          ? { person: null, role: null }
          : await whoIs(req, env, seatOf, space!.eid, dir)),
      ))
    if (own && own.status != 404) {
      return restricted ? reporting(own, req, bare, app) : own
    }
    await own?.body?.cancel()
    let { calendarOut } = await import('./calendar.ts')
    return reporting(
      await calendarOut(req, env, space, app, calendarToken, !!restricted),
      req,
      bare,
      app,
    )
  }
  let access = restricted ?? await accessFor()
  if (access instanceof Response) return access
  ;({ req, url, path, app } = access)
  let {
    who: visitorWho,
    itself,
    opened,
    at,
    visit: stayed,
    minted,
    appHandle,
    sampleVisitor,
  } = access
  let who = visitorWho
  let format = !itself && agentPage(req, path)
  let guide = () =>
    format
      ? agentAnswer(req, path, format, {
        app,
        who,
        readOnly: who.appToken?.readOnly,
        mount: bare,
        address: req.headers.get(ADDRESS) ?? req.url,
        host: env,
        declaration: () => declarationOf(env, space, app),
        assets: () => releaseAssets(env, app.source),
        query: () => queryAnswer(env, dir, c, step, access, visitor),
      })
      : null
  // An app worker can serve its own JSON at an extensionless address.
  // Only negotiate its HTML. A scoped credential never reaches that worker.
  let negotiate = format && !companion(path) && !who.appToken &&
    app.worker !== '' && fence.workerFirst(assets, path)
  if (format && !negotiate) {
    let answer = await guide()
    if (answer) return answer
  }
  let visit = stayed
  let theirs = step.app
  let to = door({
    path,
    method: req.method,
    who,
    access: app.access,
    itself: !!itself,
    worker: app.worker !== '',
  })
  if (to.to == 'refused') {
    return json(
      to.status,
      to.code,
      to.says ?? SAYS[to.code],
      to.signIn ? appSignIn(req, env, app) : undefined,
    )
  }
  if (to.to == 'seen') {
    if (edge) return passed()
    let { pageRan } = await import('./views.ts')
    return await pageRan(env, req, {
      app: app.eid,
      space: space.slug,
      slug: app.slug,
    })
  }
  if (to.to == 'data') {
    if (edge) return passed()
    if (to.part == 'interaction') {
      return (await import('./page-report.ts')).interactions(
        req,
        env,
        `${space.slug}/${app.slug}`,
      )
    }
    if (to.part == 'sign-in') return redirect(appSignIn(req, env, app), 303)
    if (to.part == 'nothing') return nothingHere(env)
    if (to.part == 'script') return platformFile(req, env, '/data.js')
    if (to.part == 'asset') return dataAsset(req, env, to.name)
    let at = bare.replace(/\/$/, '')
    return await reported(
      env,
      at || '/',
      editor(env, {
        skin: who.skin,
        app: app.title || app.slug,
        at,
        words: (await declarationOf(env, space, app)).vocab,
        version: env.CF_VERSION_METADATA?.id ?? '',
      }),
      app.version ?? 0,
      { badge: null },
    )
  }
  if (to.to == 'web') {
    return to.asset
      ? webAsset(req, env, to.asset)
      : webPage(req, env, url.pathname.slice(0, -path.length), who.person!)
  }
  // A sandboxed app's answers, every one, are walled (installed.ts).
  let wall = (res: Response) => walls ? walled(res) : res
  if (to.to == 'api') {
    let apiPath = to.door
    // The home app's pages at its own address count the funnel's steps as they
    // do at the apex (apex.ts).
    if (
      (path == '/api/click' || path == '/api/loaded') &&
      platformSpace(space) && app.slug == HOME_APP
    ) {
      if (edge) return passed()
      let funnel = await import('@yaks/visits/funnel-step')
      let { takerOf } = await import('@yaks/visits/own-network')
      let count = path == funnel.CLICKED ? funnel.clicked : funnel.loaded
      return count(req, {
        env,
        taker: (req) =>
          takerOf(req, who.person ?? null, {
            dir,
            secret: env.SESSION_SECRET,
          }),
        mount: bare,
      })
    }
    if (apiPath == '/query') {
      if (!edge) return queryAnswer(env, dir, c, step, access, visitor)
      if (!data) return passed(true)
      let answer = await queryStore(
        apiAsk(req, env, dir, space, app, apiPath, who),
        dir,
        c,
        true,
      )
      return marked(
        keep(
          reporting(answer, req, at, app),
          space,
          app,
          [200],
          undefined,
          data,
        ),
      )
    }
    // A worker coming back with a grant for a visit's store holds no app
    // role, just like the browser it answered.
    let writing = apiPath == '/apply' && req.method == 'POST'
    let first = writing && !edge
      ? sampleVisitor ??
        (visit == 'sample' ? { via: who.via!, person: who.person } : null)
      : null
    let answerApi = () =>
      api(
        req,
        env,
        dir,
        space!,
        { app: app!, who },
        {
          app: theirs,
          who: minted == appHandle ? atApp(who) : { ...who, role: null },
        },
        apiPath,
        c,
        at,
        !who.appToken && !itself && !opened?.attached && (!walls || !!opened),
        visitor,
        first
          ? (request) =>
            c.time('birth', () => birth(env, request, space!, theirs, first))
          : undefined,
      )
    // Upload representations get a short keep revalidated against their rows;
    // release assets and platform modules are kept as pages are.
    if (edge) {
      if (!data && !fixed(path) && !uploaded(path)) return passed()
      return marked(
        keep(
          reporting(
            await answerApi(),
            req,
            at,
            app,
          ),
          space,
          app,
          data || uploaded(path) ? [200] : [200, 302, 404],
          undefined,
          data || undefined,
        ),
      )
    }
    // A stranger's reads are held to a rate per source (@yaks/workerd/rate), here and
    // before the store, so a refused one is never a store request the space's
    // meter counts. Not the space's people, and not the app's own worker,
    // which is already somebody's request.
    //
    // A file read by its address, an upload or a release's asset, is a static
    // file, like the app's own pages, which the rate never counted: a page of
    // three hundred thumbnails is one stranger's ordinary visit, and a refused
    // image is a broken page.
    if (
      !await apiAllowed(req, path, who.person, !!itself, env.API_RATE)
    ) {
      return wall(reporting(tooMany(), req, at, app))
    }
    let answer = await c.time('api', answerApi)
    if (
      (answer.ok || answer.status == 101) && !who.administrative &&
      recordsUse(req) &&
      ([
        '/query',
        '/apply',
        '/command',
        '/ws',
        '/storage',
        '/choose',
        '/pay/checkout',
        '/pay/give',
        '/pay/fundraiser',
      ].includes(apiPath) ||
        apiPath.startsWith('/blob') || apiPath.startsWith('/files/') ||
        apiPath.startsWith('/save'))
    ) scheduleBy(lentStore(env), who, app.eid)
    return wall(reporting(answer, req, at, app))
  }
  if (to.form != null) {
    if (edge) return passed()
    // The store shows a form it holds, and only that it holds one matters
    // here. The form is the app's own, whatever store a stranger's visit
    // serves the page from.
    let found = await appStore(env.STORE, space, theirs, env).consume(
      `${FORM}${encodeURIComponent(to.form)}`,
      async (r) => {
        await r.body?.cancel()
        return r.ok ? null : r.status
      },
      {},
      KERNEL,
    )
    if (found) return json(found, 'not_found')
  }
  let mayRead = to.seen == 'page'
  if (!mayRead && iconPath(fileRules.decoded(path) ?? '')) {
    if (path == '/favicon.ico') return platformIcon(env)
    return nothingAt(path, env)
  }
  // A compiled module or a page's pack, named by its content (`?v=`), is the
  // same bytes at every app's address (@yaks/serving/kept `moduleAt`), so
  // neither the app's access nor its worker has anything to decide about it:
  // a page a private app's worker hands a guest loads its scripts. A name
  // nothing is kept under goes on to the worker and the files, as does every
  // one Site's cache asks about.
  let script = !edge && moduleNamed(req, path)
  if (script) {
    let got = await c.time(
      'module',
      () => files.door(env).fetch(new Request(moduleAt(script))),
    )
    let module = await moduleServed(req, got, sharedFiles(app))
    if (module) return wall(module)
  }
  // An icon loaded by an address that names no version, or an old one (an
  // older page, a manifest, a list drawn from a row without its release),
  // moves to the address the browser keeps, whoever wrote the link, before
  // any worker is asked.
  let icon = !itself && path == '/icon.png' && loadsAsset(req) &&
      ['GET', 'HEAD'].includes(req.method)
    ? await iconAsked(req, env, space, app)
    : null
  if (icon && !icon.named) {
    if (who.person && mayRead && app.worker !== '') warmApp(env, space, app)
    let page = reporting(redirect(icon.at(at), 307), req, at, app)
    return edge ? marked(keep(page, space, app, [307])) : wall(page)
  }
  // A release can give its static files to everyone while its worker and
  // store keep their own access rules. Old page links move to the same bytes,
  // where the worker would be asked for them or the visitor refused; the
  // files door serves them as they are to everyone else.
  if (
    !itself && path != '/icon.png' && !fileRules.page(path) &&
    (!mayRead || path != `/${MANIFEST}` || !url.search) &&
    ['GET', 'HEAD'].includes(req.method) && (app.worker !== '' || !mayRead)
  ) {
    let assets = await releaseAssets(env, app.source)
    let asset = releaseAsset(assets, path)
    if (asset?.public) {
      let page = reporting(
        assetRedirect(req, at, path, asset, assets),
        req,
        at,
        app,
      )
      return edge ? marked(keep(page, space, app, [307])) : wall(page)
    }
  }
  // Both at once, because they are two halves of one answer and neither
  // needs the other's result (T-33176). The app's own worker answers first
  // where it has one and the file is what it falls back to, so asking the
  // dispatch namespace and only then the bucket cost two round trips end to
  // end — and almost every app has no worker at all, so almost every page
  // paid the first one purely to be told so. Started together, a page costs
  // the longer of the two rather than their sum.
  //
  // The wasted read is the rare case — an app whose worker answers — and it
  // is one small GET. The `catch` is there because a promise nobody awaits
  // must not surface as an unhandled rejection.
  // The page's copy, read once for whichever answers it: the files' page, or
  // the worker's, while it runs. A page the worker asked for is filled with
  // the worker's answer, so it is read none.
  let copy = !itself && fileRules.page(path)
    ? copyFor(env, space, app, copyReq, bare)
    : null
  let readFile = () =>
    mayRead
      ? asset(
        req,
        env,
        space,
        app,
        who,
        path,
        at,
        c,
        copy,
        bare,
        walls ? () => storing(env, space!, app!, who, at) : undefined,
        itself || dir.stale || !who.person
          ? undefined
          : () => wake(lentStore(env), storeName(space!, app!)),
      )
      : null
  let file = edgeWorker ? null : readFile()
  file?.catch(() => {})
  // The worker runs ahead of the page's gate (@yaks/serving/ladder `behind`).
  // What it may do as the app is `env.APP` and nothing else; its `env.STORE`
  // is still the visitor, so a worker that only passes a store read on
  // refuses exactly what the page would have.
  let working = app.worker !== '' && !fromAppGuide(req, path) &&
    fence.workerFirst(assets, path)
  if (
    who.person && mayRead && !itself && app.worker && working &&
    req.method == 'GET' &&
    fileRules.page(path)
  ) {
    // The worker can query its store before the page is sent.
    wake(lentStore(env), storeName(space, app))
  }
  let own = itself || !working
    ? null
    : await c.time('worker', () =>
      ran(env, space!, app!, req, who, {
        browsers: browserClaims(routing, person, who),
        shared: edgeWorker,
      }))
  // A write the app's worker took from somebody with no seat: its customer. A
  // command run at `./api/command` is kept where it runs.
  if (
    own && own.status < 400 && !path.startsWith('/api/') &&
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
  ) await usedBy(env, app, who)
  if (
    negotiate && (!own || own.status == 404 ||
      own.headers.get('content-type')?.startsWith('text/html'))
  ) {
    let answer = await guide()
    if (answer) {
      await own?.body?.cancel()
      await (await file)?.body?.cancel()
      return answer
    }
  }
  let workerAge = edgeWorker && own && own.status != 404 ? workerMaxAge(own) : 0
  if (edgeWorker && own && own.status != 404 && !workerAge) {
    await own?.body?.cancel()
    return passed()
  }
  // A write the worker made for a stranger on the sample gave them a store of
  // their own: their browser is told it holds one, and the page that
  // asked that its store moved, as the page's own write tells them.
  if (own && visit == 'sample' && !['GET', 'HEAD'].includes(req.method)) {
    let mine = await visitOf(ledgerOf(env), who.via!, theirs.eid)
    if (mine && !mine.adopted) {
      tellBorn(visitor, who.via!, theirs.eid)
      own = new Response(own.body, own)
      own.headers.set(MOVED, '1')
    }
  }
  // A visitor who can open the storefront can install it with a generated
  // manifest. Its artwork still needs app access.
  let start = !mayRead && own?.status == 404 && path == `/${MANIFEST}`
    ? installStart(req, path)
    : null
  if (start && await storefront(start, env, space, app, who)) {
    await own?.body?.cancel()
    return wall(reporting(
      await installOut(req, env, space, app, bare, MANIFEST),
      req,
      at,
      app,
    ))
  }
  // The worker's 404 is its pass, and the files answer behind it.
  let answering = await behind({
    worker: !own ? 'none' : own.status == 404 ? 'pass' : 'answer',
    seen: to.seen,
    held: () => held(env, space, app, path),
  })
  if (answering == 'sign-in' || answering == 'shut') {
    await own?.body?.cancel()
    if (
      front && url.pathname == '/' && !req.headers.has(MOUNT) && !who.role &&
      routing.roster
    ) {
      return (await index(req, env, space, routing.roster, seatOf, dir)).page
    }
    // A browser asks for /favicon.ico whether or not the app is open to it,
    // and a sign-in page is no icon: the platform's icon answers (T-4422).
    if (url.pathname == '/favicon.ico') return platformIcon(env)
    if (!itself && (req.method == 'GET' || req.method == 'HEAD')) {
      if (path == `/${MANIFEST}`) {
        return installOut(req, env, space, app, bare, MANIFEST)
      }
    }
    if (answering == 'sign-in') {
      return redirect(appSignIn(req, env, app), 303)
    }
    return await shut(
      env,
      dir,
      space,
      app,
      { person: who.person!, role: who.role, guest: who.guest },
      bare,
    )
  }
  let page = answering == 'files'
    ? await (edgeWorker ? readFile() : file) ?? own ??
      nothingHere(env)
    : own!
  if (page != own) await own?.body?.cancel()
  // File pages already pass through woven(). Worker pages use the same
  // reporter, streamed, with what they load of the release's files moved to
  // the release (`kept`); a worker's stylesheet and its other files are
  // kept the same way.
  let worker = page == own
  // A worker handing over the release's own icon at its named address gives
  // the bytes that name stands for, kept as the platform keeps its own.
  if (
    worker && icon?.named && page.status == 200 &&
    page.headers.get('etag') == icon.etag
  ) {
    page = new Response(page.body, page)
    page.headers.set('cache-control', icon.cache)
  }
  // The Files validator identifies the release's original bytes before
  // kept() rewrites CSS and gives it a validator of its own.
  if (!itself) {
    page = await releasedAlias(
      req,
      () => releaseAssets(env, app.source),
      (sha) => r2RawObjects(env.BLOBS).open(pinnedAsset(sha)),
      at,
      path,
      page,
    )
  }
  if (worker && iconPath(fileRules.decoded(path) ?? '') && !sharedFiles(app)) {
    page = new Response(page.body, page)
    page.headers.set('cache-control', 'private, no-store')
  }
  if (worker) {
    if (fence.sitemapPath(path)) {
      let links = await pageLinksAt(
        env,
        app,
        at,
        req.headers.get(ADDRESS) ?? req.url,
      )
      page = fence.sitemapResponse(path, page, links)
    }
    if (!itself) page = pageWithPartials(page, partialsFor(env, space, app))
    page = await kept(req, env, app, at, bare, page)
    if (!itself && path == `/${MANIFEST}` && req.method == 'GET') {
      page = await paintedManifest(req, page, app)
    }
  }
  if (
    worker && page.body &&
    page.headers.get('content-type')?.startsWith('text/html')
  ) {
    let words = await (copy ?? copyFor(env, space, app, copyReq, bare))
    page = await reported(
      env,
      at,
      copyPage(
        !itself && page.status == 200
          ? pinnedPage(
            page,
            at,
            app,
            '',
            !local(app),
            new HTMLRewriter(),
            { at: bare, version: installVersion(app) },
          )
          : page,
        words,
        req.headers.get(ADDRESS) ?? req.url,
        app.version ?? undefined,
      ),
      app.version ?? 0,
      { ...wearing(req, space, app, env, who), eid: app.eid },
      appPreview(app, bare),
      req.headers.get(ADDRESS) ?? req.url,
      await pageLinksAt(env, app, at, req.headers.get(ADDRESS) ?? req.url),
    )
  }
  mutable(req, app, page)
  // Rung 4, and it is last rather than fourth in the code because rungs 3 and
  // 5 are the one call above.
  let word = indexes(url.pathname, page.status)
  if (word) {
    await page.body?.cancel()
    return edge
      ? passed()
      : word == 'index'
      ? (await index(req, env, space, routing.roster!, seatOf, dir)).page
      : word == 'favicon'
      ? platformIcon(env)
      : await crawlerFile(req, word, env, space, routing)
  }
  // Site's page is counted by the gateway that sends it (page-cache.ts). A
  // member's is never kept: it is woven for them (`wearing`).
  if (edge) {
    // A worker can answer even where its anonymous 404 let the file serve.
    // The signed-in request must still run it with that person's standing.
    if (edgeWorker && !worker) workerAge = 300
    return marked(
      keep(
        reporting(page, req, at, app),
        space,
        app,
        !worker && page.status == 308 ? [308] : undefined,
        aloneOf(who) ?? undefined,
        undefined,
        workerAge || undefined,
      ),
    )
  }
  // Count the page served (views.ts, T-34496). Last, once, and only for
  // what an app answered: the `/api/` doors returned above, a file that is not
  // HTML is not a page, and the platform's own pages — the space index, the
  // trash, a wrong address — never come back through here.
  page = shown(env, req, page, seen(space, app), !!who.person)
  // An icon drawn on a roster is no use of its app: counted, every app a
  // side lists was posted to the platform store each time it was drawn.
  if (page.status < 400 && path != '/icon.png') {
    scheduleBy(lentStore(env), who, app.eid)
  }
  if (page.headers.has(LANGUAGES)) {
    page = new Response(page.body, page)
    page.headers.delete(LANGUAGES)
    page.headers.append('vary', 'Accept-Language, Cookie')
  }
  return wall(reporting(page, req, at, app))
}

// Who a sandboxed app's request is (installed.ts). Its page token, from the
// path or a bearer, names the person, and their role is read live — the token
// carries none. Without one, the app's `/api/` hears nobody, whatever cookie
// came: only its page load reads the cookie, and that is what mints the token.
let presented = async (
  req: Request,
  env: Env,
  roleOf: (person: string) => Promise<Role | null>,
  space: Space,
  store: string,
  token: string | undefined,
  path: string,
  dir?: Directory,
  reaches?: Reaches,
): Promise<Who> => {
  let sent = token ?? bearerOf(req)
  if (!sent) {
    return path.startsWith('/api/')
      ? nobody
      : whoIs(req, env, roleOf, space.eid, dir)
  }
  let p = env.SESSION_SECRET ? await paged(sent, env, store, reaches) : null
  if (p?.attached && !opens(path)) return nobody
  if (!p) return whoIs(req, env, roleOf, space.eid, dir)
  if (!p.person) {
    return {
      ...nobody,
      until: p.exp,
      ...(p.via ? { via: p.via } : {}),
    }
  }
  return {
    person: p.person,
    role: await roleOf(p.person),
    until: p.exp,
    ...(p.session ? { session: p.session } : {}),
    ...(p.render ? { render: p.render } : {}),
    ...(p.via ? { via: p.via } : {}),
  }
}

// What a sandboxed page is given to keep things in (installed.ts `stored`):
// the person's saved keys, read from the app's own store, or none for a
// visitor who is not signed in, whose storage lasts as long as the page. A
// draft's preview is walled the same way (preview.ts), so it is given the
// same, from the preview's own store.
export let storing = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  at: string,
) => {
  if (!who.person && !(app.shows && app.branch != null && who.via)) {
    return stored(at, {}, false)
  }
  let keys = await appStore(env.STORE, space, app, env).consume(
    '/storage',
    async (r) => {
      if (r.ok) return await r.json() as Record<string, string>
      await r.body?.cancel()
      return {}
    },
    {},
    vouched(who),
  )
  return stored(at, keys, true)
}
