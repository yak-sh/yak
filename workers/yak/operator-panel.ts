// Carry a person's existing browser session into the platform frame, an app
// writer's beside their app or anyone's in the yaks.app extension's side
// panel (@yaks/extension): a ticket the frame bears on every request.
import { writes } from '@yaks/member'
import { appCodes } from '@yaks/member/app-authority'
import { minted } from '@yaks/graph'
import { apex, url } from '@yaks/platform/host'
import {
  ADDRESS,
  hostOf,
  type StoreDoor,
  taskEntityPath,
} from '@yaks/platform/routes'
import {
  PANEL,
  PANEL_START,
  type PanelProblem,
} from '@yaks/operator/operator-panel'
import { instrumentEid } from '@yaks/platform/instrument'
import { sandboxed } from '@yaks/platform/installs'
import type { Answer } from './apps.ts'
import { appRoleFor, directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import { opened, seal } from '@yaks/platform/seal'
import { carried } from '@yaks/identity/socket-door'
import { sessionAt, type Who } from './session.ts'
import { held, sessionId } from './browser-sessions.ts'
import { caught } from '@yaks/workerd/defects'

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

let launch = (env: Env, words: Record<string, string>) => {
  let to = new URL(url(env, PANEL))
  to.search = new URLSearchParams(words).toString()
  return new Response(null, {
    status: 303,
    headers: { ...privatePage, location: to.href },
  })
}

/** The browser follows this redirect into the platform's origin. The Location
 * of a navigation redirect is opaque to fetch and app service workers. */
export let startPanel: Answer = async ({ env, req, path, space, app, who }) => {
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
  let claims = await sessionAt(req, env, space.eid)
  if (!claims || claims.person != who.person) {
    return launch(env, { problem: 'signin' })
  }
  let address = req.headers.get(ADDRESS) ?? req.url
  let origin = new URL(address).origin
  let ticket = await seal(
    'operator-panel',
    {
      person: claims.person,
      via: claims.via,
      session: claims.session,
      ...claims.render ? { render: true as const } : {},
      exp: Math.min(claims.exp, Math.floor(Date.now() / 1000) + TICKET),
      origin,
      space: space.eid,
      app: app.eid,
    } satisfies Ticket,
    env.SESSION_SECRET,
  )
  return launch(env, { ticket })
}

/** Recheck the app and its standing for a scoped Operator conversation. */
export let contentAccess = async (
  env: Env,
  space: string,
  app: string,
  person: string,
) => {
  let dir = directoryAt(env)
  let found = await dir.appAt(app)
  if (
    !found || found.space.eid != space || found.space.trashed ||
    found.app.trashed || sandboxed(found.app)
  ) return false
  return !!(await appRoleFor(env, dir, found.space, found.app, person)).role
}

/** The yaks.app extension's side panel opens the person's own conversation,
 * signed in as they are on yaks.app: the frame's first load names the
 * extension it sits in (`parent`) and, once they chose one, the space
 * (`space`), and it is sent on with a ticket as an app's frame is
 * (`startPanel`). They talk in the space they chose, else their own. */
let lendPanel = async (
  req: Request,
  env: Env,
  q: URLSearchParams,
): Promise<Response> => {
  let { panelProblemPage } = await import('@yaks/operator/panel-page')
  let parent = q.get('parent') ?? ''
  if (!EXTENSION.test(parent)) return denied()
  if (!env.SESSION_SECRET) {
    caught(new Error('Operator panel cannot sign a ticket'), { lend: parent })
    return panelProblemPage(env, 'connect')
  }
  let dir = directoryAt(env)
  let claims = await sessionAt(req, env, null, dir)
  if (!claims) return panelProblemPage(env, 'signedout')
  let seats = (await dir.seated(claims.person))
    .filter((s) => !s.space.trashed && writes(s.role))
    .sort((a, b) => Number(b.own) - Number(a.own))
  let seat = seats.find((s) => s.space.slug == q.get('space')) ?? seats[0]
  if (!seat) return panelProblemPage(env, 'connect')
  let ticket = await seal(
    'operator-panel',
    {
      person: claims.person,
      via: claims.via,
      session: claims.session,
      ...claims.render ? { render: true as const } : {},
      exp: Math.min(claims.exp, Math.floor(Date.now() / 1000) + TICKET),
      origin: parent,
      space: seat.space.eid,
    } satisfies Ticket,
    env.SESSION_SECRET,
  )
  return launch(env, { ticket })
}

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

/** The frame and its private transport, on the platform origin. */
export let answerPanel = async (
  req: Request,
  env: Env,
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
  let problem = async (why: PanelProblem, status = 403) =>
    opening
      ? (await import('@yaks/operator/panel-page')).panelProblemPage(env, why)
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
  if (!ticket || ticket.exp <= Date.now() / 1000) return problem('restore', 401)
  let dir = directoryAt(env)
  let lent = !ticket.app
  let [{ space, app, role }, signed, panes] = await Promise.all([
    dir.target(ticket.space, ticket.person, ticket.app),
    held(env, ticket, dir),
    opening ? dir.panes(ticket.person) : undefined,
  ])
  if (!signed) return problem('signin', 401)
  if (
    !space || space.trashed || lent && !writes(role) ||
    !lent && (!app || app.space != space.eid || app.trashed || sandboxed(app))
  ) return problem('connect')
  let standing = app && !lent
    ? await appRoleFor(env, dir, space, app, ticket.person)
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
    session: sessionId(ticket),
    until: ticket.exp,
  }
  let { panelPage, operatorAnswer, storeAnswer } = await import(
    './operator-page.ts'
  )
  let scope = {
    ...app && !lent ? { app: app.slug } : {},
    origin: ticket.origin,
    ...lent ? { lent: true as const } : {},
  }
  if (opening) {
    try {
      return await panelPage(
        env,
        space,
        who,
        lent ? null : app,
        bearer,
        scope.origin,
        lent,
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
  if (door) return storeAnswer(req, env, space, who, door)
  let item = address.searchParams.get('item')
  if (item && minted(item) && req.method == 'GET') {
    if (contentApp) return denied(404)
    let detail = new URL(taskEntityPath(space.slug, item), address)
    detail.searchParams.set('popup', '')
    let { tasksPage } = await import('./tasks.ts')
    return tasksPage(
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
  return await operatorAnswer(
    new Request(req, { headers }),
    env,
    space,
    who,
    scope,
  ) ??
    denied(404)
}
