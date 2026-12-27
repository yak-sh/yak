import { spaceMachines } from './browser-machines.ts'
import { mint } from '@yaks/graph'
import { contactCard } from '@yaks/selling/support-contract-view'
import { fundsLater } from '@yaks/selling/payment-view'
import { markup } from '@yaks/html'
import { supportFor } from './support-contracts.ts'
// The dashboard, at the apex: the person's own pages and each space's, drawn
// and their forms saved. apps.ts serves a space's pages and loads this on the
// first request to `/manage`, so an isolate that only serves pages never
// compiles it (T-148886).
import { AGAIN, NAVIGATE } from '@yaks/ui/navigate'
import { FRESH } from '@yaks/web/picture'
import { lookingAhead } from '@yaks/ui/ahead'
import { apex, spaceHost, url as hostUrl } from '@yaks/platform/host'
import { browserImmutable } from '@yaks/serving/kept'
import { heard, type Said, telling, unsaid } from '@yaks/platform/cookie'
import {
  directory,
  directoryAt,
  type Seat,
  seatsOfPerson,
  walkTo,
} from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { paid } from '@yaks/platform/plans'
import type { Env } from './env.ts'
import type { Beside } from '@yaks/operator/talk-side'
import { pilled, standing } from './gallery-row.ts'
import { buyDomain, renewDomain } from './billing.ts'
import { payments } from './payments.ts'
import {
  chatRows,
  connecting,
  connectionsAsked,
  connectionsRow,
  exportOf,
} from './connections.ts'
import { reachableSpaces } from '@yaks/friends/friend-reads'
import { invoiceProgress, paymentRead } from './payment-reads.ts'
import { allowancesLine } from '@yaks/billing/plan-rows'
import type { Part } from '@yaks/selling/payment-rows'
import { monthOf } from '@yaks/billing/meter'
import { type DeskPage } from './desk-pages.ts'
import { nothingHere } from '@yaks/site/status-pages'
import { page } from '@yaks/site/document'
import { sentence } from '@yaks/dashboard/page-parts'
import { appWindow } from '@yaks/dashboard/app-window-view'
import { askOf } from '@yaks/connections/connections-page'
import { logoed, logoImage } from './logo.ts'
import { monogram } from '@yaks/dashboard/monogram'
import { logoPosted, type LogoSize } from '@yaks/blob/space-logo'
import { peopleAct, peopleFields, peopleWrite } from '@yaks/member/people-rows'
import { peopleLines } from '@yaks/member/people-view'
import { CallError } from '@yaks/tools/errors'
import {
  type AccountView,
  accountView,
  admits,
  backTo,
  chatPath,
  DASHBOARD_WARM_VERSION,
  dashboardPath,
  donationPath,
  landing,
  logoPath,
  MANAGE,
  type Managed,
  managed,
  managePath,
  type ManageView,
  operatorOnly,
  renamed,
  signInReturn,
  spaced,
  type SpaceView,
  type Talk,
  talkPath,
  upgrading,
} from '@yaks/platform/routes'
import { type UpdateFilter, updateFilter } from '@yaks/dashboard/update-rows'
import type { Roster } from '@yaks/directory/directory-route'
import { REACH } from '@yaks/dashboard/page-graph'
import { ACCOUNT_SIDECAR_FOLD, SLUG } from '@yaks/platform/names'
import type { Who } from '@yaks/platform/caller'
import { whoIs } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { asking } from './asking.ts'
import { bearerIn } from '@yaks/identity/asking'
import { writes } from '@yaks/member'
import { rayOf } from '@yaks/trace/browser'
import { type Clock, clock } from '@yaks/workerd/timing'
import type { Bundle } from '@yaks/graph'
import { foreseen, noting, prepared, storeQuery, woken } from './build-door.ts'
import { DAYS } from '@yaks/cloudflare/view-queries'
import { admin } from './tool.ts'
import { reachOf } from '@yaks/operator/operator-beyond'
import { friendsOf as standingWith } from '@yaks/friends/friend-reads'
import { json } from '@yaks/tracker/refused'
import { moved } from '@yaks/serving/answers'
import { shelf } from '@yaks/serving/app-serving'
import { redirect } from '@yaks/serving/api-answers'
import {
  appsFor,
  dashboardApps,
  listedApps,
  passkeysIn,
  personRows,
  pickable,
  shared,
  sideApps,
  visitsRows,
} from './side.ts'
import { warmApp, warmApps } from './app-warm.ts'
import { apart, reached } from '@yaks/workerd/hops'
import { background, caught, within as tagged } from '@yaks/workerd/defects'
import { FILED } from '@yaks/api/refuse'
import { codeAhead } from '@yaks/member/referral'
import { within } from '@yaks/fp'
import { browserLanguages } from '@yaks/copy'
import { waitingCounts } from '@yaks/dashboard/update-waiting'
import { updatesDesk } from './updates.ts'
import { updatesAnswer, waitingRows } from '@yaks/dashboard/updates-across'
import { listedRows } from '@yaks/dashboard/space-apps'
import { agentsIn } from './agent-rows.ts'
import {
  ACCOUNT,
  accountOf,
  CHAT_LINKS,
  PASSKEYS,
  SHARED_APPS,
  SIGNED_IN,
} from '@yaks/dashboard/account-rows'
import { SIDE_SPACES } from '@yaks/dashboard/side-rows'
import { billedDomains } from './domains.ts'
import type { SpacePage } from '@yaks/dashboard/space-pages-view'
import {
  aboutPath,
  SWITCH_FROM,
  switchPage,
} from '@yaks/dashboard/space-switch'
import { attributionTag } from '@yaks/visits/platform-arrival'

// The identity part, asked for at request time rather than imported at the
// top: it carries the OAuth provider, whose `cloudflare:` modules exist only
// inside workerd, and this part's own tests run outside it. The two are peers
// in one Worker (index.ts binds each), so this is the in-process form of
// the service binding a split would give them — a `bound` with no namespace to
// call. Nothing above the owner block below asks for it, so nothing else pays.
let identity = () => import('./identity.ts')

// What a read has answered by now, or nothing while it is still out: a page
// that shows it only when it is in hand never waits on it.
let inHand = <T>(read?: Promise<T>) => Promise.race([read, undefined])

// What a press answered (@yaks/platform/cookie `Said`). A page's script
// (@yaks/ux save-browser) asks for it as JSON and says it beside the button
// it pressed, the page staying where it is; a plain form is sent on to `to`
// with it in a one-time cookie, which that page says once and spends, as is a
// script whose page moves (a space's new address). The address never carries
// it.
let scripted = (req: Request) =>
  (req.headers.get('accept') ?? '').startsWith('application/json')
let answered = (
  req: Request,
  env: Env,
  said: Said,
  to = sentFrom(req, env).href,
) =>
  !scripted(req)
    ? telling(redirect(to, 303), said, MANAGE)
    : new URL(to).pathname == new URL(req.url).pathname
    ? Response.json({ ...said, to })
    : telling(Response.json({ ...said, to }), said, MANAGE)

// A refusal: to a page's script, in a word; to a plain form, the page drawn
// again saying why, with what was typed still in it. A failure of ours it
// tells of is named as the occurrence filed for it, so the page's reporter
// sends its trail there (@yaks/tracker/page).
let refusal = (req: Request, said: Said, draw: () => Promise<Response>) => {
  if (!scripted(req)) return draw()
  let { filed, ...told } = said
  return Response.json(told, {
    status: 400,
    headers: filed ? { [FILED]: filed } : {},
  })
}

// What the press before this page carried to it, said once.
let saying = (req: Request, said?: Said) =>
  said ?? heard(req.headers.get('cookie'))
let spend = (req: Request, res: Response) =>
  heard(req.headers.get('cookie')) ? unsaid(res, MANAGE) : res

// The Connections page already reads the person's seats for its space picker.
// That read also admits them. The ordinary route still resolves redirects
// and addresses where the caller does not have a seat, and admits the
// platform admin there as an owner (tool.ts `roleIn`).
let managingSpace = async (
  dir: ReturnType<typeof directory>,
  slug: string,
  person: string,
  view: SpaceView,
  roster: Roster,
  seatOnly: boolean,
) => {
  if (seatOnly) return await dir.seat({ slug }, person, true)
  if (view == 'connections') {
    let seat = (await dir.seated(person)).find((s) => s.space.slug == slug)
    if (seat) {
      return { space: seat.space, role: seat.role, administrative: false }
    }
  }
  return await dir.page(
    slug,
    null,
    person,
    view == 'operator' || view == 'updates' || view == 'matches' ||
      view == 'dashboard' || view == 'versions' || view == 'connections',
    roster,
    view == 'dashboard' ? { caller: 'member' } : undefined,
  )
}

// Which of a space's apps its page reads beside it (directory.ts `page`): a
// Operator's own pages, a conversation with it, the space's logo and its
// install manifest those out of the trash (side.ts
// `appsFor`, `listedApps`); a settings page every one, since its desk counts
// the trash (`desk`).
let LIVE_VIEWS = new Set<SpaceView>([
  'updates',
  'matches',
  'dashboard',
  'versions',
  'tasks',
])
type SpaceAt = Extract<Managed, { space: string }>
let rosterOf = (at: SpaceAt): Roster =>
  at.open || at.logo || at.manifest || LIVE_VIEWS.has(at.view) ? 'live' : true

// Only the isolate that loaded the renderer for this deployment can say so.
let dashboardWarm: { version: string; at: number; ray?: string } | undefined

// An app alone in the window (@yaks/dashboard/app-window-view): the page is
// only its frame, so it reads nothing; the app answers for who may see it.
let windowed = (
  env: Env,
  at: { space: string; path: string },
  search: string,
) => {
  let title = at.path.split('/')[0] || at.space
  return page(
    env,
    { title, layout: 'AppWindow' },
    appWindow({
      src: `https://${spaceHost(env, at.space)}/${at.path}${search}`,
      back: dashboardPath(at.space),
      title,
    }),
  )
}

// A person's spaces and account, at the apex (T-39354): the person's own
// pages at `/manage/account/<page>`, each space's settings at
// `/manage/<space>/<page>` (T-136122), and its Operator at its own address,
// `/<space>` (D-473), where its old addresses under Manage are sent on. A
// space's owner is shown all of its pages and a member who may change it its
// Operator; anybody else is answered what a wrong address is.
export let manage = async (
  req: Request,
  env: Env,
  c: Clock = clock(),
): Promise<Response> => {
  let url = new URL(req.url)
  let dirOf = () => directoryAt(env, env)
  if (url.pathname == ACCOUNT_SIDECAR_FOLD) {
    let { sidecarFold } = await import('./sidecar-fold.ts')
    let dir = dirOf()
    let who = await whoIs(req, env, () => Promise.resolve(null), null, dir)
    return sidecarFold(req, dir, who.session ? who.person : null, env.CLOCK)
  }
  // The page graph's door (reach-door.ts), as the browser's own session.
  if (url.pathname.startsWith(`${REACH}/`)) {
    let { reachDoor } = await import('./reach-door.ts')
    let dir = dirOf()
    let who = await whoIs(req, env, () => Promise.resolve(null), null, dir)
    return reachDoor(req, env, dir, who, c, dirOf)
  }
  let at = managed(url.pathname) ?? spaced(url.pathname)
  if (!at) return nothingHere(env)
  if ('moved' in at) return moved(req, hostUrl(env, at.moved) + url.search)
  if ('window' in at) return windowed(env, at.window, url.search)
  let dir = dirOf()
  let q = url.searchParams
  // Keep old chat links working without treating campaign or browser-check
  // tags as a request to leave the Dashboard.
  let dashboardChat = 'space' in at && at.view == 'dashboard' &&
    [...q.keys()].some((name) => !attributionTag(name))
  let operatorRoute = 'space' in at && at.view == 'operator' && !at.open &&
    !at.door
  let operatorPost = operatorRoute && req.method == 'POST'
  let conversationRead = operatorRoute && req.method == 'GET' &&
    !q.has('attachment') &&
    q.has('talk')
  let dashboardRead = 'space' in at && at.view == 'dashboard' &&
    !dashboardChat && (req.method == 'GET' || req.method == 'HEAD')
  let pageModules: Promise<typeof import('./operator-page.ts')> | undefined
  let readPage = (at: SpaceAt, person: string) =>
    c.time(
      'page_read',
      () =>
        managingSpace(
          dir,
          at.space,
          person,
          at.view,
          rosterOf(at),
          operatorPost || conversationRead,
        ),
    )
  let page: ReturnType<typeof managingSpace> | undefined
  // The colo's note of which space's Operator this member reaches.
  let note: Promise<string | null> | undefined
  let readSeat = false
  let ahead = (person: string) => {
    let reads = req.method == 'GET' || req.method == 'HEAD'
    if ('space' in at) {
      let dashboard = at.view == 'dashboard' && !dashboardChat
      let chat = !!at.open && !url.searchParams.has('attachment')
      if (req.method == 'GET' && (dashboard || chat)) {
        note = foreseen(env, person, at.space, (env, space) => {
          if (!readSeat) (chat ? prepared : woken)(env, space)
        })
        // When the note answered, and whether it named a space to wake.
        void note.then((space) =>
          reached(space ? 'operator_foreseen' : 'operator_unforeseen', null)
        )
      }
      page = readPage(at, person)
      page.catch(() => {})
      if (conversationRead) {
        if (!q.has('line')) {
          void dir.mentionServers(person).catch(() => {})
        }
      } else if (reads && !at.door) {
        let drawn = !at.open && !at.logo && !at.manifest && !at.version
        foresee(
          dir,
          person,
          at.view,
          drawn || chat
            ? {
              env,
              slug: at.space,
              space: page.then((p) => p.space, () => null),
              search: url.searchParams,
              drawn,
            }
            : undefined,
          chat,
        )
      }
      if (dashboardRead || operatorPost) {
        // Load the handler while the directory reads the caller's seat.
        pageModules = c.time(
          'page_modules',
          () => import('./operator-page.ts'),
        )
        void pageModules.catch(() => {})
      }
    } else if ('account' in at && reads) {
      foresee(dir, person, at.account)
      void sideShelf(dir, person, sideChosen(req)).catch(() => {})
      if (at.account == 'profile') {
        void dir.browserSessions(person).catch(() => {})
      }
    } else if (
      'updates' in at && reads && !url.searchParams.has('waiting') &&
      !url.searchParams.get('space')
    ) {
      // The side's account reads can travel with the seats that pick a space.
      void Promise.allSettled(sideReads(dir, { person }))
    }
    return Promise.resolve(null)
  }
  // A browser's socket the person lends their Operator comes from an
  // extension, which holds no cookie of ours: it bears the token it signed in
  // for (asking.ts `bearerIn`). Only that door accepts its bearer; every
  // other page and form reads the browser's own session.
  let socket = req.method == 'GET' && upgrading(req) &&
    'space' in at && url.pathname == managePath('operator', at.space) &&
    url.searchParams.has('browser') && url.searchParams.size == 1 &&
    !!bearerIn(req)
  let caller = socket ? (await asking(env, req)).who : undefined
  let { person, until, session } = caller
    ? { person: caller.person, until: caller.until, session: undefined }
    : socket
    ? { person: null, until: undefined, session: undefined }
    : await c.time('auth', () => whoIs(req, env, ahead, null, dir))
  if (!person && socket) return json(401, 'signed_out', 'Sign in again.')
  let version = env.CF_VERSION_METADATA?.id
  if (!person) {
    // The deployment's HEAD loads the same renderer a signed-in page uses.
    // It still redirects to sign-in and never opens the space's stores.
    if (
      dashboardRead && req.method == 'HEAD' && version &&
      req.headers.get(DASHBOARD_WARM_VERSION) == version
    ) {
      await c.time('page_modules', () => import('./operator-page.ts'))
      if (dashboardWarm?.version != version) {
        dashboardWarm = {
          version,
          at: Date.now(),
          ray: rayOf(req.headers.get('cf-ray')),
        }
        // Workers Builds says this version is up minutes after it serves, and
        // a release made before then compiles and keeps each toolkit package
        // that changed, so they are compiled from here (@yaks/release/kernel-started
        // does what this leaves).
        background(
          import('@yaks/release/compiler')
            .then(({ toolkitCompiled }) => toolkitCompiled(env))
            .catch((e) => caught(e, { request: 'deploy toolkit compile' })),
        )
      }
    }
    return signInReturn(req, env)
  }
  if (dashboardRead && dashboardWarm && dashboardWarm.version == version) {
    let { at, ray } = dashboardWarm
    c.include(
      `dashboard_warm_age;dur=${Date.now() - at}${ray ? `;desc="${ray}"` : ''}`,
    )
  }
  if (url.searchParams.has('settings-draft')) {
    let { settingsDraft } = await import('./settings-draft.ts')
    return settingsDraft(req, dir, env, { person, role: null, until })
  }
  // A token narrowed to one space reaches that space alone.
  if (
    caller?.space && !caller.spaceEid && 'space' in at &&
    caller.space != at.space
  ) {
    return json(
      403,
      'not_a_member',
      'The access token belongs to another space.',
    )
  }
  let asked = url.searchParams.get('space')
  if (asked && !SLUG.test(asked)) return nothingHere(env)
  // `/manage` opens the Dashboard of the space the person opens first, and an
  // address from before the space was in the path (`?space=`, or none for
  // their own) is sent on to where its page is now, so links in letters keep
  // working. A person with no space is sent to their account page.
  if ('first' in at || 'legacy' in at) {
    let account = 'legacy' in at && accountView(at.legacy)
    let own = account || asked ? null : await opens(dir, person)
    if (!account && !asked && !own) {
      return redirect(hostUrl(env, managePath('profile')))
    }
    // The Dashboard `/manage` opens waits on its Operator's part.
    if (own && 'first' in at) woken(env, own.eid)
    let slug = account ? '' : asked ?? own!.slug
    let to = new URL(landing(at, slug), hostUrl(env))
    for (let [k, v] of url.searchParams) {
      if (k != 'space') to.searchParams.append(k, v)
    }
    to.hash = url.hash
    return 'first' in at ? redirect(to.href) : moved(req, to.href)
  }
  // A link the Operator sent to link their chat account: straight on.
  let link = url.searchParams.get('link')
  if (
    'account' in at && at.account == 'profile' && req.method == 'GET' && link
  ) {
    return await linkFrom(
      req,
      env,
      dir,
      { person, role: null, until, session },
      link,
      url.searchParams.get('back'),
    )
  }
  if ('account' in at) {
    if (
      at.account == 'invite' && (req.method == 'GET' || req.method == 'HEAD')
    ) {
      let [{ INVITE_TAB }, { paneAddress }, own] = await Promise.all([
        import('@yaks/dashboard/site-nav'),
        import('@yaks/friends/friends-pane'),
        opens(dir, person),
      ])
      return redirect(
        hostUrl(
          env,
          own
            ? dashboardPath(own.slug) + paneAddress(INVITE_TAB)
            : managePath('profile'),
        ),
      )
    }
    return mine(
      req,
      env,
      dir,
      { person, role: null, until, session },
      at.account,
    )
  }
  if ('updates' in at) {
    return everyUpdate(req, env, dir, person, until, asked, c)
  }
  let view = at.view
  let paged = page ?? readPage(at, person)
  if (
    !page && !conversationRead &&
    (req.method == 'GET' || req.method == 'HEAD') && !at.door
  ) {
    // The page drawn on the dashboard, not a conversation in the chat app
    // or one of the space's files.
    let drawn = !at.open && !at.logo && !at.manifest && !at.version
    let chat = !!at.open && !url.searchParams.has('attachment')
    foresee(
      dir,
      person,
      view,
      drawn || chat
        ? {
          env,
          slug: at.space,
          // A page read that fails is the page's to meet, below.
          space: paged.then((p) => p.space, () => null),
          search: url.searchParams,
          drawn,
        }
        : undefined,
      chat,
    )
  }
  let read = reached('page_read', await paged)
  let { space, role, administrative } = read
  readSeat = true
  if (caller?.spaceEid && space && caller.spaceEid != space.eid) {
    return json(
      403,
      'not_a_member',
      'The access token belongs to another space.',
    )
  }
  if (!space) {
    // A link written before the space moved to another name (T-34658).
    let was = await dir.formerly(at.space)
    if (!was) return nothingHere(env)
    return moved(req, hostUrl(env, renamed(at, was.slug)) + url.search)
  }
  let who: Owner = {
    person,
    role: administrative ? 'owner' : role ?? null,
    administrative,
    until,
  }
  if (note) {
    let reaches = writes(who.role) && !administrative && !space.trashed
    noting(env, person, at.space, reaches ? space.eid : null, note)
  }
  if (at.logo) return logoOf(req, env, space, who, at.logo)
  if (at.manifest) {
    let open = req.method == 'GET' || req.method == 'HEAD'
    if (!open || !writes(who.role) || space.trashed) return nothingHere(env)
    let { installing } = await import('@yaks/operator/talk-page')
    return installing(space)
  }
  // The Operator is open to every member who may change the space; its own
  // requests are answered by it, its settings page is drawn like every
  // other, and each conversation with it opens in its chat app, which
  // opens the files sent in it where it stands (operator-view.ts `attached`).
  // Its Updates open in the chat app too.
  let reading = req.method == 'GET' || req.method == 'HEAD'
  let gate = admits(view, who.role, { trashed: !!space.trashed, reading })
  let chat = view == 'operator' && !url.searchParams.has('attachment')
    ? at.open
    : undefined
  let chosen = view == 'operator' ? url.searchParams.get('app') : null
  let from = url.searchParams.get(SWITCH_FROM)
  let shelfOnPage = dashboardRead && 'roster' in read && read.roster
    ? shelf(read.roster, who)
    : null
  let roster: ReturnType<typeof appsFor> | undefined
  let apps = () =>
    roster ??= shelfOnPage
      ? Promise.resolve(shelfOnPage.mine)
      : appsFor(dir, space, who)
  let destination: string | undefined
  if (
    reading && chat == 'new' && writes(who.role) && !space.trashed &&
    from && from != space.slug && SLUG.test(from) && chosen && SLUG.test(chosen)
  ) {
    let slug = chosen
    let [old, mine] = await c.time(
      'space_switch',
      () => Promise.all([dir.page(from, slug, person), apps()]),
    )
    let app = old.space && !old.space.trashed && old.role && writes(old.role) &&
        old.app
      ? shelf([old.app], { role: old.role, person }).mine[0]
      : undefined
    destination = switchPage(
      {
        href: aboutPath(from, chosen, 'new', url.searchParams.get('tab')),
        app,
      },
      { slug: space.slug, apps: mine },
    )
    if (req.headers.get(NAVIGATE) != '1') {
      return redirect(hostUrl(env, destination))
    }
    url = new URL(destination, url)
    chosen = url.searchParams.get('app')
  }
  // Connections links manage credentials. Opening the page does not open
  // the Operator or any of the apps listed beside a connection.
  let canWarm = reading && view != 'connections' &&
    !conversationRead && !at.door && writes(who.role) && !administrative &&
    !space.trashed
  let warm = (start: (mine: Awaited<ReturnType<typeof appsFor>>) => void) =>
    background(
      apps().then(
        start,
        (error) =>
          caught(error, { request: 'app warm roster', space: space.eid }),
      ),
    )
  let warmRoster = () => warm((mine) => warmApps(env, space, mine, chosen))
  let ready = async (page: Promise<Response>) => {
    let answer = await page
    if (canWarm && answer.ok) warmRoster()
    return answer
  }
  let sidebar = (contact = true, counted = loading(req)) =>
    c.time(
      'sidebar',
      () =>
        beside(
          env,
          dir,
          space,
          who,
          apps().then(sideApps),
          contact,
          counted,
        ),
    )
  if (view == 'tasks') {
    if (gate != 'page') return nothingHere(env)
    let { tasksPage } = await import('./tasks.ts')
    return tasksPage(req, env, space, who, () => sidebar(false), url)
  }
  // Chat and Updates boot the Operator with their read, so its wake cannot
  // start owed work before that read. Warm their app links and the Dashboard's
  // roster once the opening response is ready.
  if (canWarm) {
    if (!chat && view != 'updates') {
      woken(env, space.eid)
      if (!dashboardRead) warmRoster()
    } else if (chosen) {
      warm((mine) => {
        let app = mine.find((app) => app.slug == chosen)
        if (app) warmApp(env, space, app)
      })
    }
  }
  if (view == 'updates' && gate == 'page') {
    if (req.method == 'POST') {
      return c.time(
        'updates_form',
        () => updatesAnswer(updatesDesk(env, dir), req, space, who),
      )
    }
    if (!reading) return nothingHere(env)
    let { shownAnswer } = await import('./updates.ts')
    let shown = await shownAnswer(req, env, space, who)
    if (shown) return shown
    let { updatesPage } = await c.time(
      'page_modules',
      () => import('./operator-page.ts'),
    )
    let filter = updateFilter(url.searchParams)
    return ready(unread(
      req,
      updatesPage(
        env,
        space,
        who,
        sidebar(true, !filter.archived && loading(req)),
        filter,
        // A look reads Updates as they stand, and marks none of them seen.
        !lookingAhead(req) && !who.look,
        c,
        dir,
      ),
      filter,
    ))
  }
  // Its Dashboard is the space's own address (T-3702). A link to that
  // address from before the chat moved under `/operator` names the chat by
  // its query (`?app=`, `?from=`, `?say=`), and opens it there still.
  if (view == 'dashboard' && gate == 'page') {
    if (!reading) return nothingHere(env)
    if (dashboardChat) {
      return moved(req, hostUrl(env, chatPath(space.slug)) + url.search)
    }
    let { dashboardPage } = await (pageModules ?? c.time(
      'page_modules',
      () => import('./operator-page.ts'),
    ))
    // Only a document navigation can draw a partial response. The navigator
    // (including older tabs using fetch mode) and kept pictures read it whole.
    let stream = !req.headers.has(FRESH) &&
      req.headers.get(NAVIGATE) != '1' &&
      req.headers.get('sec-fetch-mode') != 'cors'
    // An administrative visit may see the page without a seat in the space.
    // The tiles belong to its writable members, like their live Dashboard rows.
    let tiles = dashboardApps(
      person,
      space.eid,
      writes(role ?? null) ? shelfOnPage?.all ?? [] : [],
    )
    return ready(
      dashboardPage(
        env,
        space,
        who,
        dir,
        tiles,
        sidebar(true, false),
        c,
        stream,
      ),
    )
  }
  // Its Matches are its members' to pick in (@yaks/operator/operator-matches-view).
  if (view == 'matches' && gate == 'page') {
    if (!reading) return nothingHere(env)
    let { sideAnswer } = await import(
      '@yaks/operator/operator-matches-answer'
    )
    let side = await sideAnswer(
      req,
      env.BLOBS,
      space,
      (q) => storeQuery(env, space, who, q) as Promise<Bundle[]>,
    )
    if (side) return side
    let { matchesPage } = await import('./operator-page.ts')
    return matchesPage(
      req,
      env,
      space,
      who,
      await beside(env, dir, space, who),
    )
  }
  // A version of one of its apps, where its Dashboard's Recent work leads.
  if (view == 'versions' && gate == 'page') {
    if (!reading || !at.version) return nothingHere(env)
    let { versionPage } = await import('./operator-page.ts')
    return await versionPage(
      env,
      space,
      who,
      dir,
      at.version,
      await beside(env, dir, space, who),
    ) ?? nothingHere(env)
  }
  if (view == 'operator' && gate == 'page') {
    let { chatFrame, chatPage, openingChat, operatorAnswer, storeAnswer } =
      await (pageModules ?? c.time(
        'page_modules',
        () => import('./operator-page.ts'),
      ))
    if (at.door) return storeAnswer(req, env, space, who, at.door)
    // Personal conversations already use the member's own access. Audit
    // reads that need the platform administrator's authority at the Builder door.
    let chatter = administrative && role && writes(role)
      ? { ...who, role, administrative: false }
      : who
    if (chat) {
      if (!reading) return nothingHere(env)
      let conversation = url.searchParams.get('conversation')
      let mode = req.headers.get('sec-fetch-mode')
      let ahead = lookingAhead(req)
      // A kept picture's fetch (@yaks/web/picture `FRESH`) reads the page
      // whole before it writes it over the picture, so it is answered whole,
      // its conversation drawn in place: the page is drawn once.
      let whole = req.headers.has(FRESH)
      let stream = chat == 'new' && !ahead && !whole &&
        (conversation == null || mode == 'navigate' && conversation == '1')
      let args = [
        env,
        space,
        chatter,
        chat,
        // The opening frame must not wait for Updates from any Builder. Its
        // side watches the counts once drawn, while the conversation streams.
        sidebar(true, !stream && loading(req)),
        chosen,
        url.searchParams.has('from')
          ? Number(url.searchParams.get('from'))
          : undefined,
        c,
        url.searchParams.get('tab'),
      ] as const
      // Page navigation reads the body's last byte before drawing. Send a
      // complete frame so the Builder's conversation can load after it draws.
      // Tabs with the earlier navigator still send the browser's fetch mode.
      if (
        destination || conversation == null && !whole &&
          (ahead || mode == 'cors' || req.headers.get(NAVIGATE) == '1')
      ) {
        let frame = await chatFrame(...args)
        if (destination) frame.headers.set('content-location', destination)
        return frame
      }
      if (stream) return openingChat(canWarm ? warmRoster : undefined, ...args)
      let answer = await ready(chatPage(...args))
      if (conversation == '1' && answer.status == 303) {
        let canonical = new URL(answer.headers.get('location')!, url)
        canonical.searchParams.set('conversation', conversation)
        answer.headers.set('location', canonical.pathname + canonical.search)
      }
      return answer
    }
    return await c.time(
      'operator_answer',
      () => operatorAnswer(req, env, space, conversationRead ? chatter : who),
    ) ??
      desk(req, env, dir, space, who, view)
  }
  if (
    reading && view == 'billing' && role && !space.trashed &&
    who.role != 'owner'
  ) {
    let reads = sideReads(dir, who)
    let [support, { desk: deskPage }, mine, spaces, name, panes, staff] =
      await Promise.all([
        supportFor(env, walkTo(space.slug, space.eid), dir),
        import('./desk-pages.ts'),
        // Answered from the page's own read, which held every app here.
        apps(),
        ...reads,
      ])
    if (support) {
      return deskPage({
        person,
        space: space.slug,
        spaceEid: space.eid,
        apps: [],
        member: true,
        spaces,
        panes,
        side: { apps: sideApps(mine), name, admin: staff },
        supportAvailable: true,
        view: 'billing',
        support: contactCard(space.slug, support, {
          id: mint(),
          sent: url.searchParams.get('support') == 'sent',
          log: support.contract.provider == person,
        }),
      }, env)
    }
  }
  // Of a space they don't own, a member who may change it has its Operator,
  // which every other page of it sends them to; a space in the trash is
  // brought back from its own address (`closed`).
  if (gate == 'operator') {
    return redirect(hostUrl(env, managePath('operator', space.slug)))
  }
  if (gate == 'restore') {
    return redirect(`https://${spaceHost(env, space.slug)}/`, 303)
  }
  // The Operator's own pages were answered above.
  if (gate != 'page' || operatorOnly(view)) return nothingHere(env)
  let softphone = url.searchParams.get('softphone')
  if (softphone && view == 'settings') {
    if (role != 'owner') return nothingHere(env)
    let { numberLogin } = await import('./number-login.ts')
    return numberLogin(req, env, dir, space, person, softphone)
  }
  let donations = url.searchParams.get('donations')
  if (view == 'selling' && (reading || req.method == 'POST')) {
    if (donations != null && !SLUG.test(donations)) return nothingHere(env)
    let here = (await dir.apps(space)).filter((app) => app.space == space.eid)
    let apps = shelf(here, who).all
    let legacy = donations == null
      ? undefined
      : apps.find((app) =>
        app.slug == donations || app.slugs.includes(donations)
      )?.slug
    if (donations != null && !legacy) return nothingHere(env)
    // The page answers before its funds are read, since that asks every
    // app's own store; its browser reads them from `?funds`
    // (@yaks/selling/payment-view `fundsLater`).
    if (reading && !url.searchParams.has('funds')) {
      let from = new URL(url)
      from.searchParams.set('funds', '1')
      return desk(req, env, dir, space, who, view, {
        donation: [fundsLater(from.pathname + from.search)],
      })
    }
    let { fundSettings } = await import('./sale-bindings.ts')
    let action = new URL(donationPath(space.slug), url)
    return fundSettings(
      {
        req,
        env,
        space,
        apps,
        legacy,
        back: legacy
          ? new URL(donationPath(space.slug, legacy), url)
          : undefined,
        who,
        create: () =>
          createGivingApp(
            env,
            dir,
            space,
            person,
            here.flatMap((app) => [app.slug, ...app.slugs]),
          ),
      },
      action,
      (status, donation) =>
        reading
          ? new Response(markup(donation), {
            status,
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'private, no-store',
            },
          })
          : desk(req, env, dir, space, who, view, { status, donation }),
    )
  }
  // What a press here fails at reached this person in this space, so support
  // finds it by either (@yaks/tracker people.ts).
  if (req.method == 'POST') {
    return tagged(
      {},
      { user_id: who.person ?? undefined, space: space.slug },
      () => saved(req, env, dir, space, who, view, c),
    )
  }
  if (req.method != 'GET' && req.method != 'HEAD') return nothingHere(env)
  if (view == 'billing' && url.searchParams.has('domain')) {
    return redirect(
      hostUrl(env, managePath('domains', space.slug)) + url.search,
      303,
    )
  }
  if (view == 'connections') {
    if (url.searchParams.has('export')) {
      return await exportOf(env, space, who) ?? nothingHere(env)
    }
    let old = url.searchParams.get('add') ?? url.searchParams.get('connect')
    if (old) {
      url.searchParams.delete('add')
      url.searchParams.delete('connect')
      url.hash = encodeURIComponent(old)
      return redirect(url.href, 303)
    }
  }
  return desk(req, env, dir, space, who, view)
}

let createGivingApp = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  person: string,
  slugs: string[],
) => {
  let slug = 'give'
  for (let n = 2; slugs.includes(slug); n++) slug = `give-${n}`
  let { pageTool } = await import('./space-pages.ts')
  let make = pageTool(env, dir, person)
  try {
    await make('app_new', {
      space: space.slug,
      slug,
      title: 'Giving',
      access: 'public',
      blank: true,
    })
  } catch (error) {
    if (!(error instanceof CallError)) throw error
    let made = await dir.app(space, slug)
    return made?.slug == slug && !made.trashed && made.access == 'public'
      ? made
      : { refused: error.message }
  }
  let app = await dir.app(space, slug)
  if (!app) throw new Error('Giving app creation returned no app')
  return app
}

// The space `/manage` opens for a person: their own, else the first they may
// work in. None for a person who came for somebody's app and builds nothing
// (D-523): their account page is all yaks.app shows them.
let opens = async (dir: ReturnType<typeof directory>, person: string) =>
  await dir.owned(person) ?? (await pickable(dir, person))[0]

// Which space the side's selector holds on a page of the person's own: the
// one whose pages this browser opened last, kept in a cookie of the
// dashboard's alone, so going back from Profile to Apps returns to it.
let IN = 'yak-in'
let inOf = (req: Request) =>
  /(?:^|;\s*)yak-in=([a-z0-9-]+)/.exec(req.headers.get('cookie') ?? '')?.[1]
let keptIn = (res: Response, slug: string) => {
  res.headers.append(
    'set-cookie',
    `${IN}=${slug}; Path=${MANAGE}; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`,
  )
  return res
}

// What a dashboard page will ask the directory, asked at once so it travels
// with whatever else this moment asks (directory-copy.ts `gathered`): each is
// answered again from this reading when the page comes to it (hops.ts
// `recall`), and a failure is the page's to meet when it does. A seat names its
// space, so the side's selector comes with the person's seats; a page with
// the chat app's side (`beside`) asks the space's chat connections, which
// its Reach section lists.
let foresee = (
  dir: ReturnType<typeof directory>,
  person: string,
  view: ManageView,
  here?: Ahead,
  chat = false,
) => {
  let seats = dir.seated(person)
  // Every page holding the Operator's view draws its pane with the ways to
  // reach it from the first paint: the chat, and the Dashboard and Updates,
  // which hold the chat as a view of theirs.
  let sided = view == 'matches' || view == 'dashboard' || view == 'updates' ||
    view == 'operator' && chat
  // The invite's code, minted while the person is anywhere on the dashboard,
  // so Invite only reads it.
  background(
    codeAhead(dir, person, apart).catch((e) =>
      caught(e, { request: 'invite code' })
    ),
  )
  void Promise.allSettled([
    dir.nameAt(person),
    seats,
    // Whether the side offers Admin.
    admin({ dir, person }),
    ...view == 'shared' ? [dir.granted(person)] : [],
    // Agents lists the person's grants (grant-rows.ts `listing`), read after
    // identity.ts loads: asked here, they travel in the page's first trip.
    ...view == 'agents' ? [dir.grants(person)] : [],
    // Profile's linked chat accounts (side.ts `personRows`, CHAT_LINKS),
    // and the passkeys they sign in with (PASSKEYS).
    ...view == 'profile'
      ? [dir.ownConnections(person), passkeysIn(dir, person)]
      : [],
    // The chat draws the lists their servers offer (operator-lists.ts), once
    // it knows the conversation is their landing.
    ...view == 'operator' && chat ? [dir.listings(person)] : [],
    ...here?.drawn
      ? [
        // The side counts the trash, numbers and domains among it (`desk`).
        ...view == 'dashboard' ? [] : [
          dir.lines(walkTo(here.slug, here.space.then((s) => s?.eid ?? ''))),
          dir.hosts(walkTo(here.slug, here.space.then((s) => s?.eid ?? ''))),
        ],
        ...rowsAhead(dir, person, view, seats, here),
      ]
      : [],
    ...here && sided
      ? [chatRows(dir, walkTo(here.slug, here.space.then((s) => s?.eid ?? '')))]
      : [],
  ])
  // The side's ways to reach the Operator (operator-ways.ts `waysOf`) say
  // where it can be added, which the vault says of the platform as a whole.
  if (here && sided) {
    void import('./chat.ts').then((chat) => chat.keptAhead(here.env), () => {})
  }
}

// The space a page of one is at, while the read that learns it is in flight,
// and whether the page is drawn on the dashboard, not the chat app.
type Ahead = {
  env: Env
  slug: string
  space: Promise<Space | null>
  search: URLSearchParams
  drawn: boolean
}

// The rows a page of a space shows of its own (`desk`), asked by the walk to
// its address as the page asks them once it knows the space, so they travel
// beside the read that learns it (`page`). What the page may show is decided
// only once that read answers.
let rowsAhead = (
  dir: ReturnType<typeof directory>,
  person: string,
  view: ManageView,
  seats: Promise<Seat[]>,
  at: Ahead,
): Promise<unknown>[] => {
  let walk = walkTo(at.slug, at.space.then((s) => s?.eid ?? ''))
  // The person's own agents, which the page shows only if they are in hand
  // by the time it is drawn (`desk`), and who made and last deployed each app.
  if (view == 'apps') {
    return [agentsIn(at.env, dir, person), dir.provenance(walk)]
  }
  if (view == 'new') return [agentsIn(at.env, dir, person)]
  if (view == 'billing') {
    return [
      dir.domainOrders(walk),
      dir.freeBudget(),
      dir.unmeasured(walk, monthOf(new Date())),
      invoiceProgress(dir, { slug: at.slug }),
      supportFor(at.env, walk, dir),
    ]
  }
  if (view == 'people') {
    return [
      dir.people(walk, person),
      dir.admits(walk),
      standingWith(dir, person),
      dir.inviteRoster(person, walk.eid),
    ]
  }
  if (view == 'domains') {
    return [
      dir.domainOrders(walk),
      dir.zoned(walk),
      reachableSpaces(dir, person),
    ]
  }
  if (view == 'operator') {
    return [
      supportFor(at.env, walk, dir),
      reachOf(dir, walk, person),
      chatRows(dir, walk),
      dir.texting(person),
      dir.alerts(person),
      dir.emailAt(person),
      dir.pushes(person),
      dir.pushLosses(person, 1),
    ]
  }
  if (view != 'connections') return []
  return [
    // The outside services holding a grant from the person, shown only on
    // their own space, asked before the page knows whether it is.
    identity().then((part) => part.services(at.env, person, dir)),
    connectionsAsked(
      at.env,
      at.space.then((s) => s ?? Promise.reject(new Error('no space here'))),
      person,
      {
        dir,
        by: walk.path,
        own: seats.then((all) =>
          all.some((s) => s.own && s.space.slug == at.slug)
        ),
        add: at.search.get('detail') ?? undefined,
        servers: true,
      },
    ),
  ]
}

type Owner = Who & { person: string }

let sentFrom = (req: Request, env: Env) => {
  let at = new URL(req.url)
  return new URL(at.pathname + at.search, hostUrl(env))
}

// The person's Updates from every space's Operator they talk with, at
// `/updates` (@yaks/operator/updates-pages `allUpdatesPage`), beside the side of
// the space they came from (`?in=`), else their own. An address from before the space was in
// the path (`?space=`) still goes to that space's Updates.
let everyUpdate = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  person: string,
  until: number | undefined,
  asked: string | null,
  c: Clock,
): Promise<Response> => {
  let url = new URL(req.url)
  // A tab drawn before the reach watch still asks here without opening Updates.
  if (url.searchParams.has('waiting')) {
    return new Response(null, { status: 410 })
  }
  if (asked) {
    let to = new URL(talkPath('updates', asked), hostUrl(env))
    for (let [k, v] of url.searchParams) {
      if (k != 'space') to.searchParams.append(k, v)
    }
    return moved(req, to.href)
  }
  if (req.method != 'GET' && req.method != 'HEAD') return nothingHere(env)
  let seats = (await c.time('directory_read', () => dir.seated(person))).filter(
    (s) => !s.space.trashed && writes(s.role),
  ).sort((a, b) => Number(b.own) - Number(a.own))
  let held = seats.map(({ space, role }) => ({
    space,
    who: { person, role, until } satisfies Owner,
  }))
  let into = url.searchParams.get('in')
  let home = held.find((s) => s.space.slug == into) ?? held[0]
  if (!home) return redirect(hostUrl(env, MANAGE), 303)
  let shelves = new Map(held.map(({ space, who }) => [
    space.slug,
    appsFor(dir, space, who),
  ]))
  let roster = shelves.get(home.space.slug)!
  let apps = Promise.all(
    [...shelves].map(async ([slug, read]) =>
      [slug, sideApps(await read)] as const
    ),
  ).then((all) => new Map(all))
  apps.catch(() => {})
  let filter = updateFilter(url.searchParams)
  let { allUpdatesPage } = await c.time(
    'page_modules',
    () => import('./operator-page.ts'),
  )
  let answer = await unread(
    req,
    allUpdatesPage(
      env,
      home,
      held,
      c.time(
        'sidebar',
        () =>
          beside(
            env,
            dir,
            home.space,
            home.who,
            roster.then(sideApps),
            false,
            !filter.archived && loading(req),
          ),
      ),
      apps,
      !lookingAhead(req),
      c,
      dir,
      filter,
    ),
    filter,
  )
  if (answer.ok && !filter.archived) warmApps(env, home.space, await roster)
  return answer
}

// Updates fetched ahead marked nothing read, and say so: the navigator asks
// for them again once they are opened (@yaks/ui/navigate `AGAIN`). History
// (`filter`) marks nothing read when opened either, so it is drawn as held.
let unread = async (
  req: Request,
  page: Promise<Response>,
  { q, archived, snoozed }: UpdateFilter,
) => {
  let res = await page
  if (!lookingAhead(req) || q || archived || snoozed) return res
  let told = new Response(res.body, res)
  told.headers.set(AGAIN, '1')
  return told
}

// The side's reads that need only the signed-in person, before a space is
// picked. The request remembers the same directory reads for `beside`.
let sideReads = (
  dir: ReturnType<typeof directory>,
  { person, administrative }: Pick<Owner, 'person' | 'administrative'>,
) =>
  [
    pickable(dir, person),
    dir.nameAt(person),
    dir.panes(person),
    administrative ?? admin({ dir, person }),
  ] as const

/** How long a page waits on the person's Updates counts beyond its other
 * reads before it is drawn with its badges hidden, for the page graph to
 * say them (@yaks/dashboard/side-browser). */
export let WAITING_WAIT = 500

// Whether `req` loads a document, whose side draws the Updates badges from
// the counts read with it (`beside`): the browser's navigation, or a kept
// picture's fetch of the page it is replaced by (@yaks/web/picture `FRESH`).
// Every other fetch of a page (a look ahead, the navigator's, a
// conversation's) is laid in where the side already counts them from the
// page graph, in the same task.
let loading = (req: Request) =>
  !lookingAhead(req) &&
  (req.headers.get('sec-fetch-mode') == 'navigate' || req.headers.has(FRESH))

// The person's Updates counts by space, as the page graph says them
// (@yaks/dashboard/updates-across `waitingRows`), or none when they are not in within
// `WAITING_WAIT`.
let waitingIn = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  who: Owner,
) => {
  try {
    let rows = await within(
      waitingRows(updatesDesk(env, dir), who),
      WAITING_WAIT,
    )
    return rows ? waitingCounts(rows) : undefined
  } catch (e) {
    caught(e, { request: 'Updates count' })
  }
}

// What the chat app's side holds (@yaks/operator/talk-side `Beside`), asked at once:
// the spaces its selector offers, the apps here this person may open, what
// they are called, whether they are the platform's admin, every way to
// reach its Operator, and, for a document's load (`counted`), how many of
// their Updates wait on them in each space. All Updates reads seats across
// spaces without the page read that normally answers `administrative`.
let beside = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  who: Owner,
  roster = appsFor(dir, space, who).then((mine) => (
    warmApps(env, space, mine), sideApps(mine)
  )),
  contact = true,
  counted = false,
): Promise<Beside> => {
  let [
    [spaces, name, panes, platformAdmin],
    apps,
    ways,
    waiting,
    provider,
    support,
  ] = await Promise
    .all([
      Promise.all(sideReads(dir, who)),
      roster,
      // As the page asked it ahead (`foresee`), so it is answered from there.
      contact
        ? chatRows(dir, walkTo(space.slug, space.eid)).then(async (rows) =>
          (await import('./operator-ways.ts')).waysOf(
            env,
            space,
            who.role == 'owner',
            rows,
          )
        )
        : undefined,
      counted ? waitingIn(env, dir, who) : undefined,
      payments(env),
      who.role == 'owner'
        ? undefined
        : supportFor(env, walkTo(space.slug, space.eid), dir),
    ])
  return {
    spaces,
    apps,
    name,
    admin: platformAdmin,
    panes,
    ways,
    waiting,
    shops: provider.shops.on(),
    support: !!support,
  }
}

// One page of a space's (desk-pages.ts `desk`), for its owner, or its Operator for
// a member who may change it.
let desk = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  who: Owner,
  view: Exclude<SpaceView, Talk | 'versions'>,
  options:
    & Pick<DeskPage, 'donation' | 'peopleInvite' | 'peopleAsk' | 'status'>
    & {
      said?: Said
    } = {},
): Promise<Response> => {
  let { said, ...shown } = options
  reached('desk', null)
  let owner = who.person
  let q = new URL(req.url).searchParams
  // Back from the payment provider's checkout (billing.ts): the page again
  // without the provider's word in its address, saying it went through when
  // it did. The webhook is what moves the tier and it may not have landed
  // yet, so the line says "in a moment" rather than claiming something this
  // request cannot see.
  if (q.has('paid') && req.method == 'GET') {
    let to = sentFrom(req, env)
    to.searchParams.delete('paid')
    let res = redirect(to.href, 303)
    return q.get('paid') == '1'
      ? telling(res, {
        say:
          'Thanks — that went through. Your space moves to its new plan in a moment.',
      }, MANAGE)
      : res
  }
  // Everything a page shows, asked at once: nothing here waits on anything but
  // the apps it says something about.
  let appSpace = view == 'connections' ? walkTo(space.slug, space.eid) : space
  let shelved = dir.apps(appSpace).then((apps) =>
    shelf(apps.filter((app) => app.space == space.eid), who)
  )
  // The agents the person connected, for the pages that say how to make an
  // app with one: Apps and New app. They are drawn with them only if their
  // row is in hand once everything else is, since a person whose grants are
  // not yet in the directory has them read from the provider's KV, which
  // takes longer than the rest of the page (T-149703, grant-rows.ts); the
  // page graph asks for the row when it is not (agent-rows.ts), and what
  // depends on it waits unsettled (@yaks/dashboard/page-parts `state`).
  let agentsRow = view == 'apps' || view == 'new'
    ? agentsIn(env, dir, owner)
    : undefined
  let [
    { desk: deskPage },
    { here, all, mine },
    drawn,
    [picks, name, panes, platformAdmin],
    operator,
    provider,
    lines,
    hosts,
    held,
    renewals,
    support,
    machines,
    reach,
  ] = await Promise.all([
    import('./desk-pages.ts'),
    shelved,
    // Carry the list for first paint. The page graph reads repair status
    // separately so a stalled Operator cannot hold the app list.
    view == 'apps'
      ? listedApps(dir, space, who).then((apps) =>
        listedRows(owner, space.eid, apps)
      )
      : view == 'visits'
      ? visitsRows(env, dir, owner, space.eid, q.has('bots')).then((r) => [
        ...r.apps,
        ...r.counts,
      ])
      : view == 'people'
      ? Promise.all(
        Object.values(
          peopleLines({
            person: owner,
            space: { eid: space.eid, slug: space.slug },
          }),
        ).map((l) =>
          personRows(dir, owner, l, env, { inviteApp: shown.peopleInvite?.app })
        ),
      ).then((all) => all.flat())
      : view == 'selling' || view == 'billing'
      ? paymentDrawn(env, dir, space, owner, view)
      : view == 'connections'
      ? connectionsRow(env, dir, who, space, askOf(q)).then((row) => [row])
      : view == 'new'
      ? []
      : undefined,
    Promise.all(sideReads(dir, who)),
    view == 'operator'
      ? import('./operator-page.ts').then((part) =>
        part.operatorBody(
          env,
          space,
          who,
          dir,
          req.method == 'POST' || q.get('settings') == 'full',
          browserLanguages(req.headers.get('accept-language') ?? ''),
        )
      )
      : undefined,
    payments(env),
    dir.lines(walkTo(space.slug, space.eid)),
    dir.hosts(walkTo(space.slug, space.eid)),
    // The rows a page drawn from the page graph's reads is drawn from
    // (@yaks/dashboard/space-pages-view), carried for its first paint.
    view == 'settings' || view == 'domains' || view == 'trash'
      ? import('./space-pages.ts').then(({ spaceHeld }) =>
        spaceHeld(env, dir, owner, space.eid, view, q.get('q') ?? '')
      )
      : undefined,
    // As the page asked them ahead (`rowsAhead`), by its walk.
    view == 'billing'
      ? billedDomains(env, dir, space, walkTo(space.slug, space.eid))
      : undefined,
    view == 'billing' || view == 'operator' && who.role != 'owner'
      ? supportFor(env, walkTo(space.slug, space.eid), dir)
      : null,
    view == 'settings' && env.BROWSER_MACHINES && who.role == 'owner'
      ? spaceMachines(env, space.eid)
      : [],
    // The spaces a domain can be offered to, picked rather than typed.
    view == 'domains' ? reachableSpaces(dir, owner) : undefined,
  ])
  let connected = await inHand(agentsRow)
  reached('desk_read', null)
  let message = saying(req, said)
  let undoTrash = view == 'apps' && message?.undoTrash?.space == space.eid
    ? { app: message.undoTrash.app, say: message.say }
    : undefined
  let page = deskPage({
    person: who.person,
    ...shown,
    // Apps' and New app's rows carry the agents connected, where in hand; a
    // space's Settings, Domains and Trash carry each of their lines'.
    drawn: drawn ? [...drawn, ...connected ?? []] : held &&
      Object.values(held).flatMap((rows) => Array.isArray(rows) ? rows : []),
    viewDays: DAYS,
    space: space.slug,
    spaceEid: space.eid,
    view,
    apps: all.map((a) => ({
      eid: a.eid,
      slug: a.slug,
      title: a.title,
      source: a.source,
      generatedIcon: a.generatedIcon,
      home: a.home,
      access: a.access,
      gallery: pilled(standing(a)),
    })),
    sift: { q: q.get('q') ?? '', sort: q.get('sort') ?? '' },
    bots: q.has('bots'),
    binned: here.filter((a) => a.trashed).length +
      hosts.filter((h) => h.trashed).length +
      lines.filter((l) => l.trashed).length,
    shops: provider.shops.on(),
    side: { apps: sideApps(mine), name, admin: platformAdmin },
    paying: paid(space.tier),
    ...held && {
      spaceView: {
        person: owner,
        space: space.eid,
        page: view as SpacePage,
        machines: machines.map(({ id, name, browser }) => ({
          id,
          name,
          browser: !!browser,
        })),
        apex: apex(env),
        ...reach ? { spaces: reach.filter((s) => s.eid != space.eid) } : {},
        checkout: provider.plans.on(),
        renewed: q.get('renewed') ?? undefined,
        ordered: q.get('domain') ?? undefined,
      },
      held,
    },
    supportAvailable: !!support,
    support: view == 'billing' && support
      ? contactCard(space.slug, support, {
        id: mint(),
        sent: q.get('support') == 'sent',
        log: support.contract.provider == who.person,
      })
      : undefined,
    renewals,
    spaces: picks.some((s) => s.slug == space.slug) ? picks : [
      {
        slug: space.slug,
        title: space.title,
        owner: who.role == 'owner',
        own: false,
        operator: space.operator,
        logo: logoPath(space),
      },
      ...picks,
    ],
    operator,
    member: who.role != 'owner',
    panes,
    say: undoTrash ? '' : message?.say,
    no: message?.no,
    undoTrash,
  }, env)
  return spend(req, keptIn(page, space.slug))
}

// The rows Selling or Billing of `space` is drawn from: its plan card, and
// on Selling where it stands, on Billing its month. The
// payer joins through the page graph after paint, since that read goes to
// the payment provider.
let paymentDrawn = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  person: string,
  view: 'selling' | 'billing',
) => {
  if (view == 'selling') {
    let parts: Exclude<Part, 'allowances'>[] = ['planCard', 'selling']
    return (await Promise.all(
      parts.map((part) => paymentRead(env, dir, space, part, person)),
    )).flat()
  }
  return (await Promise.all([
    invoiceProgress(dir, { slug: space.slug }).then((invoicing) =>
      paymentRead(env, dir, { ...space, invoicing }, 'planCard', person)
    ),
    personRows(dir, person, allowancesLine(space.eid), env),
  ])).flat()
}

// The lines of the page graph each page of the person's own is drawn from
// (@yaks/dashboard/account-rows, side-rows).
let DRAWN: Partial<Record<AccountView, string[]>> = {
  profile: [ACCOUNT, SIDE_SPACES, SIGNED_IN, CHAT_LINKS, PASSKEYS],
  friends: [ACCOUNT],
  shared: [SHARED_APPS],
}

// The space a page of the person's own was asked to hold in its side.
let sideChosen = (req: Request) =>
  new URL(req.url).searchParams.get('space') ?? inOf(req)

// The apps that side may list, read before the person's seats say which space
// it holds, so they travel in the page's first trip: the chosen space's, or
// where none is chosen those of every space they sit in.
let sideShelf = (
  dir: ReturnType<typeof directory>,
  person: string,
  chosen?: string | null,
) =>
  dir.live(
    chosen && SLUG.test(chosen) ? walkTo(chosen, '') : seatsOfPerson(person),
  )

// The space the side holds on a page of the person's own: the one `chosen`
// among those they work in, else the one `/manage` opens, with its apps they
// may open. None where the person has no space (`opens`).
let sideIn = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  person: string,
  picks: ReturnType<typeof pickable>,
  chosen?: string | null,
) => {
  let [seated, read] = await Promise.all([
    picks,
    sideShelf(dir, person, chosen),
  ])
  let found = seated.find((s) => s.slug == chosen)
  let own = found ? undefined : await dir.owned(person)
  let held = found ?? (own ? { ...own, owner: true } : seated[0])
  if (!held) return null
  let { eid, slug, owner } = held
  let [apps, support] = await Promise.all([
    // A space chosen that is not theirs leaves their own to be read.
    found || !chosen
      ? read.filter((app) => app.space == eid)
      : dir.live({ eid }),
    owner ? null : supportFor(env, walkTo(slug, eid), dir),
  ])
  let who: Who = { person, role: owner ? 'owner' : 'editor' }
  return {
    eid,
    slug,
    owner,
    support: !!support,
    apps: sideApps(shelf(apps, who).mine),
  }
}

// One page of the person's own (desk-pages.ts `desk`): their profile, their
// agents, what others shared with them, a new space. The side's selector
// holds the space this browser was last in, or the one `?space=` chose.
let mine = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  who: Owner,
  view: AccountView,
  said?: Said,
  typed?: Pick<DeskPage, 'made'>,
): Promise<Response> => {
  let person = who.person
  let q = new URL(req.url).searchParams
  if (req.method == 'POST' && !said) {
    return account(req, env, dir, who, view)
  }
  if (req.method != 'GET' && req.method != 'HEAD' && req.method != 'POST') {
    return nothingHere(env)
  }
  if (req.method != 'POST') foresee(dir, person, view)
  let reads = sideReads(dir, who)
  let [
    { desk: deskPage },
    picks,
    name,
    own,
    panes,
    provider,
    drawn,
    side,
  ] = await Promise.all([
    import('./desk-pages.ts'),
    reads[0],
    reads[1],
    dir.owned(person),
    reads[2],
    payments(env),
    // The rows a page drawn from the page graph's reads is drawn from
    // (@yaks/dashboard/account-rows), carried for its first paint, and the
    // agents Agents lists (agent-rows.ts).
    view == 'agents' ? agentsIn(env, dir, person) : DRAWN[view] &&
      Promise.all(DRAWN[view].map((l) => personRows(dir, person, l, env)))
        .then((rows) => rows.flat()),
    sideIn(env, dir, person, reads[0], sideChosen(req)),
  ])
  // No space to hold in a side: a person who came for somebody's app.
  if (!side) {
    return view == 'profile'
      ? await spaceless(req, env, dir, who, { drawn, panes }, said)
      : redirect(hostUrl(env, managePath('profile')))
  }
  let space = side.slug
  // The Operator of the space the side holds wakes, as every page of a space
  // wakes it (`woken`), so its settings and chat, a press away, find it up.
  if (req.method == 'GET') woken(env, side.eid)
  let page = deskPage({
    person: who.person,
    space,
    view,
    apps: [],
    name: name ?? '',
    presenceHidden: drawn && accountOf(drawn)?.hidden,
    drawn,
    session: who.session,
    shops: provider.shops.on(),
    supportAvailable: side.support,
    side: { eid: side.eid, apps: side.apps, name, admin: await reads[3] },
    spaces: !own || picks.some((s) => s.slug == own.slug) ? picks : [
      {
        slug: own.slug,
        title: own.title,
        owner: true,
        own: true,
        logo: logoPath(own),
      },
      ...picks,
    ],
    member: !side.owner,
    panes,
    ...typed,
    say: saying(req, said)?.say ?? '',
    no: saying(req, said)?.no,
  }, env)
  return spend(req, q.has('space') ? keptIn(page, space) : page)
}

// The account page of a person with no space (D-523): their profile and the
// apps they use, with no side and no Operator. Nothing here makes a space.
let spaceless = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  who: Owner,
  read: Pick<DeskPage, 'drawn' | 'panes'>,
  said?: Said,
) => {
  let person = who.person
  let [desk, customer, others, phone] = await Promise.all([
    import('./desk-pages.ts'),
    dir.customers(person),
    shared(dir, person),
    dir.phoneAt(person),
  ])
  // Every app they use: as somebody's customer, and those shared with them.
  let apps = new Map([
    ...customer.map(({ space, app }) =>
      [app.eid, {
        eid: app.eid,
        slug: app.slug,
        title: app.title,
        space: space.slug,
      }] as const
    ),
    ...others.map((a) => [a.eid, a] as const),
  ])
  let { say, no } = saying(req, said) ?? {}
  return spend(
    req,
    desk.customerPage(
      {
        person,
        session: who.session,
        ...read,
        say,
        no,
      },
      { apps: [...apps.values()], phone: phone ?? undefined },
      env,
    ),
  )
}

// Linking the person's own account on a chat platform (`link`, one of
// `ownLinks`' integrations), the sign-in held under their own space: from
// Profile's Connect Discord, or a link the Operator sent them in a room
// (operator-escalate.ts `verifying`), which opens straight onto the
// platform's own confirm step and comes back to `space`'s chat.
let linkFrom = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  who: Owner,
  linking: string,
  space?: string | null,
) => {
  let { ownLinks } = await import('./chat.ts')
  if (
    !(await ownLinks(env, await dir.ownConnections(who.person))).some((l) =>
      l.integration == linking
    )
  ) {
    return nothingHere(env)
  }
  let { linkOwn } = await import('./connections.ts')
  return await linkOwn(
    req,
    env,
    who,
    await dir.own(who.person),
    linking,
    hostUrl(
      env,
      space && SLUG.test(space) ? chatPath(space) : managePath('profile'),
    ),
  )
}

let account = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  who: Owner,
  view: AccountView,
): Promise<Response> => {
  let form = await req.formData().catch(() => new FormData())
  if (view == 'space') {
    let made = {
      title: String(form.get('title') ?? '').trim().slice(0, 60),
      slug: String(form.get('slug') ?? '').trim().toLowerCase(),
      operator: String(form.get('operator') ?? '').trim(),
    }
    let { said } = await pressed(env, dir, who, 'space_new', {
      slug: made.slug,
      title: made.title || made.slug,
      ...made.operator ? { operator: made.operator } : {},
    })
    if (said) {
      return refusal(
        req,
        said,
        () => mine(req, env, dir, who, view, said, { made }),
      )
    }
    return keptIn(
      redirect(hostUrl(env, chatPath(made.slug)), 303),
      made.slug,
    )
  }
  // "Start building on yaks.app": the space a sign-up makes, and its
  // Operator. Made once, however often it is asked.
  if (view == 'profile' && form.has('start')) {
    let { settle } = await identity()
    let space = await settle(env, who.person)
    return keptIn(
      redirect(hostUrl(env, chatPath(space.slug)), 303),
      space.slug,
    )
  }
  if (view != 'profile' && view != 'friends') return nothingHere(env)
  // The side's fold (sidebar.ts `fold`), the aside's (frame.ts `toggle`)
  // and its width dragged (frame.ts `grip`), on any page: kept on the
  // person's row, then that page again, or for the script that sent it,
  // nothing more. A width of nothing gives the aside back the page's own.
  if (form.has('sidebar') || form.has('aside') || form.has('aside_width')) {
    let width = Math.round(Number(form.get('aside_width')))
    await dir.apply({
      entities: [{
        entity: { eid: who.person },
        ...form.has('sidebar')
          ? { desk_sidebar: { collapsed: form.get('sidebar') == 'collapsed' } }
          : form.has('aside')
          ? { desk_aside: { shut: form.get('aside') == 'shut' } }
          : { desk_aside: { width: width > 0 ? width : null } },
      }],
    }, { 'x-yak-person': who.person, 'x-yak-role': 'owner' })
    if (!req.headers.get('accept')?.includes('text/html')) {
      return new Response(null, { status: 204 })
    }
    return redirect(
      backTo(env, String(form.get('back') ?? ''), managePath('profile')),
      303,
    )
  }
  return nothingHere(env)
}

// A dashboard control is the tool the person's assistant would call, called
// as the person pressing it, so the page and the assistant invite, remove and
// choose a homepage one way. What the tool refuses is what the page says.
let pressed = async (
  env: Env,
  dir: ReturnType<typeof directory>,
  who: Owner,
  name: string,
  args: Record<string, unknown>,
) => {
  try {
    let { TOOLS } = await import('./tools.ts')
    let out = await TOOLS.find((t) => t.name == name)!.run(
      { env, dir, person: who.person },
      args,
    )
    return { out }
  } catch (e) {
    if (e instanceof CallError) {
      return { said: { say: sentence(e.message), no: true } }
    }
    throw e
  }
}

// A space's forms return to the page that submitted them. Every space's page
// shares the cookie's site, so ownership alone is
// insufficient: a page at another address never gets here (@yaks/platform/routes
// `guarded`).
let saved = async (
  req: Request,
  env: Env,
  dir: ReturnType<typeof directory>,
  space: Space,
  who: Owner,
  view: Exclude<SpaceView, Talk | 'versions'>,
  c: Clock,
): Promise<Response> => {
  let refused = (view: Exclude<SpaceView, Talk | 'versions'>, said: Said) =>
    refusal(req, said, () => desk(req, env, dir, space, who, view, { said }))
  // The Logo form streams its picture to its own address (`logoUpload`):
  // Settings' Save posts a multipart form here too, and is read whole below.
  if (view == 'settings' && new URL(req.url).searchParams.has('logo')) {
    let no = await logoPosted(
      req,
      (input) => logoed(env, dir, space, input, vouched(who)),
    ).catch((e) => {
      if (e instanceof CallError) return e.message
      throw e
    })
    return no
      ? refused('settings', { say: no, no: true })
      : answered(req, env, { say: 'Saved.' })
  }
  let form = await req.formData().catch(() => new FormData())
  if (view == 'apps' && (form.has('renameApp') || form.has('chatApp'))) {
    let chat = form.has('chatApp')
    let eid = String(form.get(chat ? 'chatApp' : 'renameApp') ?? '')
    let title = String(form.get('title') ?? '').trim()
    let { app } = await dir.target(space.eid, who.person, eid)
    if (!app) {
      return refused('apps', {
        say: `The requested app is no longer in ${space.title || space.slug}.`,
        no: true,
      })
    }
    try {
      let { pageTool } = await import('./space-pages.ts')
      await pageTool(env, dir, who.person)('app_set', {
        space: space.slug,
        app: app.eid,
        ...chat ? { chat: String(form.get('chat') ?? '') } : { title },
      })
      let name = app.title || app.slug
      return answered(req, env, {
        say: chat
          ? `Saved Operator chat settings for ${name}.`
          : `${name} is now called ${title}.`,
      })
    } catch (error) {
      if (!(error instanceof CallError)) throw error
      return refused('apps', { say: error.message, no: true })
    }
  }
  if (view == 'apps' && (form.has('trashApp') || form.has('restoreApp'))) {
    let trash = form.has('trashApp')
    let eid = String(form.get(trash ? 'trashApp' : 'restoreApp') ?? '')
    let { app } = await dir.target(space.eid, who.person, eid)
    if (!app) {
      return refused('apps', {
        say: `The requested app is no longer in ${space.title || space.slug}.`,
        no: true,
      })
    }
    let name = app.title || app.slug
    let { pageTool } = await import('./space-pages.ts')
    let call = pageTool(env, dir, who.person)
    try {
      await call(trash ? 'app_delete' : 'app_restore', {
        space: space.slug,
        app: app.eid,
      })
      if (trash) {
        return answered(req, env, {
          say: `${name} moved to trash.`,
          undoTrash: { space: space.eid, app: app.eid },
        })
      }
      let { app: restored } = await dir.target(space.eid, who.person, app.eid)
      return answered(req, env, {
        say: restored
          ? `${name} restored at /${restored.slug}/.`
          : `${name} restored.`,
      })
    } catch (error) {
      if (!(error instanceof CallError)) throw error
      return refused('apps', { say: error.message, no: true })
    }
  }
  if (view == 'people') {
    let act = peopleAct(form)
    if (!act) return refused('people', { say: 'Choose an action.', no: true })
    let fields = peopleFields(
      act,
      (name) =>
        name == 'roles'
          ? form.getAll(name).join(',')
          : String(form.get(name) ?? '').trim(),
    )
    // Keep both fields if the person typed an address before choosing a friend.
    let draft = act == 'memberAdd'
      ? { ...fields, email: String(form.get('invite') ?? '') }
      : undefined
    let { peopleApply } = await import('./people-writes.ts')
    try {
      let [done] = await peopleApply(
        [peopleWrite(act, space.eid, fields)],
        env,
        dir,
        who,
      )
      return answered(req, env, { say: (done[act] as { said: string }).said })
    } catch (error) {
      if (!(error instanceof CallError)) throw error
      let said = { say: sentence(error.message), no: true }
      // A refusal that asks the person for something (@yaks/directory/newcomer `unkeptTool`)
      // is said by the card that asks for it, not in the Operator's words.
      return refusal(
        req,
        said,
        () =>
          desk(req, env, dir, space, who, view, {
            ...error.ask ? { peopleAsk: error.ask } : { said },
            peopleInvite: draft,
          }),
      )
    }
  }

  // The connections page's buttons (connections.ts): each is one form with a
  // `do`, answered with the page saying what came of it, or sent on to a
  // service to sign in there.
  if (form.has('do')) {
    let said = await connecting(req, env, space, who, form, c)
    return said instanceof Response
      ? said
      : said.no
      ? refused('connections', said)
      : answered(req, env, said)
  }
  if (form.get('billing') == 'domain') {
    let checkout = await buyDomain(env, req, space, form)
    if (view != 'domains' || scripted(req)) return checkout
    let out = await checkout.json() as {
      url: string
      error: { message: string }
    }
    return checkout.ok ? redirect(out.url, 303) : refused('domains', {
      say: sentence(out.error.message),
      no: true,
    })
  }
  if (view == 'domains' && form.has('renew_domain')) {
    let paid = await renewDomain(env, req, space, form)
    let out = await paid.json() as {
      url: string
      error: { message: string }
    }
    return paid.ok ? redirect(out.url, 303) : refused('domains', {
      say: out.error.message,
      no: true,
    })
  }
  return nothingHere(env)
}

// Both the original and its display sizes are private to the space.
let logoOf = async (
  req: Request,
  env: Env,
  space: Space,
  who: Owner,
  sha: string,
) => {
  if (
    !who.role || space.logo?.sha != sha || !['GET', 'HEAD'].includes(req.method)
  ) {
    return nothingHere(env)
  }
  let variant = new URL(req.url).searchParams.get('size')
  let size: LogoSize | undefined = variant == 'avatar'
    ? 'avatar'
    : variant == 'icon'
    ? 'icon'
    : undefined
  let image = await logoImage(env, space, sha, size)
  if (!image) {
    if (size == 'icon') return redirect('/connector-512.png')
    if (size == 'avatar') {
      return new Response(
        req.method == 'HEAD'
          ? null
          : monogram(space.title || space.slug, space.eid),
        {
          headers: {
            'content-type': 'image/svg+xml',
            'cache-control': 'private, no-cache',
          },
        },
      )
    }
    return nothingHere(env)
  }
  return new Response(req.method == 'HEAD' ? null : await image.read(), {
    headers: {
      'content-type': image.type,
      'content-length': String(image.size),
      'cache-control': browserImmutable,
      'x-content-type-options': 'nosniff',
    },
  })
}
