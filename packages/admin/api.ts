import { CONTRACTS } from '@yaks/selling/support-contract'
import { NEWS } from '@yaks/mail/platform-news'
import type { Checked } from '@yaks/speech'
// yaks.app as a client speaks it: the sign-in card, the connector, an app's
// two store doors, and the platform's own fee. Everything here is something a
// person could do in a browser — this file holds no credential of its own and
// asks for nothing an account's session does not already carry. The fee door
// is not an exception: it answers to a SEAT in the `yak` space, read off the
// same cookie as everything else, so what makes it the owner's is their
// membership and never something kept here.
//
// The sign-in code has two lives and this module knows both. To a
// `@bot.yak.sh` address the letter lands in the graph this box's `yak` opens,
// where @yaks/mail's pull files it as a `mail` entity, so `codeFor` waits on
// that graph and reads the digits out of the subject. To anyone else's
// address it lands in their mail, which no program here can open, so the
// code is asked for.
//
// The platform's own names are imported, never retyped: `PLATFORM` from the
// router, `COOKIE` from its cookie. A drift on either side is a type error
// rather than a puzzling 401.

import * as systemProcess from '@yaks/process/system'
import { type Clock, sleep } from '@yaks/fp'
import { type Bundle, type Comp, mint, minted } from '@yaks/graph'
import { everyPage } from '@yaks/query/paged'
import { timed } from '@yaks/api/timing'
import { DEPLOY_RECEIPTS, IDEMPOTENCY } from '@yaks/api/headers'
import { brokerKey, type Registered, registration } from '@yaks/connections'

import { CallError, REFUSAL_CODE } from '@yaks/tools/errors'
import { valueIn } from '@yaks/tools/value'
import type { Fee } from './rates.ts'
import { claimed } from '@yaks/secrets/signed'
import {
  INVITE,
  LINK,
  PLATFORM,
  PLATFORM_STORE,
  REACH,
  SLUG,
} from '@yaks/platform/names'
import { PACE } from '@yaks/operator/operator-graph'
import { GIT_STORE } from '@yaks/store/door'
import type { Swept } from '@yaks/admin/mover'
import type { Asked } from './move.ts'
import { COOKIE } from '@yaks/platform/cookie'
import { WORKER_VERSION } from '@yaks/workerd/worker-version'
import { BROWSE, SPEECH_SETUP } from '@yaks/platform/routes'
import { type PosterPage, VIDEO_POSTERS } from '@yaks/blob/poster-backfill'
import { type IconPage, ICONS } from '@yaks/model/app-icon'
import { forwarded } from './forward.ts'
import {
  BROWSE_ID,
  type Frame,
  IncompleteBrowse,
  packet,
  PROGRESS,
  WIRE,
} from '@yaks/browser/visit-wire'
import type { Result, Step } from '@yaks/browser/visit'
import { watches } from '@yaks/browser/limits'
import type { MockupFile } from '@yaks/browser/mockup'
export type { Step } from '@yaks/browser/visit'
export { BROWSE } from '@yaks/platform/routes'

// The zone this client points at, so a probe can aim somewhere else.
export let zone = () => systemProcess.env.get('YAKS_ZONE') ?? PLATFORM

export let apex = (path: string) => `https://${zone()}${path}`

// A space, or a space and an app, as their slugs.
let where = (at: string) => {
  let parts = at.split('/')
  if (parts.length > 2 || parts.some((part) => !SLUG.test(part))) {
    throw new CallError(
      'where',
      `"${at}" is not a space or space/app — try jeff/recipes`,
    )
  }
  return parts
}

// Where an app's store answers. `<space>/<app>` names one app;
// a bare `<space>` is the space's front page, whose api lives at the
// hostname's own root (workers/yak/apps.ts `front`).
export let storeUrl = (at: string, path: string, host = zone()) => {
  let [space, app] = where(at)
  return `https://${space}.${host}${app ? `/${app}` : ''}/api${path}`
}

// A browser's session rides as both cookies a signed-in browser holds: the
// shared one every space's host reads, and the apex's own, which the apex
// alone reads once the shared one stops being honored there
// (@yaks/identity/browser-cookie `SHARED_UNTIL`).
let head = (credential: string, browser: boolean) =>
  browser
    ? { cookie: `${COOKIE}=${credential}; __Host-${COOKIE}=${credential}` }
    : { authorization: `Bearer ${credential}` }

// The claims a session carries, read without the secret (@yaks/secrets/signed
// `claimed`), so a client can say whose session it holds and when it dies
// without asking the platform. Unverifiable here by
// design — the platform is the only one that can say a token is good.
export type Claims = { person: string; space: string | null; exp: number }

export let claimsOf = (session: string): Claims | null => {
  let c = claimed(session) as Claims | null
  return typeof c?.person == 'string' ? c : null
}

// The cookie the sign-in card set, out of the response's own header.
export let cookieOf = (setCookie: string | null): string | null => {
  let m = new RegExp(`(?:^|,\\s*)${COOKIE}=([^;,\\s]+)`).exec(setCookie ?? '')
  return m ? m[1] : null
}

// A session the platform RENEWED, told to whoever is keeping it (T-35380).
// The platform slides a cookie past half its life (workers/yak/identity.ts
// `slid`), so any answer here may carry a new value for the same account, and
// a client that dropped it would sign this box out ninety days after its
// first sign-in however busy it had been. This module holds no credential and
// must not learn where one lives, so it hands the value on: ./tools.ts writes
// it back into the vault.
let told: (fresh: string) => unknown = () => {}

export let renewing = (note: (fresh: string) => unknown) => (told = note)

// `yak --timing` (or YAKS_TIMING=1): one line on stderr per response, the
// same line @yaks/cli prints for the connector door. Read off the command
// line this process was started with, since these calls go to the apex
// rather than through the door the flag was parsed for.
export let timing = {
  on: systemProcess.args.includes('--timing') ||
    systemProcess.env.get('YAKS_TIMING') == '1',
  say: (line: string) => console.error(line),
}

// A connection failure occurs before the request can reach the platform.
export let reconnect = { pauses: [200, 1000, 3000], sleep }

let phase = (err: unknown, name: string) =>
  err instanceof Error &&
  [err, err.cause].some((e) =>
    e instanceof Error && e.message.includes(`client error (${name})`)
  )

// The forwarder closes its listener while draining, for up to systemd's
// 90-second stop timeout. Probe the local door without forwarding a request.
let forwardReady = async (url: string, cancelled?: AbortSignal | null) => {
  let timeout = AbortSignal.timeout(95_000)
  let signal = cancelled ? AbortSignal.any([cancelled, timeout]) : timeout
  let door = new URL(url)
  door.searchParams.delete('url')
  while (!signal.aborted) {
    await reconnect.sleep(250, signal)
    if (signal.aborted) break
    try {
      let r = await fetch(door.href, {
        method: 'HEAD',
        signal,
        redirect: 'manual',
      })
      // A request without a platform URL is answered by the forwarder itself.
      if (r.status == 400) return true
    } catch (err) {
      if (signal.aborted) break
      if (!phase(err, 'Connect') && !phase(err, 'SendRequest')) throw err
    }
  }
  cancelled?.throwIfAborted()
  return false
}

// A read's answer held whole, or null when its JSON did not arrive whole.
let whole = async (r: Response): Promise<Response | null> => {
  if (!/json/.test(r.headers.get('content-type') ?? '')) return r
  let text = await r.text()
  try {
    JSON.parse(text)
  } catch {
    return null
  }
  let held = new Response(text, r)
  Object.defineProperty(held, 'url', { value: r.url, configurable: true })
  return held
}

let again = async (
  go: () => Promise<Response>,
  rereads = false,
  restarting?: (err: unknown) => boolean,
  signal?: AbortSignal | null,
) => {
  for (let pause of reconnect.pauses) {
    signal?.throwIfAborted()
    try {
      let r = await go()
      if (!rereads) return r
      if (r.status < 500) {
        let held = await whole(r)
        if (held) return held
      } else await r.body?.cancel()
    } catch (err) {
      if (restarting?.(err)) throw err
      if (!phase(err, 'Connect') && !(rereads && err instanceof TypeError)) {
        throw err
      }
    }
    await reconnect.sleep(pause, signal ?? undefined)
  }
  signal?.throwIfAborted()
  return go()
}

// EVERY call this client makes: the account's cookie goes out here, a renewed
// one is read back here, `yak --timing` says its line here, and a failed
// connection is tried again here, so no verb has to think about any of them.
let sent = async (
  url: string,
  session?: string,
  init: RequestInit & {
    headers?: Record<string, string>
    rereads?: boolean
    replay?: boolean
    upload?: () => ReadableStream<Uint8Array>
    transport?: typeof fetch
  } = {},
  quiet = false,
  browser = false,
) => {
  let { rereads, replay, upload, transport = fetch, ...rest } = init
  let asked = {
    ...rest,
    headers: { ...init.headers, ...(session ? head(session, browser) : {}) },
  }
  let destination = forwarded(url, session, browser, asked)
  let through = destination.url != url
  let restarting = through
    ? (err: unknown) =>
      phase(err, 'Connect') ||
      !!(replay || rereads) && phase(err, 'SendRequest')
    : undefined
  let send = () =>
    again(
      () =>
        transport(
          destination.url,
          upload ? { ...destination.init, body: upload() } : destination.init,
        ),
      rereads,
      restarting,
      init.signal,
    )
  let go = async () => {
    try {
      return await send()
    } catch (err) {
      if (
        !restarting?.(err) || !await forwardReady(destination.url, init.signal)
      ) {
        throw err
      }
      return send()
    }
  }
  let r = timing.on && !quiet
    ? await timed(timing.say, go)(new Request(url, asked))
    : await go()
  // A forwarded answer reads as the door it was asked of, not the forwarder.
  if (destination.url != url) Object.defineProperty(r, 'url', { value: url })
  let fresh = session && browser ? cookieOf(r.headers.get('set-cookie')) : null
  if (fresh && fresh != session) await told(fresh)
  return r
}

// The letter stays in the graph; only its recipient may turn its sealed
// invitation into a seat. Do not put the link in a CLI argument or log it.
export let inviteIn = (letter: Bundle | undefined, address: string) => {
  let mail = letter?.mail as Comp | undefined
  let doc = letter?.doc as Comp | undefined
  if (mail?.to != address || typeof doc?.body != 'string') {
    throw new CallError('letter', 'no invitation letter for this account')
  }
  let links = (doc.body.match(/https:\/\/[^\s<>]+/g) ?? []).filter((text) => {
    try {
      let url = new URL(text)
      return url.origin == new URL(apex('/')).origin &&
        url.pathname == INVITE &&
        !!url.searchParams.get('t')
    } catch {
      return false
    }
  })
  if (links.length != 1) {
    throw new CallError('letter', 'the letter has no single invitation link')
  }
  return links[0]
}

export let acceptInvite = async (
  session: string,
  letter: Bundle | undefined,
  address: string,
) => {
  let url = inviteIn(letter, address)
  let r: Response
  try {
    r = await sent(url, session, { redirect: 'manual' }, true, true)
  } catch {
    throw new Error('invitation request failed')
  }
  await r.body?.cancel()
  if (r.status != 303) {
    throw new CallError(
      'invite',
      `the invitation was not accepted (${r.status})`,
    )
  }
}

let form = (fields: Record<string, string>) =>
  new URLSearchParams(fields).toString()

let posted = (
  url: string,
  fields: Record<string, string>,
  session?: string,
  browser = false,
) =>
  sent(
    url,
    session,
    {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form(fields),
    },
    false,
    browser,
  )

/** What minting a standing link answers: the URL, the password typed in its
 * place, the id that revokes both, when it dies, and every one this account
 * still has standing. */
export type Link = {
  url: string
  password: string
  id: string
  expires: string
  links: string[]
}

// A STANDING sign-in link for this account (@yaks/identity/link): one URL that
// signs its holder in until it expires, which is what an app directory's
// reviewer is given instead of a mailbox. Still no operator authority — a link
// is worth a session and nothing more, and the cookie this call is made with is
// the longer-lived credential of the two.
export let linkFor = (session: string, days?: number): Promise<Link> =>
  said(posted(apex(LINK), days ? { days: String(days) } : {}, session, true))

/** A page to open in the browser: where, in what window, and what to do. */
export type Browse = {
  url: string
  view?: {
    width?: number
    height?: number
    wait?: number
    touch?: boolean
    dark?: boolean
  }
  steps?: Step[]
  /** Browser permissions the page holds as it opens, such as
   * `notifications`. */
  allow?: string[]
  /** Open the page as a stranger, holding no cookie. */
  signedOut?: boolean
  /** Open the page as the platform's owner sees it, read-only
   * (look.ts): the platform admin's to ask. */
  look?: boolean
  mockup?: MockupFile[]
}

export type Browsed = Exclude<Result, { failed: string }>
export type BrowseFile = () => Pick<Frame<Browse>, 'size' | 'body'>

export let replayBrowse = (asked: Browse) => asked.steps?.every(watches) ?? true

// A page of ours opened in Cloudflare's browser with the account's session.
export let browse = (
  session: string,
  asked: Browse,
  file?: BrowseFile,
  signal?: AbortSignal,
  transport?: typeof fetch,
  id = crypto.randomUUID(),
) =>
  sent(
    apex(BROWSE),
    session,
    {
      method: 'POST',
      redirect: 'manual',
      headers: {
        accept: WIRE,
        'content-type': file ? WIRE : 'application/json',
        [PROGRESS]: '1',
        [BROWSE_ID]: id,
      },
      ...file
        ? { upload: () => packet({ head: asked, ...file() }) }
        : { body: JSON.stringify(asked) },
      // Interactive steps may already have acted on the page.
      replay: replayBrowse(asked),
      signal,
      transport,
    },
    false,
    true,
  )
/** A visit's reply asked for again by its id, once its stream was lost:
 * 404 until the visit has ended (./browse-door.ts `keptReply`). */
export let browseKept = (
  session: string,
  id: string,
  signal?: AbortSignal,
  transport?: typeof fetch,
) =>
  sent(
    apex(BROWSE),
    session,
    {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: WIRE, [BROWSE_ID]: id },
      rereads: true,
      signal,
      transport,
    },
    false,
    true,
  )

/** The sign-in code a visit's code step is waiting for, sent to the visit by
 * its id while it is open (./browse-door.ts `codeSent`). */
export let browseCode = (
  session: string,
  id: string,
  code: string,
  signal?: AbortSignal,
) =>
  said<unknown>(sent(
    apex(BROWSE),
    session,
    {
      method: 'PUT',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', [BROWSE_ID]: id },
      body: JSON.stringify({ code }),
      signal,
    },
    false,
    true,
  ))

export let browseAnswer = async (answer: Response) => {
  let type = answer.headers.get('content-type') ?? ''
  if (answer.ok && type == WIRE) return
  if ([502, 503, 504].includes(answer.status) && !type.includes('json')) {
    await answer.body?.cancel()
    throw new IncompleteBrowse('the gateway could not deliver a browser answer')
  }
  if (!answer.ok) await said(Promise.resolve(answer))
  await answer.body?.cancel()
  throw new Error(
    `/api/browse did not return a screenshot stream; try again${
      traced(answer)
    }`,
  )
}

/** Taking one back, by its id or the front of one. Answers the ids that went. */
export let unlink = async (session: string, id: string): Promise<string[]> =>
  (await said<{ revoked: string[] }>(
    posted(apex(LINK), { revoke: id }, session, true),
  )).revoked

export let FEE = '/api/fee'

let feePath = (space?: string) =>
  space == null ? FEE : `/api/space-fee?space=${encodeURIComponent(space)}`

/** The rate as it stands. Any signed-in account may ask; only an owner of the
 * `yak` space is answered. */
export let feeNow = (session: string, space?: string): Promise<Fee> =>
  said(sent(apex(feePath(space)), session))

/** Set it. Whole basis points — 250 is 2.5%, 0 takes nothing. */
export let setFee = (
  session: string,
  bps: number,
  space?: string,
): Promise<Fee> =>
  said(posted(apex(feePath(space)), { bps: String(bps) }, session))

/** Whether a space sells as the house, on the platform's own account
 * (workers/yak/sell.ts `houses`). */
export type House = { space: string; house: boolean }

export let HOUSE = '/api/house'

/** Whether it does. Only an owner of the `yak` space is answered. */
export let houseNow = (session: string, space: string): Promise<House> =>
  said(sent(apex(`${HOUSE}?space=${encodeURIComponent(space)}`), session))

/** Mark it, or take the mark off. */
export let setHouse = (
  session: string,
  space: string,
  house: boolean,
): Promise<House> =>
  said(posted(apex(HOUSE), { space, house: String(house) }, session))

/** What a space was told of a change to yaks.app (@yaks/mail/platform-news):
 * whether its Operator was asked, and what waits for its connected agent. */
export type News = { space: string; operator: boolean; waiting: string }

/** Tell `space` what changed that bears on its `apps`. Only an owner of the
 * `yak` space is answered. */
export let tellNews = (
  session: string,
  space: string,
  words: string,
  apps: string[],
): Promise<News> =>
  said(posted(apex(NEWS), { space, words, app: apps.join(',') }, session))

/** How every yaks.app Operator's calls are answered: the model that answers,
 * who takes a hard request it hands off, and the model that says its answers
 * aloud where it does not talk (./calls.ts `callsDoor`); none is
 * the quickest on yaks.app, the Operator itself, and the quickest speaker. */
export type Calls = {
  voice_model: string | null
  voice_backend: string | null
  voice_speaker?: string | null
}

export let CALLS = '/api/operator-calls'

/** How they are answered now. Only an owner of the `yak` space is answered. */
export let callsNow = (session: string): Promise<Calls> =>
  said(sent(apex(CALLS), session))

/** Answer them with `model`, hand a hard request to `backend` and say the
 * answers with `speaker`, each where named; else the one now. */
export let setCalls = (
  session: string,
  model: string,
  { backend, speaker }: { backend?: string; speaker?: string } = {},
): Promise<Calls> =>
  said(
    posted(apex(CALLS), {
      voice_model: model,
      ...backend ? { voice_backend: backend } : {},
      ...speaker ? { voice_speaker: speaker } : {},
    }, session),
  )

/** What yaks.app's speech key for `provider` is answered when `model`'s
 * stream is set up as a call sets it up (@yaks/speech `checkSetup`). Only an
 * owner of the `yak` space is answered. */
export let speechSetup = (
  session: string,
  provider: string,
  model: string,
): Promise<Checked> =>
  said(posted(apex(SPEECH_SETUP), { provider, model }, session))

/** A space's monthly model and voice budget (workers/yak/budget.ts). */
export type { SpaceBudget } from '@yaks/billing/budget'
import type { FreeBudget, SpaceBudget } from '@yaks/billing/budget'

export let BUDGET = '/api/budget'

/** The budget as it stands. Only an owner of the `yak` space is answered. */
export let budgetNow = (session: string, space: string): Promise<SpaceBudget> =>
  said(sent(apex(`${BUDGET}?space=${encodeURIComponent(space)}`), session))

/** Set it, in dollars a month; '' hands the space back to its plan's. */
export let setBudget = (
  session: string,
  space: string,
  dollars: string,
): Promise<SpaceBudget> =>
  said(posted(apex(BUDGET), { space, dollars }, session))

export let setCompute = (
  session: string,
  space: string,
  fields: Record<string, string>,
): Promise<SpaceBudget> =>
  said(posted(apex(BUDGET), { ...fields, space }, session))

export let freeBudgetNow = (session: string): Promise<FreeBudget> =>
  said(sent(apex(`${BUDGET}?tier=free`), session))

export let setFreeBudget = (
  session: string,
  dollars: string,
): Promise<FreeBudget> =>
  said(posted(apex(BUDGET), { tier: 'free', dollars }, session))

/** One space's support contract, or the monthly totals across contracts. */
export let supportContracts = <T>(
  session: string,
  space?: string,
  changes?: Record<string, string>,
): Promise<T> =>
  said(
    changes
      ? posted(apex(CONTRACTS), { ...changes, space: space ?? '' }, session)
      : sent(
        apex(CONTRACTS + (space ? `?space=${encodeURIComponent(space)}` : '')),
        session,
      ),
  )

/** Read or set a platform comp. */
import type { SpaceComp } from '@yaks/platform/comp'
export let compNow = (session: string, space: string): Promise<SpaceComp> =>
  said(sent(apex(`/api/comp?space=${encodeURIComponent(space)}`), session))
export let setComp = (
  session: string,
  space: string,
  tier: string,
  reason: string,
  trial = false,
): Promise<SpaceComp> =>
  said(posted(apex('/api/comp'), {
    space,
    tier,
    reason,
    ...(trial ? { trial: 'true' } : {}),
  }, session))

/** Read a space's plan, or give it one for a period with no subscription. */
import type { SpacePlan } from '@yaks/billing/plan-given'
export let planNow = (session: string, space: string): Promise<SpacePlan> =>
  said(sent(apex(`/api/plan?space=${encodeURIComponent(space)}`), session))
export let givePlan = (
  session: string,
  space: string,
  period: { tier: string; from: string; until: string },
): Promise<SpacePlan> =>
  said(posted(apex('/api/plan'), { space, ...period }, session))
/** Record a payment for a space's plan received outside the payment
 * provider, against the plan's current period. */
export let payPlan = (
  session: string,
  space: string,
  payment: { paid: string; method: string; reference: string; at: string },
): Promise<SpacePlan> =>
  said(posted(apex('/api/plan'), { space, ...payment }, session))

/** One person's allowance of free spaces (workers/yak free-spaces.ts), or a
 * role's, every seat of it in the `yak` space without one of their own: a
 * number, or `unlimited`. Only an owner of the `yak` space is answered. */
export type FreeSpaces =
  & (
    | { person: string; used?: number; canCreate?: boolean }
    | { role: string }
  )
  & { spaces: number | 'unlimited' }
/** Whose allowance: a person by address, or a role in the `yak` space. */
export type Holder = { person: string } | { role: string }
export let freeSpacesNow = (
  session: string,
  of: Holder,
): Promise<FreeSpaces> =>
  said(sent(apex(`/api/spaces?${new URLSearchParams(of)}`), session))
/** Set it: a number, `unlimited`, or `default` to take it off. */
export let setFreeSpaces = (
  session: string,
  of: Holder,
  spaces: string,
): Promise<FreeSpaces> =>
  said(posted(apex('/api/spaces'), { ...of, spaces }, session))

/** A sign-up credited by hand to who invited them (workers/yak
 * invite-credit.ts), as an invite link would have: the month it owes comes
 * when they build, or at once if they already have. Only an owner of the
 * `yak` space is answered. */
export type InviteCredit = {
  credited: boolean
  inviter: string | null
  already?: boolean
  rewarded?: boolean
}
export let creditInvite = (
  session: string,
  invitee: string,
  inviter: string,
): Promise<InviteCredit> =>
  said(posted(apex('/api/invite-credit'), { invitee, inviter }, session))

/** The support threads people open with feedback (workers/yak
 * support-door.ts), each with `text`, the thread as Shep reads it. Only
 * an owner of the `yak` space is answered. */
export type SupportThread = {
  eid: string
  title: string
  page?: { trail: string[]; screenshot?: string }
  /** the words that opened it, whole */
  words?: string
  link: string
  text: string
  app?: string | null
  appAddress?: string
  /** whose thread it is, by eid, and who that is: absent signed out */
  person?: string | null
  who?: {
    name: string | null
    email: string | null
    phone?: string | null
    test?: boolean
  }
  completed: { at: string | null; by: string | null } | null
  /** read alone: the mark an answer passes back once the thread is read, null
   * while it needs none */
  seen?: string | null
  /** read alone, for a thread an agent opened: what support told its space in
   * other threads in the last week, oldest first */
  earlier?: {
    eid: string
    thread: string
    title: string
    words: string
    at: string
  }[] | null
  messages?: {
    eid: string
    words: string
    from: 'person' | 'platform'
    fixes: {
      eid: string
      title: string | null
      href?: string | null
      /** whether the commit is on main and live, in words */
      where?: string
    }[]
  }[]
}
export let SUPPORT = '/api/support'

/** The recent threads, newest first, each with its outcome and fixes:
 * narrowed to those not yet completed (`open`), to those whose words contain
 * `words`, or to those a person opened, by email. */
export let supportThreads = (
  session: string,
  of: { open?: boolean; words?: string; person?: string } = {},
): Promise<{ threads: SupportThread[] }> => {
  let q = new URLSearchParams()
  if (of.open) q.set('open', 'true')
  if (of.words) q.set('words', of.words)
  if (of.person) q.set('person', of.person)
  return said(sent(apex(q.size ? `${SUPPORT}?${q}` : SUPPORT), session))
}

/** One thread whole. */
export let supportNow = (
  session: string,
  thread: string,
): Promise<SupportThread> =>
  said(sent(apex(`${SUPPORT}?thread=${encodeURIComponent(thread)}`), session))

/** The private JPEG attached to a thread, fetched only on request. */
export let supportScreenshot = async (
  session: string,
  thread: string,
): Promise<ReadableStream<Uint8Array>> => {
  let query = new URLSearchParams({ thread, screenshot: '1' })
  let r = await sent(apex(`${SUPPORT}?${query}`), session)
  if (r.status == 404) {
    await r.body?.cancel()
    throw new CallError('not_found', `No screenshot for thread ${thread}.`)
  }
  if (!r.ok) return said<never>(Promise.resolve(r))
  if (!r.body || r.headers.get('content-type') != 'image/jpeg') {
    await r.body?.cancel()
    throw new Error('The support service did not return a JPEG.')
  }
  return r.body
}

/** The platform's answer in a thread: its words, the message it answers, the
 * fix it links with what this graph holds of it (a commit's message, or
 * another entity's title, which the platform keeps for the thread's page),
 * and whether the thread is done. Answers the thread after. */
export let supportAnswer = (
  session: string,
  thread: string,
  answer: {
    text?: string
    reply_to?: string
    fix?: string
    fix_message?: string
    fix_title?: string
    complete?: boolean
    seen?: string
  },
): Promise<SupportThread | { review: string }> =>
  said(posted(
    apex(SUPPORT),
    {
      thread,
      ...answer.text ? { text: answer.text } : {},
      ...answer.reply_to ? { reply_to: answer.reply_to } : {},
      ...answer.fix ? { fix: answer.fix } : {},
      ...answer.fix_message ? { fix_message: answer.fix_message } : {},
      ...answer.fix_title ? { fix_title: answer.fix_title } : {},
      ...answer.complete ? { complete: 'true' } : {},
      ...answer.seen ? { seen: answer.seen } : {},
    },
    session,
  ))

/** Refund dollars the space spent this month, and why: they come off its
 * month and its starter's draw, its budget left as it is. */
export let refund = (
  session: string,
  space: string,
  dollars: string,
  why: string,
): Promise<SpaceBudget> =>
  said(posted(apex(BUDGET), { space, refund: dollars, why }, session))

/** yaks.app's own funnel (@yaks/visits/admin-funnel `funnelDoor`), the counts
 * /admin/funnel shows, from `since`, an ISO time. Only an owner of the `yak`
 * space is answered. */
export type { Funnel } from '@yaks/visits/funnel'
import type { Funnel } from '@yaks/visits/funnel'
import { type Directory, firstAppRows } from '@yaks/visits/firsts'
import type { Graves, Window } from '@yaks/admin/graves'

export let FUNNEL = '/api/funnel'

export let funnelNow = (session: string, since: string): Promise<Funnel> =>
  said(sent(apex(`${FUNNEL}?since=${encodeURIComponent(since)}`), session))

/** The directory's rows outside people's first apps are counted from
 * (@yaks/visits/firsts), read from the platform's store, which answers only
 * a seat in the `yak` space, and the Operator sessions that made apps in
 * spaces with an outside owner (`asking`), each read from its space's
 * Operator store with the person it is owned by. */
export let firstsNow = (session: string): Promise<Directory> => {
  let read = (q: string) =>
    storeQuery(session, PLATFORM_STORE, [q]) as Promise<Directory['apps']>
  let about = Promise.all([
    read('.space.slug=yak'),
    read(
      '.person&?email&?arrived&.fields=email.address,arrived.door,arrived.page,arrived.campaign,arrived.app,arrived.assistant,arrived.inviter',
    ),
  ]).then(([meta, people]) => {
    if (!meta[0]) throw new Error('the directory holds no yak space')
    return { meta: meta[0].entity.eid, people }
  })
  return firstAppRows(about, read, async (queries) => {
    let spaces = await read(
      `.space&.entity.eid=${[...queries.keys()]}&.fields=space.slug`,
    )
    return (await Promise.all(
      spaces.map((s) =>
        operatorGraph(session, String((s.space as Comp).slug), {
          q: queries.get(s.entity.eid)!,
        })
      ),
    )).flat()
  })
}

/** The store mover's sweep door (workers/yak/sweep.ts): every store there is,
 * and one of them asked to rehearse its rules, or woken to move what it owes.
 * An owner of the `yak` space is answered. */
export let MOVE = '/api/move'

export let backfillPosters = (
  session: string,
  after?: string,
  limit?: number,
): Promise<PosterPage> => {
  let query = new URLSearchParams()
  if (after) query.set('after', after)
  if (limit != null) query.set('limit', String(limit))
  return said(
    sent(apex(VIDEO_POSTERS + '?' + query), session, { method: 'POST' }),
  )
}

export let storesNow = (session: string): Promise<Swept[]> =>
  said(sent(apex(MOVE), session))

export let moveIn = (
  session: string,
  store: string,
  rehearse: boolean,
  rule?: string,
  past?: string,
): Promise<Asked> =>
  said(sent(
    apex(
      `${MOVE}?${new URLSearchParams({
        store,
        ...rehearse ? { rehearse: '1' } : {},
        ...rule ? { rule } : {},
        ...past ? { past } : {},
      })}`,
    ),
    session,
    { method: 'POST' },
  ))

/** A store's move to a new object (workers/yak/sweep.ts `relocating`): where
 * an object stands, an app's store copied to a new one while it serves, and
 * every request then handed on, the directory naming the new object. */
export let RELOCATE = '/api/relocate'

// The door answers where an object stands only from a Worker in the colo the
// caller names, which is how it places one nobody has reached; a Worker in
// another colo says which it is, and that colo is named again.
let colo = 'IAD'

/** The colo the object `store` names stands in, waking it if it sleeps. */
export let standing = async (session: string, store: string) => {
  for (let tries = 0;; tries++) {
    let r = await sent(
      apex(`${RELOCATE}?${new URLSearchParams({ where: store, colo })}`),
      session,
    )
    let worker = r.headers.get('cf-ray')?.split('-')[1]
    if (r.status != 409 || !worker || tries == 3) {
      return (await said<{ object: string }>(Promise.resolve(r))).object
    }
    await r.body?.cancel()
    colo = worker
  }
}

export let relocateIn = (
  session: string,
  store: string,
  step: { prepare: string } | { to: string },
) =>
  said<Record<string, unknown>>(sent(
    apex(`${RELOCATE}?${new URLSearchParams({ store, ...step })}`),
    session,
    { method: 'POST' },
  ))

/** A space's Operator store queried, or bundles applied to it as this
 * account (workers/yak/sweep.ts `graphing`): its rules, journal and trash
 * hold. An owner of the `yak` space is answered. */
export let OPERATOR_GRAPH = '/api/operator-graph'

export let operatorGraph = (
  session: string,
  space: string,
  asked:
    | { q: string }
    | { words: true }
    | { bundles: Bundle[]; check?: boolean; carried?: boolean },
): Promise<Bundle[]> => {
  if (space.includes('/')) {
    throw new CallError(
      'where',
      `name a space for its Operator, not "${space}"`,
    )
  }
  return said(sent(
    apex(`${OPERATOR_GRAPH}?${new URLSearchParams({ space })}`),
    session,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(asked),
      rereads: !('bundles' in asked),
    },
  ))
}

// The longest a copy waits on its store: a minute's window. A store past its
// hour is left, and the copy asked for again later.
let LONGEST = 60_000

/** Batches of rows copied into a space's Operator store, keeping the stamps
 * they carry. Each waits as long as the store asked after the one before it
 * (`PACE`), and one refused by a stopped store, which kept none of it, is sent
 * again once the wait it named is over. */
export let operatorCopies = (
  session: string,
  space: string,
  signal?: AbortSignal,
  clock?: Clock,
): (bundles: Bundle[], check: boolean) => Promise<Bundle[]> => {
  let wait = 0
  return async (bundles, check) => {
    for (let resent = false;; resent = true) {
      if (wait > LONGEST) {
        let seconds = Math.ceil(wait / 1000)
        wait = 0
        throw new CallError(
          'limit',
          `${space}'s Operator store has taken its share of rows for this ` +
            `hour; run this again in ${seconds} s` +
            // A rehearsal keeps nothing, so the same one would stop here again.
            (check
              ? ', with fewer rows: a check starts over each time'
              : '. Rows already written there are not sent twice'),
        )
      }
      if (wait) await sleep(wait, signal, clock)
      signal?.throwIfAborted()
      let r = await sent(
        apex(`${OPERATOR_GRAPH}?${new URLSearchParams({ space })}`),
        session,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ bundles, check, carried: true }),
        },
      )
      let stopped = r.status == 429
        ? Number(r.headers.get('retry-after')) * 1000 || 0
        : 0
      wait = stopped || Number(r.headers.get(PACE)) || 0
      if (!stopped || resent || stopped > LONGEST) {
        // The store's own refusal says how long; the next call asks afresh.
        if (stopped) wait = 0
        return said(Promise.resolve(r))
      }
      await r.body?.cancel()
    }
  }
}

/** The Worker version the space's Operator store runs, which a busy one keeps
 * for up to 30 minutes after a deploy; none where its code is too old to say. */
export let operatorRunning = async (
  session: string,
  space: string,
): Promise<string | undefined> => {
  let version: string | undefined
  await said(
    sent(
      apex(`${OPERATOR_GRAPH}?${new URLSearchParams({ space })}`),
      session,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: '.person .limit=1 .fields=entity.eid' }),
        rereads: true,
      },
    ).then((r) => {
      version = r.headers.get(WORKER_VERSION) ?? undefined
      return r
    }),
  )
  return version
}

/** A space's Operator store read out a page at a time (workers/yak/sweep.ts
 * `copying`, @yaks/durable-object/copy-door): every space there is, and one space's plan or
 * a page of one of its tables. An owner of the `yak` space is answered. */
export let OPERATOR_COPY = '/api/operator-copy'

export let operatorSpaces = (
  session: string,
): Promise<{ eid: string; slug: string }[]> =>
  said(sent(apex(OPERATOR_COPY), session, { rereads: true }))

export let operatorPage = <T>(
  session: string,
  space: string,
  asked: import('./copy.ts').Asked,
): Promise<T> =>
  said(sent(
    apex(`${OPERATOR_COPY}?${new URLSearchParams({ space })}`),
    session,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(asked),
      rereads: true,
    },
  ))

/** The directory's graves (workers/yak/sweep.ts `buried`): a page of the
 * entities whose deaths fall in [since, until), as its journal tells them. An
 * owner of the `yak` space is answered. */
export let GRAVES = '/api/graves'

export let appIcons = (
  session: string,
  after: string,
  queue: boolean,
  ownerOf?: string,
): Promise<IconPage> => {
  let query = new URLSearchParams({ after })
  if (ownerOf) query.set('owner_of', ownerOf)
  return said(sent(apex(`${ICONS}?${query}`), session, {
    method: queue ? 'POST' : 'GET',
    rereads: !queue,
  }))
}

export let gravesIn = (session: string, window: Window): Promise<Graves> =>
  said(sent(
    apex(`${GRAVES}?${new URLSearchParams(
      Object.entries(window).flatMap(([k, v]) =>
        v == null ? [] : [[k, String(v)]]
      ),
    )}`),
    session,
  ))

/** An app's store read out the same way (workers/yak/sweep.ts
 * `storeCopying`): every app's store, its sample's and its visitors', and one
 * store's plan or a page of one of its tables. */
export let STORE_COPY = '/api/store-copy'

export let appStores = (
  session: string,
): Promise<{ store: string; at: string }[]> =>
  said(sent(apex(STORE_COPY), session, { rereads: true }))

export let storePage = <T>(
  session: string,
  store: string,
  asked: import('./copy.ts').Asked,
): Promise<T> =>
  said(sent(
    apex(`${STORE_COPY}?${new URLSearchParams({ store })}`),
    session,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(asked),
      rereads: true,
    },
  ))

/** A test account's end (workers/yak/sweep.ts): what it would take, or it gone. */
export type Closed = {
  address: string
  erased: boolean
  trashed?: boolean
  restored?: boolean
  purge?: string
  spaces: string[]
  seats: string[]
}

export let ACCOUNT = '/api/account'

/** An account is named by its address, or by its eid when its row has none. */
export let closeAccount = (
  session: string,
  address: string,
  check = false,
  restore = false,
): Promise<Closed> =>
  said(sent(
    apex(
      `${ACCOUNT}?${minted(address) ? 'person' : 'address'}=${
        encodeURIComponent(address)
      }`,
    ),
    session,
    { method: check ? 'GET' : restore ? 'POST' : 'DELETE' },
  ))

/** The tunnel a space has to a machine (@yaks/tunnel/space-tunnel), and, answered
 * once by the change that made it, the token its `cloudflared` runs with. */
export type SpaceTunnel = {
  space: string
  tunnel: { id: string; service: string; adopted: boolean } | null
  token?: string
  trashed?: string
  message?: string
}

export let TUNNEL = '/api/tunnel'

/** The tunnel as it stands; the space's owner or the platform's may ask. */
export let tunnelNow = (
  session: string,
  space: string,
): Promise<SpaceTunnel> =>
  said(sent(apex(`${TUNNEL}?space=${encodeURIComponent(space)}`), session))

/** Connect, rotate, trash, restore, ask to purge, or adopt a tunnel. */
export let setTunnel = (
  session: string,
  fields: Record<string, string>,
): Promise<SpaceTunnel> => said(posted(apex(TUNNEL), fields, session))

// The platform doors answer refusals as `{error: {code, message}}`; a Store
// reached through one may answer its own `{error, message}` shape. Both are
// expected 4xx call failures, while a broken door remains a defect. The path
// is read back off that answer, so a new door's failure names itself.
let said = async <T>(answer: Promise<Response>): Promise<T> => {
  let r = await answer
  if (redirected(r.status)) {
    await r.body?.cancel()
    throw pointed(r)
  }
  let body = await bodyOf(r)
  if (r.status >= 400 && r.status < 500) {
    let refusal = refusedResponse(r, body)
    throw new CallError(refusal.code, refusal.message)
  }
  if (!r.ok) {
    throw new Error(
      body?.error?.message ??
        `${new URL(r.url).pathname} said ${r.status}${traced(r)}`,
    )
  }
  // JSON that does not parse was cut short on its way, whatever its status
  // said: the platform's answer ends early when the request it ran in ends.
  if (
    typeof body == 'string' && /json/.test(r.headers.get('content-type') ?? '')
  ) {
    throw new Error(
      `${new URL(r.url).pathname} said ${r.status}, its JSON cut short at ${
        new TextEncoder().encode(body).length
      } bytes${traced(r)}`,
    )
  }
  return body as T
}

// The id a failed answer names, which finds its line in the platform's log.
export let traced = (r: Response) => {
  let requestId = r.headers.get('x-request-id')
  let ray = r.headers.get('cf-ray')
  return requestId
    ? ` (request ${requestId})`
    : ray
    ? ` (Cloudflare ray ${ray})`
    : ''
}

// The digits out of the letters the graph holds for an address. Newest first,
// and only letters that arrived since the ask — an old code still on file
// would be spent against a fresh mac and fail (signin.ts keeps a mac, never
// the digits).
export { codeFor, codeIn, lettersFor } from '@yaks/connections'

// The connector, as JSON-RPC over one POST. Stateless: /mcp answers a
// tools/call with no initialize handshake, which is what makes a CLI call
// cost one round trip.
let readsFiles = (method: string, params: unknown) => {
  let call = params as { name?: string; arguments?: { op?: string } } | null
  return method == 'tools/call' && call?.name == 'app_files' &&
    ['list', 'read', 'history'].includes(call.arguments?.op ?? '')
}

export let rpc = (session: string) => {
  let n = 0
  let receipts = false
  return async (method: string, params: unknown = {}) => {
    let name = method == 'tools/call'
      ? (params as { name?: string } | null)?.name
      : undefined
    let receipt = receipts && name == 'app_deploy' ? mint() : null
    let r = await sent(apex('/mcp'), session, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...receipt ? { [IDEMPOTENCY]: receipt } : {},
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
      replay: readsFiles(method, params),
      rereads: !!receipt || name == 'result_wait',
    })
    if (r.status != 200) {
      let text = await r.text()
      let refusal = refusalOf(parsed(text))
      // A door's deliberate no is a call refusal, not a broken connector.
      // Keep its code and sentence so the caller can act on the refusal.
      if (r.status >= 400 && r.status < 500 && refusal) {
        throw new CallError(refusal.code, refusal.message)
      }
      let detail = r.headers.get('content-type')?.includes('text/html')
        ? ''
        : `: ${text}`
      let message = `/mcp said ${r.status}${traced(r)}${detail}`
      if (r.status >= 400 && r.status < 500) {
        throw new CallError(refusalCode[r.status] ?? 'arguments', message)
      }
      throw new Error(message)
    }
    let reply = await r.json()
    receipts = r.headers.get(DEPLOY_RECEIPTS) == '1'
    if (reply.error) {
      if (reply.error.code == -32602) {
        throw new CallError('mcp_request', reply.error.message)
      }
      throw new Error(`${reply.error.code}: ${reply.error.message}`)
    }
    return reply.result
  }
}

export type Content = { type: string; text?: string }

/** A `tools/call` result, as much of it as this client reads. */
export type Reply = {
  content?: Content[]
  structuredContent?: unknown
  isError?: boolean
  _meta?: Record<string, unknown>
}

// What a tool SAID, not the envelope it said it in. An erring tool throws
// with its own words as an expected remote-tool refusal, so another tool
// calling it does not report it as a defect.
export let saidBy = (out: Reply) => {
  let text = (out.content ?? [])
    .map((c) => c.text ?? `[${c.type}]`)
    .join('\n')
  if (out.isError) {
    let code = out._meta?.[REFUSAL_CODE]
    throw new CallError(
      typeof code == 'string' ? code : 'mcp_tool',
      text || 'the tool erred and said nothing',
    )
  }
  return text
}

// What a tool answered as DATA (@yaks/tools `valueIn`). Its words are for a
// person and carry more than the answer (the unseen block, the month's
// ceiling), so a program reads this instead. An erring tool throws as
// `saidBy` does; no value is distinct, so a caller that requires one decides
// whether it is a transient answer or a broken contract.
export let valueOf = (out: Reply): Record<string, unknown> | undefined => {
  saidBy(out)
  let result = (out.structuredContent as { result?: unknown } | undefined)
    ?.result
  return Array.isArray(result) ? valueIn(result) : undefined
}

// A connection that drops while its answer streams back (the platform's
// request ended, or the network between) leaves no body to read; the answer
// says which door and status it came from, so the caller can ask again.
let bodyOf = async (r: Response) => {
  let text
  try {
    text = await r.text()
  } catch (e) {
    throw new Error(
      `${
        new URL(r.url).pathname
      } said ${r.status}, but its connection closed before its answer arrived (${
        (e as Error).message
      }); ask again${traced(r)}`,
      { cause: e },
    )
  }
  return parsed(text)
}

let parsed = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

let refusalOf = (body: unknown) => {
  let error = body && typeof body == 'object' && 'error' in body
    ? body.error
    : null
  return error && typeof error == 'object' &&
      'code' in error && typeof error.code == 'string' &&
      'message' in error && typeof error.message == 'string'
    ? { code: error.code, message: error.message }
    : null
}

// A 4xx is the door refusing what this caller asked, whether its body came
// from the JSON store door or from the platform's HTML 404. The latter must
// not turn a missing app into a defect, nor put a whole page in the call's
// error. These are the same few codes every platform tool uses
// (workers/yak/tool.ts `rejected`).
let refusalCode: Record<number, string> = {
  401: 'access',
  403: 'access',
  404: 'missing',
  409: 'conflict',
  413: 'limit',
  429: 'limit',
}

let shortBody = (body: unknown) => {
  let text = typeof body == 'string' ? body : JSON.stringify(body) ?? ''
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(
    0,
    120,
  )
}

let refusedResponse = (r: Response, body: unknown) =>
  refusalOf(body) ?? {
    code: refusalCode[r.status] ?? 'arguments',
    message: body && typeof body == 'object' && 'message' in body &&
        typeof body.message == 'string'
      ? body.message
      : `${r.status} ${shortBody(body) || r.statusText}`.trim(),
  }

// The connector's graph tier over one app named `space/app`, its answer as
// data. It is the door the space's owner and the platform's admin reach any
// app's rows by (workers/yak/agent.ts `named`), and the platform's own store
// too, which is deliberately not served as an app (apps.ts `kernels`). A
// write through it is the store's ordinary apply, signed as this account.
let graphed = async (
  session: string,
  tool: 'graph_query' | 'graph_apply',
  args: Record<string, unknown>,
): Promise<Bundle[]> => {
  let answer = await rpc(session)('tools/call', {
    name: tool,
    arguments: args,
  })
  let words = saidBy(answer)
  let result = (answer.structuredContent as { result?: unknown } | undefined)
    ?.result
  if (!Array.isArray(result)) {
    throw new Error(
      `${tool} answered no bundles: ${
        shortBody(answer.structuredContent ?? words) || 'nothing'
      }`,
    )
  }
  return result
}

// The filter grammar over an app's store — the same line the page's own
// client.js sends. `&` joins clauses even when both are in one CLI word. A
// named app is asked through the graph tier; a bare space is its front page's
// store door. The platform's space names its directory, which is served only
// through the graph tier, which cuts an answer to the Store read budget: the
// rest is read a page at a time, so a caller holds every row it asked for.
export let storeQuery = (
  session: string,
  at: string,
  filters: string[],
) => {
  // The Git object store is no app's, so the platform's own door reads it.
  if (at == GIT_STORE) {
    return said(sent(
      apex(`${OPERATOR_GRAPH}?${new URLSearchParams({ store: at })}`),
      session,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: filters.join('&') }),
        rereads: true,
      },
    ))
  }
  let [space, app] = where(at)
  if (app || space == PLATFORM_STORE.split('/')[0]) {
    return everyPage(
      (q) =>
        graphed(session, 'graph_query', { app: app ? at : PLATFORM_STORE, q }),
      filters.join('&'),
    )
  }
  return storeRead(
    session,
    at,
    `/query?${filters.join('&')}`,
    'the query',
  )
}

// A GET of one of an app's store doors (`storeUrl`), its body as data: a
// refusal is the caller's, anything else that fails is ours.
let storeRead = async (
  session: string,
  at: string,
  path: string,
  what: string,
) => {
  let r = await sent(storeUrl(at, path), session)
  if (redirected(r.status)) {
    await r.body?.cancel()
    throw pointed(r)
  }
  let body = await bodyOf(r)
  if (r.status >= 400 && r.status < 500) {
    let refusal = refusedResponse(r, body)
    throw new CallError(refusal.code, refusal.message)
  }
  if (!r.ok) throw new Error(`${at} refused ${what}: ${JSON.stringify(body)}`)
  return body
}

type Defs = Record<string, { properties?: object }>
type Docs = { docs?: { $defs?: Defs }[] }

let propertiesOf = (defs: Defs) =>
  Object.fromEntries(
    Object.entries(defs).map(([name, def]) => [
      name,
      Object.keys(def.properties ?? {}),
    ]),
  )

let directorySchema = async (session: string) => {
  let call = rpc(session)
  let reply: Reply = await call('tools/call', {
    name: 'graph_schema',
    arguments: { app: PLATFORM_STORE },
  })
  saidBy(reply)
  let schema = reply.structuredContent as { id?: string; $defs?: Defs }
  if (schema.$defs) return propertiesOf(schema.$defs)
  let part: Reply = await call('tools/call', {
    name: 'result_query',
    arguments: {
      id: schema.id,
      query:
        '.structuredContent["$defs"] | with_entries(.value |= ((.properties // {}) | keys))',
    },
  })
  saidBy(part)
  return (part.structuredContent as { values: Record<string, string[]>[] })
    .values[0]
}

/** Every word the app or the platform directory speaks, with its properties. */
/** An app's face matches as its tagger reads them (@yaks/face/matches): the
 * faces most like `face`, its untagged ones with `untagged`, or without a
 * face a page of the unnamed faces' clusters, from `after`. */
export let storeFaces = (
  session: string,
  at: string,
  o: { face?: string; untagged?: boolean; after?: string; limit?: number } = {},
) => {
  if (where(at).length != 2) {
    throw new CallError('where', `name an app as space/app, not "${at}"`)
  }
  let query = new URLSearchParams({
    ...o.face ? { face: o.face } : {},
    ...o.untagged ? { untagged: '1' } : {},
    ...o.after ? { after: o.after } : {},
    ...o.limit ? { limit: String(o.limit) } : {},
  }).toString()
  return storeRead(
    session,
    at,
    '/face/matches' + (query ? '?' + query : ''),
    'its face matches',
  )
}

export let storeSchema = async (
  session: string,
  at: string,
): Promise<Record<string, string[]>> => {
  if (at == PLATFORM_STORE) return directorySchema(session)
  if (where(at).length != 2) {
    throw new CallError('where', `name an app as space/app, not "${at}"`)
  }
  let { docs = [] } = await storeRead(
    session,
    at,
    '/vocab',
    'its vocabulary',
  ) as Docs
  return Object.assign({}, ...docs.map((d) => propertiesOf(d.$defs ?? {})))
}

/** The words the app `space/app` borrows from its siblings (workers/yak/sweep.ts
 * `using`): each to the slug of the app that homes it, with the app's access
 * and each home's, whether it has a worker, and how many people hold a grant
 * on it without a seat in its space. Read from the directory and the store's
 * `uses`: no row, and no home's word list. An owner of the `yak` space is
 * answered. */
/** What the kernel Worker says of its own secrets (@yaks/admin/secret-check),
 * never a value. */
export let secretCheck = (
  session: string,
  asked: { names?: string; peer?: string },
): Promise<import('./secret-check.ts').Report> =>
  said(sent(
    apex(`/api/secret-check?${new URLSearchParams(asked)}`),
    session,
  ))

export let USES = '/api/uses'

export type Uses = {
  app: string
  access: string
  worker: boolean | null
  grantees: number
  uses: Record<string, string>
  homes: Record<string, string | null>
}

export let usesIn = (session: string, at: string): Promise<Uses> => {
  if (where(at).length != 2) {
    throw new CallError('where', `name an app as space/app, not "${at}"`)
  }
  return said(
    sent(apex(`${USES}?${new URLSearchParams({ app: at })}`), session),
  )
}

/** Bundles applied to the app `space/app` names, as this account: created,
 * patched or deleted through the store's own rules and journal. `check`
 * rehearses it and keeps nothing. Answers the batch as applied. */
export let storeApply = (
  session: string,
  at: string,
  bundles: Bundle[],
  check = false,
) => {
  if (where(at).length != 2) {
    throw new CallError(
      'where',
      `name an app as space/app, not "${at}"; the space's Operator store ` +
        `is the space alone with --operator: yak admin apply ${at} … --operator`,
    )
  }
  return graphed(session, 'graph_apply', {
    app: at,
    bundles,
    ...(check ? { check } : {}),
  })
}

/** Put local bytes through the app's public or customer-private upload door. */
export let storeUpload = (
  session: string,
  at: string,
  bytes: Uint8Array,
  mime: string,
  name: string,
  customer?: { buyer?: string; via?: string },
): Promise<{ eid: string; url: string; mime: string; bytes: number }> => {
  if (customer && !customer.buyer && !customer.via) {
    throw new CallError(
      'arguments',
      'A private upload needs its buyer or browser instrument',
    )
  }
  let query = customer
    ? '?' +
      new URLSearchParams(
        Object.entries(customer).filter(([, v]) => v != null) as [
          string,
          string,
        ][],
      ).toString()
    : ''
  return said(
    sent(storeUrl(at, customer ? '/pay/artifacts' : '/blob') + query, session, {
      method: 'POST',
      headers: {
        'content-type': mime,
        'x-yak-name': encodeURIComponent(name),
      },
      body: new Uint8Array(bytes),
    }),
  )
}

/** The bytes an app keeps at ./api/blob/<eid>, read with the caller's
 * authority, or undefined when the app keeps none by that eid. */
export let storeBlob = async (
  session: string,
  at: string,
  eid: string,
): Promise<Uint8Array | undefined> => {
  let r = await sent(storeUrl(at, `/blob/${encodeURIComponent(eid)}`), session)
  if (r.status == 404) {
    await r.body?.cancel()
    return undefined
  }
  if (!r.ok) {
    let refusal = refusedResponse(r, await bodyOf(r))
    throw new CallError(refusal.code, refusal.message)
  }
  return new Uint8Array(await r.arrayBuffer())
}

/** The bytes of an app's customer-private artifact, read with the seller's
 * authority, or undefined when the app holds none at that address. */
export let storeArtifact = async (
  session: string,
  at: string,
  sha: string,
): Promise<Uint8Array | undefined> => {
  let r = await sent(storeUrl(at, `/pay/artifacts/${sha}`), session)
  if (r.status == 404) {
    await r.body?.cancel()
    return undefined
  }
  if (!r.ok) {
    let refusal = refusedResponse(r, await bodyOf(r))
    throw new CallError(refusal.code, refusal.message)
  }
  return new Uint8Array(await r.arrayBuffer())
}

// Keep an OAuth client in the platform store, sealed (@yaks/connections
// `registration`): its id and secret go to the platform's vault, and the store
// holds the handle. The graph tier is the door, as for a query of it; it keeps
// no call's text, and its write log skips a bundle that carries a secret.
export let keepClient = (
  session: string,
  name: string,
  client: Registered,
) => storeApply(session, PLATFORM_STORE, [registration(name, client)])

// Keep a broker's key in the platform store the same way (@yaks/connections
// `brokerKey`).
export let keepBroker = (session: string, name: string, key: string) =>
  storeApply(session, PLATFORM_STORE, [brokerKey(name, key)])

/** A press of a space's Connections page as this account
 * (@yaks/connections/connections-page `connectionAct`): the page graph's door
 * (@yaks/operator/page-graph-door) does what the page's own post does, so a key
 * saved this way binds the apps using it as one pasted there. The platform
 * admin presses any space's page as its owner (T-6877). Answers what the page
 * would say; a refusal throws. */
export let connectionPress = async (
  session: string,
  space: string,
  form: Record<string, string>,
): Promise<string> => {
  let eid = mint()
  let r = await sent(
    `https://${zone()}${REACH}/apply`,
    session,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([
        { entity: { eid }, connectionAct: { space, page: '/', form } },
      ]),
    },
    false,
    true,
  )
  let body = await bodyOf(r)
  if (!r.ok) {
    let refusal = refusedResponse(r, body)
    throw new CallError(refusal.code, refusal.message)
  }
  let acted = (body as Bundle[]).find((b) => b.entity?.eid == eid)
    ?.connectionActed as { say?: string; no?: boolean } | undefined
  if (!acted || acted.no) {
    throw new CallError('refused', acted?.say ?? 'the page answered nothing')
  }
  return acted.say ?? 'done'
}

// An app's `/who` (workers/yak/apps.ts) is deliberately absent from this file.
// It answers for ONE app's store, so asking it a question about the person —
// their role — cost a round trip per space and woke a Durable Object to say
// what the directory already knew. `app_list` answers the role beside each
// space (T-35384); ask an app only what only an app knows.

// ── Closing a space (workers/yak/erase.ts, T-33166) ────────────────────────
//
// The delete door is the signed-in WEB surface — it reads the session cookie
// and never a bearer, so an agent's connector token cannot reach it — and
// what it takes is a page and a form. This client holds a cookie because a
// person signed this box in, so it walks that same page: read what would go,
// then type the name back.

// The h1 and the paragraph under it, off one of the kernel's own pages
// (@yaks/site/document `shell`): what the page SAYS, without a parser.
export let saidOn = (html: string) => {
  let m = /<h1>([^<]*)<\/h1><p>([^<]*)<\/p>/.exec(html)
  return m ? { title: m[1], lead: m[2] } : { title: '', lead: '' }
}

// And the list of what a delete would destroy, which the page draws as one
// item per line.
export let listedOn = (html: string) =>
  [...html.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1])

// The page escapes everything it interpolates (pages.ts `esc`), so reading it
// back means undoing exactly that — `&` last, the mirror of escaping it first.
export let plain = (s: string) =>
  s.replaceAll('&#39;', "'").replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')

// Where a redirect pointed, read as a refusal: a caller here never follows
// one, and the platform's own sign-in page is the one place it expects.
export let pointed = (r: Response) => {
  let to = r.headers.get('location') ?? '(nowhere)'
  if (/^(?:https:\/\/[^/]+)?\/login(?:[?/]|$)/.test(to)) {
    return new CallError(
      'access',
      `this account is not signed in (it pointed to ${to})`,
    )
  }
  let from = r.url ? new URL(r.url).pathname : 'the platform'
  return new CallError('redirect', `${from} pointed to ${to}`)
}

let redirected = (status: number) => status >= 300 && status < 400

// What a page answered, or the reason it would not: a refusal is a sentence
// on the page itself, and a redirect and 404 are the answers that carry none.
let read = (r: Response, html: string) => {
  let { status } = r
  if (redirected(status)) throw pointed(r)
  if (status == 404) {
    throw new CallError('missing', 'no such space, or not this account\u2019s')
  }
  let { lead } = saidOn(html)
  if (status != 200) {
    let message = plain(lead) || `the door said ${status}`
    if (status >= 400 && status < 500) {
      throw new CallError(refusalCode[status] ?? 'arguments', message)
    }
    throw new Error(message)
  }
  return plain(lead)
}

// What deleting this space would destroy, as the page names it. A GET only
// ever draws (@yaks/directory/closing `closing`), so asking changes nothing.
export let doomedIn = async (session: string, slug: string) => {
  let r = await sent(
    apex(`/space/${slug}/delete`),
    session,
    {
      redirect: 'manual',
    },
    false,
    true,
  )
  let html = await r.text()
  read(r, html)
  return listedOn(html).map(plain)
}

// The act, with the slug typed back into the form — which is what this
// client\u2019s argument is. Answers the sentence the page says afterwards.
export let close = async (session: string, slug: string) => {
  let r = await posted(
    apex(`/space/${slug}/delete`),
    { confirm: slug },
    session,
    true,
  )
  return read(r, await r.text())
}
