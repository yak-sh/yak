// An Operator's panel opened and answered: a ticket carries a person's browser
// session into the platform's frame, an app writer's beside their app or
// anyone's in the yaks.app extension's side panel (@yaks/extension), and the
// frame bears it on every request. The sessions, roles and pages are what its
// host lends (`PanelDoorHost`).
import { writes } from '@yaks/member'
import { appCodes, type appStanding } from '@yaks/member/app-authority'
import { minted } from '@yaks/graph'
import { apex, type Host, url } from '@yaks/platform/host'
import {
  ADDRESS,
  hostOf,
  type StoreDoor,
  taskEntityPath,
} from '@yaks/platform/routes'
import { instrumentEid } from '@yaks/platform/instrument'
import { sandboxed } from '@yaks/platform/installs'
import { opened, seal } from '@yaks/platform/seal'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Answer } from '@yaks/serving/api-answers'
import { prior } from '@yaks/identity/browser-session-rows'
import { carried } from '@yaks/identity/socket-door'
import type { Claims } from '@yaks/identity/token'
import { caught } from '@yaks/workerd/defects'
import {
  PANEL,
  PANEL_HOME,
  PANEL_START,
  type PanelProblem,
} from './operator-panel.ts'
import type { PageRequests } from './page-requests.ts'
import type { PanelPage } from './panel-page.ts'
import type { StoreAnswers } from './store-answer.ts'
import type { TasksPage } from './tasks-page.ts'

/** The settings of a deployment a panel's doors read. */
export type PanelEnv = Host & { SESSION_SECRET?: string }

/** A browser's sign-in, with the instrument it came in on. */
export type SignedIn = Claims & { via: string }

/** What the host lends a panel's doors. */
export type PanelDoorHost<E> = {
  directory: (env: E) => Directory
  /** the browser's session, where it reaches `space` (null, an account page) */
  session: (
    req: Request,
    env: E,
    space: string | null,
    dir: Directory,
  ) => Promise<SignedIn | null>
  /** whether the session a ticket came from still stands */
  held: (
    env: E,
    credential: Pick<SignedIn, 'person' | 'via' | 'session' | 'render'>,
    dir: Directory,
  ) => Promise<boolean>
  /** a person's standing on one app */
  standing: (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    person: string,
  ) => Promise<ReturnType<typeof appStanding>>
  page: PanelPage<E>
  requests: PageRequests<E>
  store: StoreAnswers<E>['storeAnswer']
  task: TasksPage<E>
}

/** An Operator panel's doors. */
export type PanelDoors<E> = {
  /** an app's page opening its panel */
  startPanel: Answer<E>
  /** whether a person's role in an app opens its Operator */
  contentAccess: (
    env: E,
    space: string,
    app: string,
    person: string,
  ) => Promise<boolean>
  /** the frame and what it asks, or null for another address */
  answerPanel: (req: Request, env: E) => Promise<Response | null>
}

/** What a frame's ticket says: whose it is and what it came in on, the
 * parent it sits in (`origin`), and the space and app it shows. A ticket
 * with no app shows the person's whole conversation beside the yaks.app
 * extension's tab. A ticket stands as long as the browser session it came
 * from. */
type Ticket = {
  person: string
  via: string
  session?: string
  render?: true
  exp: number
  origin: string
  space: string
  app?: string
  /** it stands in a page of the platform's own site, showing the person's
   * whole conversation */
  home?: true
}

// The longest a ticket stands before its frame asks for another, seconds.
let TICKET = 4 * 3600

/** A browser extension's own origin, which its side panel is on. */
let EXTENSION = /^chrome-extension:\/\/[a-p]{32}$/

let privatePage = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
}

let navigation = (req: Request) => {
  let mode = req.headers.get('sec-fetch-mode')
  let dest = req.headers.get('sec-fetch-dest')
  return req.method == 'GET' && (!mode || mode == 'navigate') &&
    (!dest || dest == 'iframe' || dest == 'frame')
}

let denied = (status = 403) =>
  new Response(null, { status, headers: privatePage })

let launch = (env: Host, words: Record<string, string>) => {
  let to = new URL(url(env, PANEL))
  to.search = new URLSearchParams(words).toString()
  return new Response(null, {
    status: 303,
    headers: { ...privatePage, location: to.href },
  })
}

// The frame opened with a ticket for `claims`, sitting in `at.origin` and
// showing `at.space`, about `at.app` where it names one.
let admit = async (
  env: Host,
  secret: string,
  claims: SignedIn,
  at: Pick<Ticket, 'origin' | 'space' | 'app' | 'home'>,
) =>
  launch(env, {
    ticket: await seal(
      'operator-panel',
      {
        person: claims.person,
        via: claims.via,
        session: claims.session,
        ...claims.render ? { render: true as const } : {},
        exp: Math.min(claims.exp, Math.floor(Date.now() / 1000) + TICKET),
        ...at,
      } satisfies Ticket,
      secret,
    ),
  })

let route = (path: string): StoreDoor | '' | null =>
  path == PANEL
    ? ''
    : path == PANEL + '/ws'
    ? 'ws'
    : path == PANEL + '/query'
    ? 'query'
    : path == PANEL + '/apply'
    ? 'apply'
    : null

/** An Operator panel's doors over what `host` lends. */
export let panelDoors = <E extends PanelEnv>(
  host: PanelDoorHost<E>,
): PanelDoors<E> => {
  /** The browser follows this redirect into the platform's origin. The Location
   * of a navigation redirect is opaque to fetch and app service workers. */
  let startPanel: Answer<E> = async ({ env, req, path, space, app, who }) => {
    if (path != PANEL_START) return null
    if (!navigation(req)) return denied()
    if (!who.person) return launch(env, { problem: 'signin' })
    if (!who.role || who.visit || who.appToken || sandboxed(app)) {
      return launch(env, { problem: 'connect' })
    }
    if (!env.SESSION_SECRET) {
      caught(new Error('Operator panel cannot sign a ticket'), { app: app.eid })
      return launch(env, { problem: 'connect' })
    }
    let claims = await host.session(
      req,
      env,
      space.eid,
      host.directory(env),
    )
    if (!claims || claims.person != who.person) {
      return launch(env, { problem: 'signin' })
    }
    let address = req.headers.get(ADDRESS) ?? req.url
    return admit(env, env.SESSION_SECRET, claims, {
      origin: new URL(address).origin,
      space: space.eid,
      app: app.eid,
    })
  }

  /** Recheck the app and its standing for a scoped Operator conversation. */
  let contentAccess = async (
    env: E,
    space: string,
    app: string,
    person: string,
  ) => {
    let dir = host.directory(env)
    let found = await dir.appAt(app)
    if (
      !found || found.space.eid != space || found.space.trashed ||
      found.app.trashed || sandboxed(found.app)
    ) return false
    return !!(await host.standing(env, dir, found.space, found.app, person))
      .role
  }

  /** The yaks.app extension's side panel opens the person's own conversation,
   * signed in as they are on yaks.app: the frame's first load names the
   * extension it sits in (`parent`) and, once they chose one, the space
   * (`space`), and it is sent on with a ticket as an app's frame is
   * (`startPanel`). They talk in the space they chose, else their own. */
  let lendPanel = async (
    req: Request,
    env: E,
    q: URLSearchParams,
  ): Promise<Response> => {
    let { panelProblemPage } = await import('./panel-page.ts')
    let parent = q.get('parent') ?? ''
    if (!EXTENSION.test(parent)) return denied()
    if (!env.SESSION_SECRET) {
      caught(new Error('Operator panel cannot sign a ticket'), { lend: parent })
      return panelProblemPage(env, 'connect')
    }
    let dir = host.directory(env)
    let claims = await host.session(req, env, null, dir)
    if (!claims) return panelProblemPage(env, 'signedout')
    let seats = (await dir.seated(claims.person))
      .filter((s) => !s.space.trashed && writes(s.role))
      .sort((a, b) => Number(b.own) - Number(a.own))
    let seat = seats.find((s) => s.space.slug == q.get('space')) ?? seats[0]
    if (!seat) return panelProblemPage(env, 'connect')
    return admit(env, env.SESSION_SECRET, claims, {
      origin: parent,
      space: seat.space.eid,
    })
  }

  /** A page of the platform's own site opens the conversation of a space
   * its visitor writes (`home`, the space's slug), signed in as their
   * browser is, and is sent on with a ticket as an app's frame is. */
  let homePanel = async (
    req: Request,
    env: E,
    q: URLSearchParams,
  ): Promise<Response> => {
    let { panelProblemPage } = await import('./panel-page.ts')
    if (!env.SESSION_SECRET) {
      caught(new Error('Operator panel cannot sign a ticket'), {
        request: 'home panel',
      })
      return panelProblemPage(env, 'connect')
    }
    let dir = host.directory(env)
    let claims = await host.session(req, env, null, dir)
    if (!claims) return panelProblemPage(env, 'signedout')
    let seat = (await dir.seated(claims.person)).find((s) =>
      s.space.slug == q.get(PANEL_HOME) && !s.space.trashed && writes(s.role)
    )
    if (!seat) return panelProblemPage(env, 'connect')
    return admit(env, env.SESSION_SECRET, claims, {
      origin: url(env),
      space: seat.space.eid,
      home: true,
    })
  }

  /** The frame and its private transport, on the platform origin. */
  let answerPanel = async (
    req: Request,
    env: E,
  ): Promise<Response | null> => {
    let address = new URL(req.url)
    let door = route(address.pathname)
    if (door == null || hostOf(req, env) != apex(env)) return null
    let opening = door == '' && navigation(req)
    let credential = carried(req) ??
      req.headers.get('authorization')?.replace(/^Bearer /, '')
    let bearer = credential ??
      (opening ? address.searchParams.get('ticket') : null)
    opening &&= !credential
    if (opening && !bearer && address.searchParams.has('parent')) {
      return lendPanel(req, env, address.searchParams)
    }
    if (opening && !bearer && address.searchParams.has(PANEL_HOME)) {
      return homePanel(req, env, address.searchParams)
    }
    let problem = async (why: PanelProblem, status = 403) =>
      opening
        ? (await import('./panel-page.ts')).panelProblemPage(env, why)
        : denied(status)
    let origin = req.headers.get('origin')
    if (!opening && origin && origin != url(env)) return denied()
    if (!env.SESSION_SECRET) return problem('connect')
    if (!bearer) {
      let why = address.searchParams.get('problem')
      return problem(why == 'signin' || why == 'connect' ? why : 'restore')
    }
    if (bearer.length > 4096) return problem('connect')
    let ticket = await opened<Ticket>(
      'operator-panel',
      bearer,
      env.SESSION_SECRET,
    )
    if (!ticket || ticket.exp <= Date.now() / 1000) {
      return problem('restore', 401)
    }
    let dir = host.directory(env)
    let lent = !ticket.app && !ticket.home
    let [{ space, app, role }, signed, panes] = await Promise.all([
      dir.target(ticket.space, ticket.person, ticket.app),
      host.held(env, ticket, dir),
      opening ? dir.panes(ticket.person) : undefined,
    ])
    if (!signed) return problem('signin', 401)
    if (
      !space || space.trashed || (lent || ticket.home) && !writes(role) ||
      !lent && !ticket.home &&
        (!app || app.space != space.eid || app.trashed || sandboxed(app))
    ) return problem('connect')
    let standing = app && !lent
      ? await host.standing(env, dir, space, app, ticket.person)
      : null
    if (standing && !standing.role) return problem('connect')
    let contentApp = app && standing && !(writes(role) && appCodes(standing))
      ? app.eid
      : undefined
    let who: Who = {
      person: ticket.person,
      skin: panes?.skin,
      role: role ?? null,
      contentApp,
      via: instrumentEid(ticket.via),
      session: ticket.session ?? prior(ticket.person, ticket.via),
      until: ticket.exp,
    }
    let scope = {
      ...app && !lent ? { app: app.slug } : {},
      origin: ticket.origin,
      ...lent ? { lent: true as const } : {},
    }
    if (opening) {
      try {
        return await host.page(
          env,
          space,
          who,
          lent ? null : app,
          bearer,
          scope.origin,
          lent,
          !!ticket.home,
        )
      } catch (error) {
        caught(error, {
          request: 'operator panel',
          space: space.slug,
          app: scope.app ?? '',
        })
        return problem('connect')
      }
    }
    if (door) return host.store(req, env, space, who, door)
    let item = address.searchParams.get('item')
    if (item && minted(item) && req.method == 'GET') {
      if (contentApp) return denied(404)
      let detail = new URL(taskEntityPath(space.slug, item), address)
      detail.searchParams.set('popup', '')
      return host.task(
        req,
        env,
        space,
        { ...who, person: ticket.person },
        () => Promise.resolve({}),
        detail,
      )
    }
    let headers = new Headers(req.headers)
    headers.delete('authorization')
    return await host.requests(
      new Request(req, { headers }),
      env,
      space,
      who,
      scope,
    ) ??
      denied(404)
  }

  return { startPanel, contentAccess, answerPanel }
}
