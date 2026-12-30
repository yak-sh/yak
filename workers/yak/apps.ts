import { appDoors } from '@yaks/serving/app-doors'
import { releaseDoors } from '@yaks/serving/release-doors'
import { type AppServing, appServing } from '@yaks/serving/app-serving'
import { appAccess, queryAnswer, routeApp } from './app-access.ts'
import type {
  Answer as AnswerOf,
  Asked as AskedOf,
} from '@yaks/serving/api-answers'
import type { FirstWrite } from '@yaks/serving/store-api'
import { apiAsk } from '@yaks/serving/api-answers'
import { named, queried, queryStore, storeApi } from './store-api.ts'
import { asset, kept, nothingAt, reported } from './app-pages.ts'
import { releaseAssets } from '@yaks/serving/app-release'
import { cornersAt } from '@yaks/serving/page-corner'
import { pageStorage } from '@yaks/serving/page-storage'
import { appActing } from '@yaks/connector/app-acts'
import { lentStore } from '@yaks/platform/hosted-children'
import { gitLoan } from '@yaks/directory/directory-git'
import { appRoleStanding } from './directory.ts'
import { ADDRESS } from '@yaks/platform/routes'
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
// script (@yaks/tracker/page), every app response carries `Reporting-Endpoints`
// and `NEL` so the browser itself reports CSP violations, crashes,
// deprecations and network errors, and both land on `POST /api/report`, which
// writes the same `exception` entity a route that threw does, by the rules
// every page's report door keeps (@yaks/tracker/report `door`). Rate-limited
// per app: a page in a loop is a bug to see once, not a write flood. What the
// door refused on purpose never becomes one (@yaks/tracker/report `meant`): a
// signed-out visitor sent to sign in is the platform working.
import { storeSend } from './build-door.ts'
import { oldDoor } from '@yaks/operator/operator-old-door'
export { folderMove } from '@yaks/serving/app-file'
import { keptAsset } from '@yaks/release/release-files'
import { appStore, directory, url as urlOf } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import * as dirPart from './directory.ts'
import { ahead, ran } from './dispatch.ts'
import { itsApp } from '@yaks/release/app-worker-grant'
import { bound, type Env } from './env.ts'
import { warmApp } from './app-warm.ts'
import { pilled } from '@yaks/gallery/reputation-view'
import { standing } from '@yaks/gallery/gallery-review'
import { declarationOf } from './declaration.ts'
import {
  binned,
  invitedTo,
  joinable as joinPage,
  nothingHere,
  spaceBinned,
  spaceHome,
  spaceIndex,
} from '@yaks/site/status-pages'
import { editor } from '@yaks/site/data-page'
import { browsing, sessionReading, whoIs } from './session.ts'
import { sessionPerson } from '@yaks/identity/session'
import type { Who } from '@yaks/platform/caller'
import { agentAnswer, appActs } from '@yaks/connector/app-agent'
import { type Clock } from '@yaks/workerd/timing'
import { asked, data as edgeData, shown } from './page-cache.ts'
import { noted } from './unseen.ts'
import { ledgerOf } from './visit.ts'
import { born } from './visit-birth.ts'
import { fullFiles } from './usage.ts'
import { scheduleBy } from '@yaks/directory/used'
import { wake } from '@yaks/store/starting'
import type { PoolCtx } from './declared.ts'
import { commandIn, commandsIn, toolsOf, usedBy } from './app-command.ts'
import { appMcp } from './app-mcp.ts'
import { isDoor } from '@yaks/connector/app-mcp-door'
import type { Acts } from '@yaks/connector/app-command'

/** An app's platform door, within its /api/ prefix. */
export type Asked = AskedOf<Env>

/** An app door, or null when the path belongs elsewhere. */
export type Answer = AnswerOf<Env>

let lineMetadata = () => import('./app-texts.ts').then((m) => m.lineAnswer)

let releaseDoor = releaseDoors<Env>({
  keptAsset,
  releaseStatus: async (...asked) =>
    (await import('./release-status.ts')).releaseStatus(...asked),
  scriptsName: async (env) =>
    (await import('./page-script.ts')).scriptsName(env.ASSETS),
  room: (env, space, writes) => fullFiles(env, space, writes),
  draft: async (env, space, app, who, sent) => {
    let [{ drafted }, { draftHost }] = await Promise.all([
      import('@yaks/release/draft-files'),
      import('./draft-files.ts'),
    ])
    return drafted(draftHost(env), space, app, who, sent)
  },
  nothingHere: (env) => nothingHere(env),
})

// The app's platform doors under its /api/ prefix, by the first segment of
// the path each owns, loaded when a request first reaches one so serving a
// page compiles none of them (T-148886). Each still answers null to a path of
// its segment it does not serve.
let DOORS = /* @__PURE__ */ new Map<string, () => Promise<Answer>>([
  ['drafts', async () => (await import('./draft-door.ts')).draftDoor],
  ['pay', async () => (await import('./sale-bindings.ts')).saleDoor],
  ['stats', async () => (await import('@yaks/visits/page-views')).stats],
  ['connections', async () => (await import('./connections.ts')).own],
  ['env', async () => (await import('./outbound.ts')).envDoor],
  ['fetch', async () => (await import('./outbound.ts')).fetchDoor],
  ['tunneled', async () => (await import('./tunnel.ts')).reach],
  ['documents', async () => (await import('./document-search.ts')).documents],
  ['pdf', async () => (await import('./document-search.ts')).pdf],
  ['ai', async () => (await import('./models.ts')).modelRun],
  ['speech', async () => {
    let [{ speechDoor }, { listens }, { speechHost }] = await Promise.all([
      import('@yaks/serving/app-speech'),
      import('@yaks/serving/app-listen'),
      import('./speech.ts'),
    ])
    let listen = listens(speechHost), speech = speechDoor(speechHost)
    return async (asked) => await listen(asked) ?? await speech(asked)
  }],
  ['rtc', async () => {
    let [{ rtcDoor }, { ledger }] = await Promise.all([
      import('@yaks/serving/app-rtc'),
      import('./model-spend.ts'),
    ])
    return rtcDoor<Env>({
      store: (env, space, app) => appStore(env.STORE, space, app, env),
      directory: (env) => dirPart.directoryOf(env.STORE),
      ledger,
    })
  }],
  ['notices', async () => (await import('./notices.ts')).notices],
  ['operator', async () => {
    let [{ chat, record, send, tell }, { startPanel }] = await Promise.all([
      import('./app-operator-host.ts'),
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
/** What the corner of an app offers a request's person
 * (@yaks/serving/page-corner). */
export let cornerAt = cornersAt<Env>({
  person: sessionPerson,
  directory: (env) =>
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
    }),
  session: sessionReading,
  whoIs,
  standing: appRoleStanding,
})

/** An app's acts as one person (@yaks/connector/app-acts). */
export let acting = appActing<Env>({
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  named: (env, who) => named(env, who),
  queried: (...asked) => queried(...asked),
  uploads: () => import('./uploads.ts'),
  attachment: async (...asked) =>
    (await import('./build-door.ts')).attachmentStream(...asked),
})

let appDoor = appDoors<Env, Acts>({
  release: releaseDoor,
  itsApp,
  appStore: (env, space, app) => appStore(env.STORE, space, app, env),
  feedback: async (...asked) =>
    (await import('./feedback.ts')).pageFeedback(...asked),
  service: async (...asked) =>
    (await import('./service-call.ts')).serviceRoute(...asked),
  sources: async (env, dir, by) => {
    let { listCommands, runCommand } = await import('./declared.ts')
    let ctx: PoolCtx = { env, dir, ...by }
    return {
      list: (at) => listCommands(ctx, at),
      run: (at, name, args) => runCommand(ctx, at, name, args),
    }
  },
  toolsOf: (...asked) => toolsOf(...asked),
  commandsIn: (...asked) => commandsIn(...asked),
  acts: ({ req, env, space, app, who }, at) =>
    appActs(req, at, acting(env, space, app, who)),
  commandIn: (...asked) => commandIn(...asked),
  feature: (asked) => platformDoor(asked),
  selling: () => import('./sell.ts'),
  showGiving: async (...asked) =>
    (await import('./sale-bindings.ts')).showGiving(...asked),
  saving: async () => (await import('./save.ts')).saves,
  copyNote: async (env, space, edit) => {
    let [{ copyNote }, { copies }] = await Promise.all([
      import('@yaks/release/copy-files'),
      import('./copy-files.ts'),
    ])
    return copyNote(copies(env), space, edit)
  },
  noted: (...asked) => noted(...asked),
})

/** The app's platform door under its /api/ prefix that `path` names (its
 * models, speech, voice and the rest of `DOORS`), or null where none does. */
let platformDoor = async (asked: Asked) => {
  let door = DOORS.get(asked.path.split('/')[1])
  return door ? await (await door())(asked) : null
}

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
): Promise<Response> =>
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

/** A preview link's ask of its app's doors: the released app's router, over
 * the app as its draft shows it. */
export let previewApi = (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  app: App,
  path: string,
  who: Who,
  c: Clock,
  mount: string,
  visitor: Request,
): Promise<Response> => {
  let served = { app, who }
  return api(
    req,
    env,
    dir,
    space,
    served,
    served,
    path,
    c,
    mount,
    false,
    visitor,
  )
}

/** What a sandboxed page keeps (@yaks/serving/page-storage). */
export let storing = pageStorage<Env>((env, space, app) =>
  appStore(env.STORE, space, app, env)
)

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
      (await import('./join.ts')).joinable(...asked),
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
      oldDoor(req, {
        env,
        slug: space.slug,
        who,
        send: (sending) => storeSend(env, space, who, sending),
      }),
    sidecarFold: async (req, env, dir, person) =>
      (await import('./sidecar-fold.ts'))
        .sidecarFold(req, dir, person, env.CLOCK),
    appSignInPage: async (...asked) =>
      (await import('./identity.ts')).appSignInPage(...asked),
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
      (await import('@yaks/site/crawlers')).spaceRobots(origin, listed),
    pill: (app) => standing(app) == 'listed' ? pilled('listed') : '',
    spaceIndex,
    spaceHome,
    spaceBinned,
    binned,
    invitedTo,
    joinPage,
  })
