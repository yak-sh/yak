// Carry an app writer's existing browser session into the platform frame.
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
  PANEL_START,
  type PanelProblem,
} from '@yaks/platform/operator-panel'
import { instrumentEid } from '@yaks/platform/instrument'
import { sandboxed } from '@yaks/platform/installs'
import type { Answer } from './apps.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { opened, seal } from './lib/token.ts'
import { carried } from './protocol.ts'
import { sessionAt, type Who } from './session.ts'
import { held, sessionId } from './browser-sessions.ts'
import { caught } from './defects.ts'

type Ticket = {
  person: string
  via: string
  session?: string
  exp: number
  origin: string
  space: string
  app: string
}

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
      exp: Math.min(claims.exp, Math.floor(Date.now() / 1000) + 4 * 3600),
      origin,
      space: space.eid,
      app: app.eid,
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
  let dir = dirPart.directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let [{ space, app, role }, signed] = await Promise.all([
    dir.target(ticket.space, ticket.person, ticket.app),
    held(env, ticket.person, ticket.via, ticket.session, dir),
  ])
  if (!signed) return problem('signin', 401)
  if (
    !writes(role) || !space || !app || app.space != space.eid ||
    space.trashed || app.trashed || sandboxed(app)
  ) return problem('connect')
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
  if (opening) {
    try {
      return await panelPage(env, space, who, app, bearer, scope.origin)
    } catch (error) {
      caught(error, {
        request: 'operator panel',
        space: space.slug,
        app: app.slug,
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
