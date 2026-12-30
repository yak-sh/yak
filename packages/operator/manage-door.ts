/**
 * The dashboard's door, at the apex: the person's own pages and each space's,
 * with their forms, over what a host lends.
 *
 * @module
 */
import type { LogoSize } from '@yaks/blob/space-logo'
import { appWindow } from '@yaks/dashboard/app-window-view'
import { monogram } from '@yaks/dashboard/monogram'
import { REACH } from '@yaks/dashboard/page-graph'
import {
  aboutPath,
  SWITCH_FROM,
  switchPage,
} from '@yaks/dashboard/space-switch'
import { updateFilter } from '@yaks/dashboard/update-rows'
import { updatesAnswer } from '@yaks/dashboard/updates-across'
import type { Roster } from '@yaks/directory/directory-route'
import { type Bundle, mint } from '@yaks/graph'
import { changePicture, showPicture } from '@yaks/identity/profile-picture'
import { r2RawObjects } from '@yaks/platform/bucket'
import { PICTURE } from '@yaks/platform/profile-picture'
import { bearerIn } from '@yaks/identity/asking'
import { writes } from '@yaks/member'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { type Host, spaceHost, url as hostUrl } from '@yaks/platform/host'
import { ACCOUNT_SIDECAR_FOLD, SLUG } from '@yaks/platform/names'
import { walkTo } from '@yaks/platform/platform-helpers'
import {
  accountView,
  admits,
  chatPath,
  DASHBOARD_WARM_VERSION,
  dashboardPath,
  landing,
  type Managed,
  managed,
  managePath,
  operatorOnly,
  renamed,
  signInReturn,
  spaced,
  type SpaceView,
  upgrading,
} from '@yaks/platform/routes'
import { contactCard } from '@yaks/selling/support-contract-view'
import { moved } from '@yaks/serving/answers'
import { redirect } from '@yaks/serving/api-answers'
import { shelf } from '@yaks/serving/app-serving'
import { browserImmutable } from '@yaks/serving/kept'
import { page } from '@yaks/site/document'
import { nothingHere } from '@yaks/site/status-pages'
import { rayOf } from '@yaks/trace/browser'
import { json } from '@yaks/tracker/refused'
import { lookingAhead } from '@yaks/ui/ahead'
import { NAVIGATE } from '@yaks/ui/navigate'
import { attributionTag } from '@yaks/visits/platform-arrival'
import { FRESH } from '@yaks/web/picture'
import { background, caught, within as tagged } from '@yaks/workerd/defects'
import { reached } from '@yaks/workerd/hops'
import { type Clock, clock } from '@yaks/workerd/timing'
import { accountPages } from './manage-account.ts'
import { loading, opens, sideChosen, unread } from './manage-answers.ts'
import { spaceDesk } from './manage-desk.ts'
import type { ManageEnv, ManageHost, OperatorPages } from './manage-host.ts'
import {
  manageReads,
  type Owner,
  sideReads,
  sideShelf,
} from './manage-reads.ts'
import { spaceSaves } from './manage-saves.ts'
import { sellingPages } from './manage-selling.ts'
import { everyUpdates } from './manage-updates.ts'
import { appsFor, sideApps } from './person-rows.ts'

// The Connections page already reads the person's seats for its space picker.
// That read also admits them. The ordinary route still resolves redirects
// and addresses where the caller does not have a seat, and admits the
// platform admin there as an owner (tool.ts `roleIn`).
let managingSpace = async (
  dir: Directory,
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
// install manifest those out of the trash (@yaks/operator/person-rows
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

// An app alone in the window (@yaks/dashboard/app-window-view): the page is
// only its frame, so it reads nothing; the app answers for who may see it.
let windowed = (
  env: Host,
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

/** Answers `/manage`, `/updates` and each space's own pages. */
export type ManageDoor<E> = (
  req: Request,
  env: E,
  c?: Clock,
) => Promise<Response>

/** The dashboard's door, over what a host lends. */
export let manageDoor = <E extends ManageEnv>(
  host: ManageHost<E>,
): ManageDoor<E> => {
  let reads = manageReads<E>(host)
  let { foresee, beside } = reads
  let desk = spaceDesk(host)
  let { mine, linkFrom } = accountPages(host, reads)
  let everyUpdate = everyUpdates(host, reads)
  let selling = sellingPages(host, desk)
  let saved = spaceSaves(host, desk)
  // Only the isolate that loaded the renderer for this deployment can say so.
  let dashboardWarm: { version: string; at: number; ray?: string } | undefined

  // Both the original and its display sizes are private to the space.
  let logoOf = async (
    req: Request,
    env: E,
    space: Space,
    who: Owner,
    sha: string,
  ) => {
    if (
      !who.role || space.logo?.sha != sha ||
      !['GET', 'HEAD'].includes(req.method)
    ) {
      return nothingHere(env)
    }
    let variant = new URL(req.url).searchParams.get('size')
    let size: LogoSize | undefined = variant == 'avatar'
      ? 'avatar'
      : variant == 'icon'
      ? 'icon'
      : undefined
    let image = await host.logoImage(env, space, sha, size)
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

  // A person's spaces and account, at the apex (T-39354): the person's own
  // pages at `/manage/account/<page>`, each space's settings at
  // `/manage/<space>/<page>` (T-136122), and its Operator at its own address,
  // `/<space>` (D-473), where its old addresses under Manage are sent on. A
  // space's owner is shown all of its pages and a member who may change it its
  // Operator; anybody else is answered what a wrong address is.
  return async (
    req: Request,
    env: E,
    c: Clock = clock(),
  ): Promise<Response> => {
    let url = new URL(req.url)
    let dirOf = () => host.directoryAt(env)
    if (url.pathname == PICTURE && url.searchParams.has('picture')) {
      let dir = dirOf()
      let files = r2RawObjects(env.BLOBS)
      if (req.method == 'GET' || req.method == 'HEAD') {
        return showPicture(req, dir, files, url.searchParams.get('picture')!)
      }
      if (req.method == 'PUT' || req.method == 'DELETE') {
        let who = await host.whoIs(
          req,
          env,
          () => Promise.resolve(null),
          null,
          dir,
        )
        return changePicture(
          req,
          dir,
          files,
          who.session ? who.person : null,
          new URL(hostUrl(env)).origin,
        )
      }
      return nothingHere(env)
    }
    if (url.pathname == ACCOUNT_SIDECAR_FOLD) {
      let dir = dirOf()
      let who = await host.whoIs(
        req,
        env,
        () => Promise.resolve(null),
        null,
        dir,
      )
      return host.sidecarFold(req, env, dir, who.session ? who.person : null)
    }
    // The page graph's door (reach-door.ts), as the browser's own session.
    if (url.pathname.startsWith(`${REACH}/`)) {
      let dir = dirOf()
      let who = await host.whoIs(
        req,
        env,
        () => Promise.resolve(null),
        null,
        dir,
      )
      return host.reachDoor(req, env, dir, who, c, dirOf)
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
    let pageModules: Promise<OperatorPages<E>> | undefined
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
          note = host.foreseen(env, person, at.space, (env, space) => {
            if (!readSeat) (chat ? host.prepared : host.woken)(env, space)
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
            host.pages,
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
    let caller = socket ? (await host.asking(env, req)).who : undefined
    let { person, until, session } = caller
      ? { person: caller.person, until: caller.until, session: undefined }
      : socket
      ? { person: null, until: undefined, session: undefined }
      : await c.time('auth', () => host.whoIs(req, env, ahead, null, dir))
    if (!person && socket) return json(401, 'signed_out', 'Sign in again.')
    let version = env.CF_VERSION_METADATA?.id
    if (!person) {
      // The deployment's HEAD loads the same renderer a signed-in page uses.
      // It still redirects to sign-in and never opens the space's stores.
      if (
        dashboardRead && req.method == 'HEAD' && version &&
        req.headers.get(DASHBOARD_WARM_VERSION) == version
      ) {
        await c.time('page_modules', host.pages)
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
        `dashboard_warm_age;dur=${Date.now() - at}${
          ray ? `;desc="${ray}"` : ''
        }`,
      )
    }
    if (url.searchParams.has('settings-draft')) {
      return host.settingsDraft(req, dir, env, { person, role: null, until })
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
      if (own && 'first' in at) host.woken(env, own.eid)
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
      host.noting(env, person, at.space, reaches ? space.eid : null, note)
    }
    if (at.logo) return logoOf(req, env, space, who, at.logo)
    if (at.manifest) {
      let open = req.method == 'GET' || req.method == 'HEAD'
      if (!open || !writes(who.role) || space.trashed) return nothingHere(env)
      let { installing } = await import('./talk-page.ts')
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
      from && from != space.slug && SLUG.test(from) && chosen &&
      SLUG.test(chosen)
    ) {
      let slug = chosen
      let [old, mine] = await c.time(
        'space_switch',
        () => Promise.all([dir.page(from, slug, person), apps()]),
      )
      let app =
        old.space && !old.space.trashed && old.role && writes(old.role) &&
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
    let warmRoster = () =>
      warm((mine) => host.warmApps(env, space, mine, chosen))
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
      return host.tasksPage(req, env, space, who, () => sidebar(false), url)
    }
    // Chat and Updates boot the Operator with their read, so its wake cannot
    // start owed work before that read. Warm their app links and the Dashboard's
    // roster once the opening response is ready.
    if (canWarm) {
      if (!chat && view != 'updates') {
        host.woken(env, space.eid)
        if (!dashboardRead) warmRoster()
      } else if (chosen) {
        warm((mine) => {
          let app = mine.find((app) => app.slug == chosen)
          if (app) host.warmApp(env, space, app)
        })
      }
    }
    if (view == 'updates' && gate == 'page') {
      if (req.method == 'POST') {
        return c.time(
          'updates_form',
          () => updatesAnswer(host.updatesDesk(env, dir), req, space, who),
        )
      }
      if (!reading) return nothingHere(env)
      let shown = await host.shownAnswer(req, env, space, who)
      if (shown) return shown
      let { updatesPage } = await c.time(
        'page_modules',
        host.pages,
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
        host.pages,
      ))
      // Only a document navigation can draw a partial response. The navigator
      // (including older tabs using fetch mode) and kept pictures read it whole.
      let stream = !req.headers.has(FRESH) &&
        req.headers.get(NAVIGATE) != '1' &&
        req.headers.get('sec-fetch-mode') != 'cors'
      // An administrative visit may see the page without a seat in the space.
      // The tiles belong to its writable members, like their live Dashboard rows.
      let tiles = host.dashboardApps(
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
        './operator-matches-answer.ts'
      )
      let side = await sideAnswer(
        req,
        env.BLOBS,
        space,
        (q) => host.storeQuery(env, space, who, q) as Promise<Bundle[]>,
      )
      if (side) return side
      let { matchesPage } = await host.pages()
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
      let { versionPage } = await host.pages()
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
          host.pages,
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
        if (stream) {
          return openingChat(canWarm ? warmRoster : undefined, ...args)
        }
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
      let [support, deskPage, mine, spaces, name, panes, staff, picture] =
        await Promise
          .all([
            host.supportFor(env, walkTo(space.slug, space.eid), dir),
            host.desk(),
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
          side: { apps: sideApps(mine), name, picture, admin: staff },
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
      return host.numberLogin(req, env, dir, space, person, softphone)
    }
    if (view == 'selling' && (reading || req.method == 'POST')) {
      return selling(req, env, dir, space, who, url)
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
        return await host.exportOf(env, space, who) ?? nothingHere(env)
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
}
