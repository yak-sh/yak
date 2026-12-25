import { type AppServing, appServing } from '@yaks/serving/app-serving'
import { appAccess, queryAnswer, routeApp } from './app-access.ts'
import { visitReads } from '@yaks/serving/app-access'
import type {
  Answer as AnswerOf,
  Asked as AskedOf,
} from '@yaks/serving/api-answers'
import type { FirstWrite } from '@yaks/serving/store-api'
import { apiAsk, rejection } from '@yaks/serving/api-answers'
import { named, queried, queryStore, storeApi } from './store-api.ts'
import { asset, kept, nothingAt, reported } from './app-pages.ts'
import {
  copyFor,
  releaseAssets,
  releaseServing,
  sharedFiles,
} from '@yaks/serving/app-release'
import { cornerOf, editsCopy } from '@yaks/serving/page-corner'
import { lentStore } from './machine.ts'
import { gitLoan } from '@yaks/directory/directory-git'
import type { Given, Handed } from '@yaks/connector/app-command'
import { appRoleStanding } from './directory.ts'
import { releasesPrefix } from '@yaks/blob/file-root'
import { carried, fitted, unpacked } from '@yaks/visits/arrival'
import {
  ADDRESS,
  decodedPath,
  shownRoot,
  signInAt,
} from '@yaks/platform/routes'
import { copyOf } from '@yaks/directory/directory-copy'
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
import { url as hostUrl } from '@yaks/platform/host'
import { r2RawObjects, releasedBytes } from '@yaks/platform/bucket'
import { splashAsked, splashPrefix } from '@yaks/serving/splash'
import { forwarded, NOBODY, NOT_A_WRITER } from './build-door.ts'
import { client } from './sheets.ts'
import { apiOut } from '@yaks/serving/asset-url'
import { unchanged } from '@yaks/serving/app-file'
export { folderMove } from '@yaks/serving/app-file'
import {
  addressed as pinnedAsset,
  assetPath,
  fingerprintPath,
  SHA,
} from '@yaks/platform/versions'
import { publicPath } from '@yaks/platform/fingerprint'
import { etagOf, otherThanAsset } from '@yaks/serving/asset-response'
import { releaseAsset, versionedAsset } from '@yaks/serving/release-asset'
import { keptAsset } from '@yaks/release/release-files'
import * as files from '@yaks/serving/file-reads'
import * as fileRules from '@yaks/platform/file-rules'
import { copyHeaders } from '@yaks/serving/page-copy'
import { door as publicDoor } from '@yaks/serving/public-files'
import {
  appStore,
  type Directory,
  directory,
  url as urlOf,
} from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import * as dirPart from './directory.ts'
import { ahead, ran } from './dispatch.ts'
import { itsApp } from '@yaks/release/app-worker-grant'
import { bound, type Env } from './env.ts'
import { warmApp } from './app-warm.ts'
import { pilled, standing } from './gallery-row.ts'
import { bodyOf, prefixed, rangedOpen, stage } from '@yaks/blob'
import { declarationOf } from './declaration.ts'
import { metaOf } from '@yaks/store/meta'
import { FILED } from '@yaks/api/headers'
import { batched, lined, minted } from '@yaks/store/page-wire'
import {
  binned,
  editor,
  invitedTo,
  joinable as joinPage,
  nothingHere,
  spaceBinned,
  spaceIndex,
} from './pages.ts'
import {
  browsing,
  sessionPerson,
  sessionReading,
  type Who,
  whoIs,
} from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { agentAnswer, appActs } from '@yaks/connector/app-agent'
import { json, MEMBER, SAYS } from '@yaks/tracker/refused'
import { mint } from '@yaks/graph/identity'
import { edits, mode, writes } from '@yaks/member'
import { ACROSS } from '@yaks/store/door'
import { type Clock } from '@yaks/workerd/timing'
import { asked, data as edgeData, shown } from './page-cache.ts'
import { browserImmutable } from '@yaks/serving/kept'
import { immutable } from '@yaks/platform/answers'
import { noted } from './unseen.ts'
import { appCodes, appReads } from '@yaks/member/app-authority'
import { offeredSource } from '@yaks/visits/visit-serving'
import { ledgerOf } from './visit.ts'
import { born } from './visit-birth.ts'
import { fullFiles } from './usage.ts'
import { scheduleBy } from '@yaks/directory/used'
import { wake } from '@yaks/store/starting'
import { refuse } from '@yaks/tools/arguments'
import type { PoolCtx } from './declared.ts'
import { CallError } from '@yaks/tools/errors'
import { routes as commandRoutes } from '@yaks/tools/routes'
import { commandIn, commandsIn, toolsOf, usedBy } from './app-command.ts'
import { appMcp, isDoor } from './app-mcp.ts'
import type { Reply } from '@yaks/connector/app-command'
import { sandboxed, stored } from '@yaks/platform/installs'

/** An app's platform door, within its /api/ prefix. */
export type Asked = AskedOf<Env>

/** An app door, or null when the path belongs elsewhere. */
export type Answer = AnswerOf<Env>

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
  // Publishing a file to anyone (@yaks/serving/public-files) is the same member's act as
  // writing the app's files, and listing them is too: what this app put on
  // the public web is its members' business.
  if (path == '/public' || path.startsWith('/public/')) {
    if (!appCodes(who) || sandboxed(app)) return refuse()
    return await publicDoor(
      {
        req,
        env,
        dir,
        space,
        app,
        at: mount,
        room: (space, writes) => fullFiles(env, space, writes),
      },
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

export let { fetch, query, edged, index, closed, shut }: AppServing<Env> =
  appServing<Env>({
    routeApp,
    appAccess,
    queryAnswer,
    whoIs,
    appRoleStanding,
    ledgerOf,
    urlOf: (space, app, env) => urlOf(space, app, env),
    used: (env, who, app) => scheduleBy(lentStore(env), who, app),
    nothingHere,
    nothingAt,
    reported,
    asset,
    kept,
    asked,
    shown,
    data: edgeData,
    wake: (env, store) => wake(lentStore(env), store),
    queryStore,
    store: (env, space, app) => appStore(env.STORE, space, app, env),
    fresh: (env) =>
      directory(bound(env.DIRECTORY, dirPart.fetch, env), {
        git: gitLoan(lentStore(env)),
      }),
    api,
    ran,
    ahead,
    warmApp,
    usedBy,
    born: (env, space, app, via, person) => born(env, space, app, via, person),
    storing,
    browsing,
    joinable: async (...asked) =>
      (await import('./join-eligibility.ts')).joinable(...asked),
    isMcp: isDoor,
    mcp: (req, env, space, app, path, base) =>
      appMcp(
        req,
        env,
        directory(bound(env.DIRECTORY, dirPart.fetch, env), {
          git: gitLoan(lentStore(env)),
        }),
        space,
        app,
        path,
        base,
        (who) => acting(env, space, app, who),
      ),
    manage: async (req, env, c) => {
      let { manage } = await c.time(
        'manage_modules',
        () => import('./manage.ts'),
      )
      return manage(req, env, c)
    },
    build: (req, env, space, who) =>
      !who.person
        ? json(401, 'not_a_writer', NOBODY, signInAt(req.url, env))
        : !writes(who.role)
        ? json(403, 'not_a_writer', NOT_A_WRITER)
        : forwarded(env, space, req, who),
    sidecarFold: async (req, env, dir, person) =>
      (await import('./sidecar-fold.ts'))
        .sidecarFold(req, dir, person, env.CLOCK),
    appSignInPage: async (...asked) =>
      (await import('./identity.ts')).appSignInPage(...asked),
    calendarOut: async (...asked) =>
      (await import('./calendar.ts')).calendarOut(...asked),
    pageRan: async (env, req, at) =>
      (await import('./views.ts')).pageRan(env, req, at),
    interactions: async (...asked) =>
      (await import('./page-report.ts')).interactions(...asked),
    guide: async (req, env, path, format, { space, app, who, mount, query }) =>
      await agentAnswer(req, path, format, {
        app,
        who,
        readOnly: who.appToken?.readOnly,
        mount,
        address: req.headers.get(ADDRESS) ?? req.url,
        host: env,
        declaration: () => declarationOf(env, space, app),
        assets: () => releaseAssets(env, app.source),
        query,
      }),
    editor: async (env, space, app, at, skin) =>
      editor(env, {
        skin,
        app: app.title || app.slug,
        at,
        words: (await declarationOf(env, space, app)).vocab,
        version: env.CF_VERSION_METADATA?.id ?? '',
      }),
    untrashSpace: async (...asked) =>
      (await import('./erase.ts')).untrashSpace(...asked),
    spaceRobots: async (origin, listed) =>
      (await import('./seo.ts')).spaceRobots(origin, listed),
    pill: (app) => standing(app) == 'listed' ? pilled('listed') : '',
    spaceIndex,
    spaceBinned,
    binned,
    invitedTo,
    joinPage,
  })
