// A page of ours opened in Cloudflare's browser (yak-browser, browser/), signed
// in as whoever asks, and the steps a person would take on it: the door an
// agent checking yaks.app live drives a browser through, since the box it runs
// on has none (T-1637). It answers what the browser visit renders: the
// screenshots, the page's text, console, errors and status. Each page it
// opens is tagged as an agent's check (@yaks/browser/visit
// `asCheck`), so what the page reports breaking files no bug: this visit's
// answer lists it.
//
// Test accounts browse with their session cookie, or with none, to see a page
// as a stranger does. A visit may bring the page's document as a checkout
// renders it, to see a change before it deploys (@yaks/browser/visit `html`).
// The private admin door accepts the admin bot's OAuth
// grant and issues a short-lived directory credential for the browser.
//
// Only accounts the fleet holds may ask: its test accounts, the demo account
// and the admin bot (@yaks/platform/bots `isFleetAddress`). The browser time is
// the platform's, spent checking the platform, and a person's own sign-in never
// goes into a browser that automation drives, the platform owner's included
// (T-2254). The admin bot may ask for a look at the platform owner's pages
// instead (look.ts): a sealed, recorded, read-only sign-in of its own.
// Account cookies go only to visits on our own zone. Mockups use a separate
// origin held by the browser for that visit.
import { COOKIE, cookieValue } from '@yaks/platform/cookie'
import { apex } from '@yaks/platform/host'
import { ADMIN as ADMIN_BOT, isFleetAddress } from '@yaks/platform/bots'
import {
  ADMIN,
  ADMIN_BROWSE,
  adminPage,
  BROWSE,
  onZone,
} from '@yaks/platform/routes'
import type { Directory } from '@yaks/directory/directory'
import type { Asking } from '@yaks/identity/asking'
import type { Keeping } from '@yaks/identity/browser-cookie'
import type { Sessions } from '@yaks/identity/session'
import type { Bucket } from '@yaks/blob/object'
import type { Write } from './action.ts'
import { HOST_COOKIE } from '@yaks/platform/cookie'
import { sessionCookie } from '@yaks/identity/browser-cookie'
import { opened, seal } from '@yaks/platform/seal'
import { caught } from '@yaks/workerd/defects'
import { system } from '@yaks/fp'
import { CallError, refused } from '@yaks/tools/errors'
import { browserRequestId } from '@yaks/trace/browser'
import {
  allowed,
  asCheck,
  bounded,
  BROWSE_MOST,
  BROWSE_WAIT,
  browsePermissions,
  type BrowseVisit,
  checkBrowseWaits,
  type Cookie,
  type Step,
  type View,
  visitTime,
  waiting,
} from '@yaks/browser/visit'
import {
  MOCKUP_BYTES,
  type MockupFile,
  mockupPath,
  mockupTooLarge,
} from '@yaks/browser/mockup'
import { browseStream, keptKey, seen, timedOut } from '@yaks/browser/render'
import {
  BROWSE_ID,
  browsePage,
  codeKey,
  HTML_BYTES,
  HTML_LIMIT,
  PROGRESS,
  readAsk,
  WIRE,
} from '@yaks/browser/visit-wire'

/** What a visit reads of its host's settings. */
export type BrowseEnv = Keeping & Parameters<typeof browseStream>[0] & {
  /** where a visit's reply is kept, to be asked for again */
  BLOBS?: Pick<Bucket, 'get' | 'put'>
}

/** What a host lends the browse door. */
export type BrowseHost<E> =
  & Pick<Sessions<E>, 'sessionAt'>
  & Pick<Asking<E>, 'adminWho'>
  & {
    directory: (env: E) => Directory
    /** how a look is recorded */
    stamping: (env: E) => Write
  }

let PATH = BROWSE
let ADMIN_PATH = ADMIN_BROWSE

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/** What a caller posts: the page, its window and the steps taken on it. */
export type Asked = {
  url: string
  view?: Partial<View>
  steps?: Step[]
  allow?: string[]
  /** Open the page as a stranger, holding no cookie at all. */
  signedOut?: boolean
  /** Open the page as the platform's owner sees it, read-only (look.ts): the
   * admin bot's to ask. */
  look?: boolean
  /** The document the page answers with, as a checkout renders it. */
  html?: string
  mockup?: MockupFile[]
}

// A phone's window unless the caller names another.
let PHONE: View = { width: 390, height: 844, wait: 1000, touch: true }

// During T-3638 the checks account's directory reads took 7.3 s in series,
// and the admin account's last lookup finished 14 s after the request began.
// Leave room for a direct read when the serving copy is cold or fenced.
let PREPARE = 15_000
type WaitingOn = (stage: string) => void

// The caller's session, as the cookies a browser signed in at the apex holds:
// the shared one every space's host reads, and the apex's own (browser-
// cookie.ts `HOST_COOKIE`).
let held = (token: string, env: BrowseEnv): Cookie[] => [
  {
    name: COOKIE,
    value: token,
    domain: `.${apex(env)}`,
    path: '/',
    secure: true,
    httpOnly: true,
  },
  {
    name: HOST_COOKIE,
    value: token,
    url: `https://${apex(env)}/`,
    path: '/',
    secure: true,
    httpOnly: true,
  },
]

let ADMIN_COOKIE = '__Secure-yak_admin_browse'
type AdminVisit = { person: string; until: number }

// The private forwarder authenticates the request. The remote browser only
// gets a short-lived cookie for reading admin pages, even if a step leaves
// the directory or follows a link into an app.
let adminCookie = async (
  env: BrowseEnv,
  person: string,
  visit: number,
): Promise<Cookie> => ({
  name: ADMIN_COOKIE,
  value: await seal(
    'admin-browse',
    {
      person,
      until: Date.now() + 60_000 + visit,
    } satisfies AdminVisit,
    env.SESSION_SECRET!,
  ),
  url: `https://${apex(env)}${ADMIN}`,
  path: ADMIN,
  secure: true,
  httpOnly: true,
})

// A look's sign-in: the apex's own cookie alone, which no space's host reads,
// so an app's page or worker never holds it.
let lookCookie = (token: string, env: BrowseEnv): Cookie => ({
  name: HOST_COOKIE,
  value: token,
  url: `https://${apex(env)}/`,
  path: '/',
  secure: true,
  httpOnly: true,
})

/** The admin a visit's browser was opened for, by its short-lived cookie, or
 * null. */
export let browsingAdmin = async (
  req: Request,
  env: { SESSION_SECRET?: string },
): Promise<string | null> => {
  let token = cookieValue(req.headers.get('cookie'), ADMIN_COOKIE)
  if (!token || !env.SESSION_SECRET) return null
  let visit = await opened<AdminVisit>(
    'admin-browse',
    token,
    env.SESSION_SECRET,
  )
  return visit && visit.until > Date.now() ? visit.person : null
}

let prepared = async (
  asked: Asked | null,
  env: BrowseEnv,
  person: string,
  token: string | null,
  bytes: number,
  look?: string,
): Promise<BrowseVisit | Response> => {
  let mockup = asked?.mockup
  // The page, and every page an `open` step goes on to, is one of ours (or
  // the mockup's): a browser asked for anything else is the caller's mistake.
  let ours = (href: string | undefined): href is string =>
    !!href && /^https:/.test(href) &&
    (mockup != null ? mockupPath(href) != null : onZone(href, env) != null)
  let offZone = (at = '') =>
    json(400, 'off_zone', `${at}name an https address on ${apex(env)}`)
  let url = typeof asked?.url == 'string' && ours(asked.url) && asked.url
  if (!asked || !url) return offZone()
  checkBrowseWaits(asked.view, asked.steps)
  let steps = asked.steps ?? []
  let away = steps.findIndex((step) =>
    'open' in step &&
    !ours(URL.parse(String(step.open), url)?.href)
  )
  if (away >= 0) return offZone(`steps[${away}].open: `)
  let html = typeof asked.html == 'string' ? asked.html : undefined
  if (mockup != null && bytes > MOCKUP_BYTES) {
    let error = mockupTooLarge()
    return json(413, error.code, error.message)
  }
  if (
    mockup == null && ((html?.length ?? 0) > HTML_LIMIT || bytes > HTML_BYTES)
  ) {
    return json(
      413,
      'html_too_large',
      `a page's document runs to ${
        HTML_LIMIT / 1_000_000
      } million characters at most`,
    )
  }
  if (look && (mockup != null || asked.signedOut === true)) {
    return json(400, 'look', 'A look opens a page of ours, signed in.')
  }
  if (!token && !look && !adminPage(url, env)) {
    return json(403, 'admin_page', `choose an ${ADMIN} page on ${apex(env)}`)
  }
  // Every page of ours the visit opens is an agent's check
  // (@yaks/browser/visit `asCheck`), so its page's report door files
  // no bug for what the visit's own answer lists, only a server failure, and
  // the funnel counts it apart from a person's. A mockup is no page of ours,
  // and is opened as named.
  let view = { ...PHONE, ...asked.view }
  let opening = {
    url,
    view,
    cookies: mockup != null || asked.signedOut === true
      ? []
      : look
      ? [lookCookie(look, env)]
      : token
      ? held(token, env)
      : [
        await adminCookie(
          env,
          person,
          Math.min(
            visitTime({ view, steps, audit: false }),
            BROWSE_MOST + BROWSE_WAIT,
          ),
        ),
      ],
    steps,
    allow: browsePermissions(asked.allow),
    // axe-core belongs to app_preview. A browser visit reads the page and
    // takes the steps it was asked to take.
    audit: false,
    ...html ? { html } : {},
    ...mockup != null ? { mockup } : {},
  }
  let visit = mockup == null ? asCheck(opening) : opening
  if (allowed(visit) > BROWSE_MOST) {
    return json(
      400,
      'browser_steps_too_long',
      `The visit's steps need more than its ${
        BROWSE_MOST / 60_000
      } minutes of browser time. Split the visit.`,
    )
  }
  if (waiting(visit) > BROWSE_WAIT) {
    return json(
      400,
      'browser_wait_too_long',
      `The visit's waits add up to more than its ${
        BROWSE_WAIT / 60_000
      } minutes. Shorten them or split the visit.`,
    )
  }
  return visit
}

/** The browse door over what a host lends: `path` says which of its two
 * addresses was asked, a test account's or the admin's. */
export let browseDoor = <E extends BrowseEnv>(
  host: BrowseHost<E>,
): (req: Request, env: E, path?: string) => Promise<Response> => {
  let adminCaller = async (
    req: Request,
    env: E,
    dir: Directory,
    waitingOn: WaitingOn,
  ) => {
    waitingOn('Reading the platform space for the admin browser visit')
    let meta = await dir.platform()
    if (!meta || !env.SESSION_SECRET) {
      return json(
        503,
        'no_platform',
        'admin visits require a configured platform',
      )
    }
    waitingOn('Verifying the admin browser credential')
    let who = await host.adminWho(env, req, (person) => {
      waitingOn('Checking the platform owner seat for the admin browser visit')
      return dir.role(meta, person)
    })
    if (!who.person || who.role != 'owner') {
      return json(403, 'admin_account', 'choose the platform admin bot')
    }
    waitingOn('Looking up the admin bot for the browser visit')
    if (who.person != await dir.personAt(ADMIN_BOT)) {
      return json(403, 'admin_account', 'choose the platform admin bot')
    }
    return { person: who.person, token: null }
  }

  let sessionCaller = async (
    req: Request,
    env: E,
    dir: Directory,
    waitingOn: WaitingOn,
  ) => {
    waitingOn('Checking whether the browser session is still valid')
    let claims = await host.sessionAt(req, env, null, dir)
    let token = sessionCookie(req, env)
    if (!claims || !token) {
      return json(
        401,
        'unauthorized',
        'sign in: this door takes a session cookie',
      )
    }
    waitingOn('Reading the test account for the browser visit')
    let known = await dir.known(claims.person)
    if (!isFleetAddress(known?.email ?? '')) {
      return json(
        403,
        'not_a_test_account',
        'the browser is for accounts the fleet holds: sign in as one with --as',
      )
    }
    return {
      person: claims.person,
      token: known?.email == ADMIN_BOT ? null : token,
    }
  }

  let callerOf = (
    req: Request,
    env: E,
    path: string,
    waitingOn: WaitingOn,
  ) =>
    (path == ADMIN_PATH ? adminCaller : sessionCaller)(
      req,
      env,
      host.directory(env),
      waitingOn,
    )

  // A look's sign-in for the admin bot, sealed and recorded (./look.ts), or the
  // refusal: only the admin's door asks for one.
  let lookOf = async (env: E, path: string, person: string) => {
    if (path != ADMIN_PATH) {
      return json(403, 'look', "A look is the platform admin bot's to ask for.")
    }
    let { lookFor } = await import('./look.ts')
    let looked = await lookFor(
      env,
      host.directory(env),
      person,
      host.stamping(env),
    )
    return looked?.token ?? json(
      403,
      'look',
      'The look was not opened: the platform has no single owner to look as, ' +
        'or the look could not be recorded.',
    )
  }

  // A reply whose stream was lost on its way to the caller, asked for again by
  // its visit's id once the visit has ended (@yaks/browser/render `keptKey`). Only the
  // caller who asked for the visit gets it.
  let keptReply = async (req: Request, env: E, path: string, id: string) => {
    let caller = await callerOf(req, env, path, () => {})
    if (caller instanceof Response) return caller
    let kept = await env.BLOBS?.get(keptKey(caller.person, id))
    if (!kept) {
      return json(404, 'browse_not_kept', 'this visit has no kept reply yet')
    }
    return new Response(kept.body, { headers: { 'content-type': WIRE } })
  }

  // The sign-in code a visit's code step waits for, sent by the visit's caller
  // while it is open and read by the browser service (@yaks/browser/visit
  // `Codes`).
  let codeSent = async (req: Request, env: E, path: string, id: string) => {
    let caller = await callerOf(req, env, path, () => {})
    if (caller instanceof Response) return caller
    let sent = await req.json().catch(() => null) as { code?: unknown } | null
    let code = String(sent?.code ?? '')
    if (!/^\d{6}$/.test(code) || !env.BLOBS) {
      return json(400, 'browse_code', 'send the six digits of a sign-in code')
    }
    await env.BLOBS.put(codeKey(id), code)
    return Response.json({})
  }

  let visitOf = async (
    req: Request,
    env: E,
    path: string,
    signal: AbortSignal,
    setStage: WaitingOn,
  ) => {
    let waitingOn: WaitingOn = (stage) => {
      signal.throwIfAborted()
      setStage(stage)
    }
    let caller = await callerOf(req, env, path, waitingOn)
    if (caller instanceof Response) return caller
    let { person, token } = caller
    let stream = req.headers.get('content-type') == WIRE
    waitingOn('Reading the browser visit request body')
    let file = stream ? await readAsk<Asked>(req.body) : undefined
    try {
      signal.throwIfAborted()
      let asked = file?.head ??
        await req.json().catch(() => null) as Asked | null
      if (
        asked?.mockup != null && (!file || req.headers.get('accept') != WIRE)
      ) {
        return json(
          400,
          'mockup_upload',
          'Use a browse stream to upload a mockup.',
        )
      }
      let look: string | undefined
      if (asked?.look === true) {
        if (URL.parse(String(asked.url))?.host != apex(env)) {
          return json(403, 'look', `A look opens pages of ${apex(env)} alone.`)
        }
        waitingOn('Sealing and recording the look')
        let sealed = await lookOf(env, path, person)
        if (sealed instanceof Response) return sealed
        look = sealed
      }
      waitingOn('Preparing the browser visit and its cookies')
      let visit = await prepared(
        asked,
        env,
        person,
        token,
        file?.size ?? 0,
        look,
      )
      if (visit instanceof Response) return visit
      signal.throwIfAborted()
      let ready = { visit, person, file }
      file = undefined
      return ready
    } finally {
      await file?.close()
    }
  }

  return async (
    req: Request,
    env: E,
    path = PATH,
  ): Promise<Response> => {
    let id = browserRequestId(req.headers.get(BROWSE_ID))
    let again = req.method == 'GET' && id != null
    let code = req.method == 'PUT' && id != null
    if (req.method != 'POST' && !again && !code) {
      return json(405, 'method_not_allowed', 'post a visit')
    }
    let where = {
      request: `${req.method} ${path}`,
      ...id ? { browse_id: id } : {},
    }
    if (id && !again) {
      console.log({ message: 'Browse reached the kernel', browse_id: id })
    }
    let stage = 'Preparing the browser visit'
    try {
      if (again) return await keptReply(req, env, path, id!)
      if (code) return await codeSent(req, env, path, id!)
      let asked = await bounded(
        env.CLOCK ?? system,
        PREPARE,
        () => stage,
        (signal) =>
          visitOf(req, env, path, signal, (next) => {
            stage = next
          }),
      )
      if (asked instanceof Response) return asked
      let { visit, person, file } = asked
      Object.assign(where, {
        browse_page: browsePage(visit.url),
        browse_caller: person,
        browse_input: visit.view.touch ? 'touch' : 'mouse',
        browse_document: visit.mockup != null
          ? 'mockup'
          : visit.html || file?.body
          ? 'posted'
          : 'served',
      })
      if (req.headers.get('accept') == WIRE) {
        try {
          return await browseStream(
            env,
            { ...file, head: visit },
            where,
            req.headers.get(PROGRESS) == '1',
          )
        } catch (e) {
          await file?.close()
          throw e
        }
      }
      await file?.close()
      return Response.json(await seen(env, visit, undefined, where))
    } catch (e) {
      if (e instanceof CallError) return refused(e)
      caught(e, where)
      if (timedOut(e)) return json(504, 'browser_timeout', (e as Error).message)
      return json(502, 'browser_failed', (e as Error).message)
    }
  }
}
