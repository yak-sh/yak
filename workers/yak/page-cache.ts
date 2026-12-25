// An app's public pages, kept in Cloudflare's cache at the Site entrypoint
// (T-124419): the gateway's side. Every page view used to read the directory
// twice before a byte was sent; a kept page is answered with none of that.
// What Site may keep, under which key and for how long is
// @yaks/serving/kept's; this binds it to the directory and the Worker.
//
// yak-front (front/) asks Site first for a page any visitor could be sent,
// so a kept page waits on no kernel to start (@yaks/serving/kept-page holds that path).
// It asks a customer's own domain by its hostname, and Site reads whose it is
// on a miss (site.ts `atDomain`). The gateway (apps.ts `served`) asks where
// the front has not already tried the document. On a miss Site serves the address as an
// anonymous visitor would be served it (apps.ts `edged`), and keeps it only
// where @yaks/serving/kept `keepable` and `keep` say it is the same answer
// for everyone.
//
// The gateway remembers, as briefly, every address Site passed and every app
// it served itself of which nothing is ever kept (`unkept`: an unpublished
// private app's, a worker's), and does not ask about them again: such a page
// pays the hop to Site once in a while, not on every view, and a stranger
// walking an app's addresses one by one pays it once. A published private
// app's pages are remembered one address at a time, since its release files
// are still Site's to answer.
//
// A kept page is the page as sent: woven, its base, its home-screen tags, its
// release's addresses, the reporter and the free plan's badge. It is purged
// once a directory write changes what it shows (@yaks/directory/pages-graph),
// and a failing Site leaves the last good page serving.
//
// The visitor's own answer is the gateway's: it counts the view and the use
// from what the kept page says it was, gives the browser the app's own cache
// rule, and answers a revalidation with a 304.
import type { Env } from './env.ts'
import { lentStore } from './machine.ts'
import {
  type Alone,
  dataAtEdge,
  keep as keeping,
  type PublicRead,
  publicRead,
  recordsUse,
  scope,
  type Seen,
  UNKEPT_AT,
} from '@yaks/serving/kept'
import { opens } from '@yaks/platform/answers'
import { asked as askedOf, remember } from '@yaks/serving/kept-page'
import { apex } from '@yaks/platform/host'
import { hostOf, MOUNT, platform, spaceDoor } from '@yaks/platform/routes'
import type { Clock } from '@yaks/workerd/timing'
import { scheduleUse } from '@yaks/directory/used'
import { wake } from '@yaks/store/starting'
import { seen, viewed } from './views.ts'
import { browserOf } from './session.ts'
import { possiblePerson } from '@yaks/directory/directory-copy'
import { background, caught } from '@yaks/workerd/defects'
import { readWithFallback } from '@yaks/workerd/fetch'
import { FRONT_VIEW, isView } from '@yaks/visits/view-point'

/** What a page of an app owes as the gateway answers it: its count
 * (views.ts), and its store booted where a browser goes on to run it, since
 * the page's scripts ask the store next (@yaks/store/starting `wake`).
 * yak-front does the same for a page it answers from the edge (front.ts
 * `kept`). */
export let shown = (
  env: Env,
  req: Request,
  page: Response,
  at: Seen,
  signedIn: boolean,
): Response => {
  if (req.headers.get(FRONT_VIEW) == '1' && !signedIn && isView(page)) {
    let out = new Response(page.body, page)
    out.headers.set(FRONT_VIEW, JSON.stringify(at))
    return out
  }
  viewed(env, req, page, at)
  if (signedIn && req.method == 'GET' && at.store && opens(page)) {
    wake(lentStore(env), at.store)
  }
  return page
}

/** An answer Site may keep (@yaks/serving/kept `keep`), saying which app it
 * was a page of (none, for a space's own 404 or index) for the gateway's
 * count, and tagged for its purge. */
export let keep = (
  page: Response,
  space: { eid: string; slug: string; store: string } | null,
  app:
    | {
      eid: string
      slug: string
      store?: string | null
      fence?: string | null
    }
    | null,
  statuses?: number[],
  alone?: Alone,
  read?: PublicRead,
  worker?: number,
) =>
  keeping(
    page,
    {
      space,
      app,
      seen: space
        ? app
          ? {
            ...seen(space, app),
            ...read ? { read } : {},
            ...worker ? { worker } : {},
          }
          : { space: space.slug }
        : {},
    },
    statuses,
    alone,
  )

// The mounts this request's answer owes yak-front word of (`told`), by the
// request's clock, which is the one thing every rung of it holds.
let owed = new WeakMap<object, string>()

/** That the gateway served an app nothing of which is ever kept, mounted at
 * `at`: it asks Site about none of the app's addresses for a while, and tells
 * yak-front to do the same. */
export let unkept = (req: Request, env: Env, at: string, c: Clock) => {
  if (env.SITE) {
    remember(env.SITE, scope(hostOf(req, env), req.headers.get(MOUNT), at))
  }
  owed.set(c, at)
}

/** This answer, saying what `unkept` found. A socket's answer carries nothing
 * more: nothing here can copy the runtime's own socket. */
export let told = (res: Response, c: Clock) => {
  let at = owed.get(c)
  if (!at || res.status == 101) return res
  let headers = new Headers(res.headers)
  headers.set(UNKEPT_AT, at)
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

/** The gateway's half: the kept page for this request, counted, or null
 * when Site passed and the gateway serves it itself, as it does a stranger's
 * page when the `session` of a person it verified asks. */
export let asked = (
  req: Request,
  env: Env,
  c: Clock,
  session: string | null = null,
) =>
  env.SITE
    ? askedOf(
      req,
      env.SITE,
      hostOf(req, env),
      req.headers.get(MOUNT),
      c,
      (answer, at) => {
        shown(env, req, answer, at, !!session)
        if (answer.status < 400 && recordsUse(req)) {
          scheduleUse(lentStore(env), at.app)
        }
      },
      session,
    )
    : Promise.resolve(null)

// A cold Site fill can wait on a directory that has stopped answering.
// The gateway's own directory route can answer from its serving copy.
let DATA_STALL = 2_000

/** Give Site a head start on public data while the gateway issues the
 * browser seal. A held fill cannot keep the gateway from serving the read. */
export let data = async (
  req: Request,
  env: Env,
  c: Clock,
  draw: (req: Request) => Promise<Response>,
): Promise<Response> => {
  let host = hostOf(req, env), path = new URL(req.url).pathname
  let site = env.SITE
  if (
    !site || !env.SESSION_SECRET || host == apex(env) ||
    platform(host, path, env) || spaceDoor(path) || !dataAtEdge(req, path) ||
    possiblePerson(req)
  ) return await draw(req)
  let browser = await browserOf(req, env.SESSION_SECRET, env)
  if (!browser) return await draw(req)
  let { response } = await readWithFallback(
    (signal) =>
      askedOf(
        req,
        site,
        host,
        req.headers.get(MOUNT),
        c,
        (_res, at) => {
          if (publicRead(path) == 'query') scheduleUse(lentStore(env), at.app)
        },
        null,
        signal,
        { browser: { via: browser.via, apex: apex(env) } },
      ).catch((error) => {
        if (!signal.aborted) {
          caught(error, { request: 'Site public read', path })
        }
        return null
      }),
    (signal) => draw(new Request(req, { signal })),
    DATA_STALL,
    req.signal,
    background,
    env.CLOCK,
  )
  return response
}
