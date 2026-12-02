// Carry an app writer's existing browser session into the platform frame.
import { writes } from '@yaks/member'
import { apex, url } from '@yaks/platform/host'
import { ADDRESS, hostOf, type StoreDoor } from '@yaks/platform/routes'
import { PANEL, PANEL_START } from '@yaks/platform/operator-panel'
import { instrumentEid } from '@yaks/platform/instrument'
import { sandboxed } from '@yaks/platform/installs'
import type { Answer } from './apps.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { opened, seal } from './lib/token.ts'
import { carried } from './protocol.ts'
import { sessionAt, type Who } from './session.ts'
import { held, sessionId } from './browser-sessions.ts'

type Ticket = {
  person: string
  via: string
  session?: string
  exp: number
  origin: string
  space: string
  app: string
}

let navigation = (req: Request) =>
  req.method == 'GET' && req.headers.get('sec-fetch-mode') == 'navigate' &&
  req.headers.get('sec-fetch-dest') == 'iframe'

let denied = (status = 403) =>
  new Response('Open the chat from the signed-in app page.', {
    status,
    headers: { 'cache-control': 'private, no-store' },
  })

/** The browser follows this redirect into the platform's origin. The Location
 * of a navigation redirect is opaque to fetch and app service workers. */
export let startPanel: Answer = async ({ env, req, path, space, app, who }) => {
  if (path != PANEL_START) return null
  if (
    !navigation(req) || !who.person || !writes(who.role) || who.guest ||
    who.visit || sandboxed(app) || !env.SESSION_SECRET
  ) return denied()
  let claims = await sessionAt(req, env, space.eid)
  if (!claims || claims.person != who.person) return denied()
  let address = req.headers.get(ADDRESS) ?? req.url
  let origin = new URL(address).origin
  let ticket = await seal(
    'operator-panel',
    {
      person: claims.person,
      via: claims.via,
      session: claims.session,
      exp: Math.min(claims.exp, Math.floor(Date.now() / 1000) + 4 * 3600),
      origin,
      space: space.eid,
      app: app.eid,
    } satisfies Ticket,
    env.SESSION_SECRET,
  )
  let to = new URL(url(env, PANEL))
  to.searchParams.set('ticket', ticket)
  return new Response(null, {
    status: 303,
    headers: {
      location: to.href,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    },
  })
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
  let origin = req.headers.get('origin')
  if (origin && origin != url(env) || !env.SESSION_SECRET) return denied()
  let opening = door == '' && navigation(req)
  let bearer = opening
    ? address.searchParams.get('ticket')
    : carried(req) ?? req.headers.get('authorization')?.replace(/^Bearer /, '')
  if (!bearer || bearer.length > 4096) return denied()
  let ticket = await opened<Ticket>(
    'operator-panel',
    bearer,
    env.SESSION_SECRET,
  )
  if (!ticket || ticket.exp <= Date.now() / 1000) return denied(401)
  let dir = dirPart.directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let [{ space, app, role }, signed] = await Promise.all([
    dir.target(ticket.space, ticket.person, ticket.app),
    held(env, ticket.person, ticket.via, ticket.session, dir),
  ])
  if (
    !signed || !writes(role) || !space || !app || app.space != space.eid ||
    space.trashed || app.trashed || sandboxed(app)
  ) return denied()
  let who: Who = {
    person: ticket.person,
    role: role ?? null,
    via: instrumentEid(ticket.via),
    session: sessionId(ticket),
    until: ticket.exp,
  }
  let { panelPage, operatorAnswer, storeAnswer } = await import(
    './operator-page.ts'
  )
  let scope = { app: app.slug, origin: ticket.origin }
  if (opening) return panelPage(env, space, who, app, bearer, scope.origin)
  if (door) return storeAnswer(req, env, space, who, door)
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
