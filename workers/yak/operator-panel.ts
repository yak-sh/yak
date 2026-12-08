// Carry an app writer's existing browser session into the platform frame,
// or a browser extension's sign-in into the frame it shows in its side
// panel (@yaks/extension): a ticket the frame bears on every request.
import { writes } from '@yaks/member'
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
  PANEL_LEND,
  PANEL_START,
  type PanelProblem,
} from '@yaks/platform/operator-panel'
import { instrumentEid } from '@yaks/platform/instrument'
import { sandboxed } from '@yaks/platform/installs'
import type { Answer } from './apps.ts'
import { directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import { opened, seal } from './lib/token.ts'
import { carried } from './protocol.ts'
import { sessionAt, type Who } from './session.ts'
import { held, sessionId } from './browser-sessions.ts'
import { held as granted } from './grant-rows.ts'
import { asking } from './asking.ts'
import { caught } from './defects.ts'

/** What a frame's ticket says: whose it is and what it came in on, the
 * parent it sits in (`origin`), and the space and app it shows. A ticket
 * with no app shows the person's whole conversation beside a browser
 * extension's tab, and stands as long as the extension's sign-in (`grant`)
 * does; one with an app, as long as the browser session it came from. */
type Ticket = {
  person: string
  via: string
  session?: string
  render?: true
  exp: number
  origin: string
  space: string
  app?: string
  grant?: string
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
  if (!writes(who.role) || who.guest || who.visit || sandboxed(app)) {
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

/** A ticket for a browser extension signed in to the platform: its OAuth
 * token, borne as a bearer, traded for the frame of the person's own
 * conversation in the space it names (`space`), to sit in the extension's
 * side panel (`parent`, its origin). Answers `{ticket, until}`, `until` in
 * unix seconds; the frame asks its parent for another before then. */
let lend = async (req: Request, env: Env): Promise<Response> => {
  let refuse = (status: number, message: string) =>
    Response.json({ message }, { status, headers: privatePage })
  if (req.method != 'POST') return refuse(405, 'Ask with POST.')
  let q = new URL(req.url).searchParams
  let parent = q.get('parent') ?? ''
  let origin = req.headers.get('origin')
  if (!EXTENSION.test(parent) || origin && origin != parent) {
    return refuse(403, 'Only a browser extension lends its panel.')
  }
  let { who } = await asking(env, req)
  if (!who || who.via != 'oauth' || !who.grant) {
    return refuse(401, 'Sign in again.')
  }
  if (!env.SESSION_SECRET) {
    caught(new Error('Operator panel cannot sign a ticket'), { lend: parent })
    return refuse(503, 'The chat cannot open now. Try again.')
  }
  let dir = directoryAt(env)
  let found = await dir.space(q.get('space') ?? '')
  let { space, role } = found
    ? await dir.target(found.eid, who.person)
    : { space: null, role: null }
  if (
    !space || space.trashed || !writes(role) ||
    who.spaceEid && who.spaceEid != space.eid
  ) return refuse(403, 'You cannot talk to the Operator in that space.')
  let now = Math.floor(Date.now() / 1000)
  let until = Math.min(who.until ?? now + TICKET, now + TICKET)
  let ticket = await seal(
    'operator-panel',
    {
      person: who.person,
      via: `oauth-grant:${who.grant}`,
      grant: who.grant,
      exp: until,
      origin: parent,
      space: space.eid,
    } satisfies Ticket,
    env.SESSION_SECRET,
  )
  return Response.json({ ticket, until }, { headers: privatePage })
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
  if (address.pathname == PANEL_LEND && hostOf(req, env) == apex(env)) {
    return lend(req, env)
  }
  let door = route(address.pathname)
  if (door == null || hostOf(req, env) != apex(env)) return null
  let opening = door == '' && navigation(req)
  let credential = carried(req) ??
    req.headers.get('authorization')?.replace(/^Bearer /, '')
  let bearer = credential ??
    (opening ? address.searchParams.get('ticket') : null)
  opening &&= !credential
  let problem = async (why: PanelProblem, status = 403) =>
    opening
      ? (await import('./operator-page.ts')).panelProblemPage(env, why)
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
  let [{ space, app, role }, signed] = await Promise.all([
    dir.target(ticket.space, ticket.person, ticket.app),
    ticket.grant
      ? granted(dir, ticket.grant, ticket.person).then((g) => !!g)
      : held(env, ticket, dir),
  ])
  if (!signed) return problem('signin', 401)
  if (
    !writes(role) || !space || space.trashed ||
    !lent && (!app || app.space != space.eid || app.trashed || sandboxed(app))
  ) return problem('connect')
  let who: Who = {
    person: ticket.person,
    role: role ?? null,
    via: instrumentEid(ticket.via),
    ...ticket.grant ? {} : { session: sessionId(ticket) },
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
