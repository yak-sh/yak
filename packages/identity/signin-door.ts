// The identity part (D-32318 §Auth): one sign-in for the whole platform, at
// the apex, and the OAuth 2.1 door agents come through. Two ways in, one
// answer — a person's eid — which every other part reads through `withAuth`
// (asking.ts).
//
// A person proves who they are by receiving mail: `POST /login` mints a
// six-digit code (signin.ts) — up to three an hour for any one address, and
// over that it mints nothing and mails nothing while answering the same card,
// so the ceiling says nothing about the address (T-33020) — and hands it to
// the mail seam (mail-host.ts); or a text, when the address is a US mobile number
// and the platform texts strangers (T-136826);
// `POST /login/code` spends it, finds or mints the person, and sets the
// platform session cookie (lib/token.ts). No password exists to lose. Those
// two steps are the whole of signing up (T-34236): give the address, prove it,
// and land on your own space. The card asks nothing else — what a person is
// called (T-32654) and the address their apps live at (T-32967) are set on the
// space page's owner block, where they can see what they are naming
// (T-34137).
// A person sent here from a page they could not use arrives as
// `/login?return=<url>`:
// both cards carry that address forward, and the spent code lands them back on
// it when it is one of ours (T-32593). Somebody already signed in is never
// shown the email box — `GET /login` reads the session first. A customer's
// own domain asks for a click before receiving a session for its space;
// other returns land on our zone or the dashboard (T-34209).
//
// Or they follow a LINK (@yaks/identity/link, T-34351). Every code letter
// carries one that spends that same code, so a person reading it on a phone
// types nothing; and `POST /login/link` mints a standing one, which signs its
// holder in until the expiry its minter set. That is the credential an app
// directory's reviewer is given — OpenAI rejects anything behind a mailbox —
// and it is worth a session and no more: it is minted by the account it signs
// in, from a browser cookie that is the longer-lived of the two, and `GET
// /login/link` lands whoever follows it exactly where a spent code lands them.
//
// An agent proves who it is with a bearer token from
// `@cloudflare/workers-oauth-provider`, which owns `/oauth/token`,
// `/oauth/register`, and the two well-known metadata documents. Both ways a
// connector can name itself are open: Client ID Metadata Documents, which
// MCP's 2026-07-28 revision prefers — the client_id is an https URL serving
// its own metadata, which the provider fetches and validates — and dynamic
// registration, kept for clients that only speak RFC 7591. CIMD needs the
// `global_fetch_strictly_public` compatibility flag beside the option
// (wrangler.toml), and the provider advertises
// `client_id_metadata_document_supported` only when it has both. A browser
// signed out signs in first, on a card that names the client; signed in, it
// gets the consent card and its one Allow button, the only press that grants.
// The grant carries `{person}` as its props,
// so a token resolves to the same eid a cookie does.
//
// A third way in is minted from the second: a GRANT (@yaks/identity/grants,
// T-34385), the short-lived bearer the connector hands a person for their own
// terminal. This door verifies it — it is a sealed value of ours, not the
// provider's, so `asking` opens it (asking.ts) — and it resolves to the same
// eid the other two do, with a life of hours and a row that can be deleted to
// end it.
//
// Whether we claim CIMD at all is the `CIMD` env var (oauth-provider.ts), on
// unless it says `off`. It works for both: Claude's hosted document signs a
// person in through it (T-32465), and ChatGPT's — chatgpt.com/oauth/client.json,
// a 404 when T-33027 looked and published since — renders our consent page
// under its own name (checked 2026-09-05). The lever is kept anyway, and it is
// the advertisement rather than the code path: dropped, the well-known stops
// claiming support and a URL client_id is looked for in the store like any
// other, which leaves a client dynamic registration to fall back to.
//
// An agent, once connected, stays connected (T-34416). The owner: "the oauth
// should never expire". So the refresh token has no expiry and the access
// token lives a year (`opts`), and a public client's refresh is taken even
// when it carries a `client_secret` it was never issued (`plain`), which is
// what ChatGPT sends and what used to read to a person as an expired
// connection. What closes a connector is the person closing it.
//
// The first person ever to sign in owns the meta space: while `yak` has no
// members at all, this writes `member(yak, person, owner)` (directory.ts
// `memberless`). After that the ordinary membership rule holds. It is the
// only way that row is ever written: nothing serves the meta store at an
// address (apps.ts), so no request can write the directory from outside.

import { newcomerIs, type Row } from '@yaks/platform/directory-row'
import { mode, reads } from '@yaks/member'
import { line } from '@yaks/query'
import { claimed } from './attribution.ts'
import { apex, type Host, url as hostUrl } from '@yaks/platform/host'
import { cookieValue } from '@yaks/platform/cookie'
import { consented, consenting } from './identity-consent.ts'
import {
  consented as handoffConsented,
  consenting as handoffConsenting,
  destination,
  handoffTo,
  opener,
  safeNext,
  spender,
} from './handoff.ts'
import { strangerName } from './space-name.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import {
  apexCodePage,
  type Asked,
  awayPage,
  BEGAN,
  began,
  type Errand,
  errandIn,
  EXPIRED,
  type Failed,
  finished,
  LAPSED,
  MISTYPED,
  OUR_FAULT,
  sendAway,
  shownName,
  signInPage,
} from './signin-page.ts'
import { staged } from '@yaks/web/stage'
import { versionOf } from '@yaks/workerd/worker-version'
import {
  links,
  type Once,
  onceLink,
  opens,
  type Pass,
  passOf,
  revoke,
  stand,
  type Standing,
  typedPassword,
  whose,
} from './link.ts'
import { joinCode } from '@yaks/member/referral'
import { bounce } from '@yaks/mail/platform-letter'
import { type Clock, clock, timed } from '@yaks/workerd/timing'
import { apart } from '@yaks/workerd/hops'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { CallError } from '@yaks/tools/errors'
import {
  askable,
  chatPath,
  dashboardPath,
  foreign,
  homePanel,
  hostOf,
  MANAGE,
  managePath,
  MOUNT,
  OAUTH,
  onZone,
  OPERATOR_ICON,
  PASSKEY,
  PASSKEY_ADD,
  PASSKEY_ADD_OPTIONS,
  PASSKEY_OPTIONS,
  PASSKEY_REMOVE,
  returnOn,
  route,
  shownRoot,
  SIGNIN_PAGE,
  YAK_SH,
} from '@yaks/platform/routes'
import * as passkeys from './passkeys.ts'
import { telling } from '@yaks/platform/cookie'
import {
  type RemovalHost,
  removeAddress,
  restorable,
  restoreAddress,
} from './address-removal.ts'
import { LINK } from '@yaks/platform/names'
import {
  type Arrival,
  arrive,
  type Arrived,
  type Ask,
  canon,
  CODE_NOTE,
  codeLetter,
  codeText,
  drawn,
  guess,
  lodge,
  mac,
  mayText,
  type Person,
  personLine,
  personOf,
  shopLetter,
  spend,
  stamped,
  texted,
  type Via,
} from './signin.ts'
import { visitor } from '@yaks/workerd/rate'
import { type Clock as Time, system } from '@yaks/fp'
import { place, source, within } from '@yaks/workerd/rate'
import { browserOf } from './browser-cookie.ts'
import type { SessionSeed } from './browser-session-rows.ts'
import { DASHBOARD, PENCIL } from '@yaks/dashboard/site-nav'
import {
  background,
  caught,
  defect,
  failing,
  refusing,
} from '@yaks/workerd/defects'
import { step } from '@yaks/visits/funnel-step'
import { takerOf } from '@yaks/visits/own-network'
import type { Door } from '@yaks/platform/directory-row'
import {
  arrival,
  arrivedOf,
  campaign,
  clientOf,
  referred,
} from '@yaks/visits/platform-arrival'
import { welcomed } from '@yaks/visits/arrivals'
import { Blocked, consentEid, type Receipt, shown } from '@yaks/phone'
import { sendPlatformText } from './sent-text.ts'
import { sendable, Undeliverable } from '@yaks/mail'
import { codeIn, codeOf, credit, linkOf } from '@yaks/member/referral'
import { qr } from '@yaks/dashboard/qr'
import { unauthorized } from './asking.ts'
import { instrumentEid } from '@yaks/platform/instrument'
import * as oidc from './oidc.ts'
import { REFUSED } from '@yaks/api/headers'
import { identityRoute } from './identity-routes.ts'
import { idOf } from '@yaks/platform/listing'
import { testIs } from '@yaks/platform/bots'
import type { Bundle } from '@yaks/graph'
import type { Limiter } from '@yaks/workerd/rate'
import type { Letter } from '@yaks/mail/directory-letter'
import type { Invitations } from '@yaks/member/invite'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Ledger } from '@yaks/platform/directory-types'
import type { Preview } from '@yaks/platform/link-preview'
import type { Line } from '@yaks/query'
import type { reward as rewarding } from '@yaks/billing/referral-reward'
import type { Steps } from '@yaks/visits/funnel-step'
import type { Keeping } from './browser-cookie.ts'
import type { IdentityPages } from './identity-ui.ts'
import type { Sessions } from './session.ts'
import type { Copy } from './signin-copy.ts'
import {
  consent,
  numberOf,
  type OAuthDoor,
  oauthDoor,
  type OAuthEnv,
  type OAuthHost,
  type Shop,
} from './oauth-door.ts'

// What the sign-in card says when no letter can leave: the deploy's operator
// reads which secret is missing, and a visitor reads that nothing is wrong
// with their address.
export let NO_MAIL: string =
  'Sign-in mail is not switched on here yet: this deploy ' +
  'has no MAIL_TOKEN (README, Configuration).'
// Too many codes asked for from one place (@yaks/workerd/rate): about the source, never
// the address, so saying it tells nobody anything about an inbox.
export let TOO_MANY: string =
  'Too many codes have been asked for from here just ' +
  'now. Try again in a minute.'
export let NOT_EMAIL: string = 'Enter a valid email address.'
// What the card says when the mail provider refused the address itself
// (@yaks/mail `Undeliverable`): the person's to fix, so nobody was told.
export let NO_MAILBOX: string =
  'that address takes no mail. Check it and try again'
export let NOT_ADDRESS: string = 'Enter a valid email address or US mobile ' +
  'number. Check it and try again.'

/** What signing in reads of the environment it runs in. */
export type SignInEnv =
  & OAuthEnv
  & Keeping
  & Steps
  & Parameters<typeof oidc.begin>[0]
  & Parameters<typeof passkeys.signInOptions>[0]
  & {
    SESSION_SECRET?: string
    SIGNIN_RATE?: Limiter
    CLOCK?: Time
  }

type Pressed = { confirm: string; token: string }

/** What a host lends signing in. */
export type SignInHost<E> =
  & Omit<OAuthHost<E>, 'pages'>
  & Pick<
    Sessions<E>,
    'browsing' | 'minted' | 'sessionAt' | 'sessionStart' | 'signedOut'
  >
  & Pick<Invitations<E & Host>, 'door' | 'joining' | 'taken'>
  & {
    /** the pages and cards, drawn in the host's shell */
    cards:
      & Pick<
        IdentityPages,
        | 'acted'
        | 'askAllow'
        | 'askCode'
        | 'askEmail'
        | 'askHandoff'
        | 'askLink'
        | 'askRestore'
      >
      & { lost: (env: E) => Response }
    /** seeds a directory that holds nothing yet */
    seeding: (env: E) => Promise<unknown>
    /** what a link to a sign-in says of the address it hands back to */
    previewOf: (
      env: E,
      back: string | null | undefined,
    ) => Promise<(Preview & { copy?: Copy }) | undefined>
    /** the version an app's install artwork is at */
    installVersion: (app: App) => string
    /** a letter's rows, for the directory to send */
    letterRows: (letter: Letter, env: E) => Bundle[]
    /** whether a letter can leave here */
    mailable: (env: E) => Promise<boolean>
    /** whether a code can go by text */
    textable: (env: E) => Promise<boolean>
    phoneOf: (env: E) => Promise<{
      send: (text: { to: string; text: string }) => Promise<Receipt>
    }>
    plans: (env: E) => Promise<Parameters<typeof rewarding>[1]>
    /** keeps roughly where a browser signed in from */
    connected: (env: E, person: string, req: Request) => Promise<void>
    /** wakes a space's Operator ahead of its page */
    woken: (env: E, space: string) => void
    /** says a person's first words to their space's Operator */
    storeSend: (env: E, space: Space, who: Who, sending: {
      id: string
      say: string
      request: { channel: 'chat'; page: string; rebuild?: boolean }
    }) => Promise<unknown>
    /** the search box */
    search: (
      req: Request,
      env: E,
      dir: Directory,
      form?: FormData,
    ) => Promise<Response>
    /** the site's edit button, for a person who may write its pages */
    pencil: (req: Request, env: E) => Promise<Record<string, string> | null>
    /** `/space/<slug>/delete` (@yaks/directory/closing) */
    closing: (
      req: Request,
      env: E,
      slug: string,
      form: Pressed,
    ) => Promise<Response>
    /** `/space/<slug>/confirm/<kind>/<target>` (@yaks/directory/closing) */
    confirming: (
      req: Request,
      env: E,
      slug: string,
      kind: string,
      target: string,
      form: Pressed,
    ) => Promise<Response>
    /** a stranger's one free build (@yaks/directory/newcomer) */
    newcomers: {
      FULL: string
      siteOf: (words: string) => string
      worded: (words: string, org?: string) => string
      keep: (
        env: E,
        dir: Directory,
        was: string | null,
        person: string,
      ) => Promise<unknown>
      oneBuild: (env: E, space: Space) => Promise<unknown>
      openBuild: (env: E, source: string, person: string, opening: {
        arrived: NonNullable<Row['arrived']>
        newcomer: NonNullable<Row['newcomer']>
        session: SessionSeed
        site?: string
      }) => Promise<Space | 'counted' | null>
      previewed: (env: E, space: Space, site: string) => Promise<unknown>
    }
  }

/** Signing in, over one host. */
export type SignIn<E> =
  & Pick<
    OAuthDoor<E>,
    | 'agents'
    | 'disconnectAgent'
    | 'fetch'
    | 'oauthGrants'
    | 'services'
    | 'unheld'
  >
  & {
    /** who is signed in on this browser, never an agent's bearer */
    browser: (env: E, req: Request) => Promise<string | null>
    /** the secret sessions are signed under, or a throw */
    secret: (env: E) => string
    /** the custom-domain end of a sign-in */
    handoff: (req: Request, env: E) => Promise<Response>
    /** a known person's own space */
    settle: (env: E, person: string, owning?: Promise<Space>) => Promise<Space>
    /** signs up whoever wrote a letter */
    joined: (
      env: E,
      email: string,
      name?: string,
      said?: string,
      sourceOfReply?: () => Promise<string | undefined>,
    ) => Promise<{ person: string; space: Space; signup: boolean }>
    /** signs up whoever sent a text */
    textedIn: (
      env: E,
      number: string,
      consent: string,
      at: string,
      person?: string,
    ) => Promise<{ person: string; space: Space }>
    /** spends a code, or answers the card again */
    codeCheck: (
      store: Meta,
      address: string,
      digest: string,
      q?: string,
      back?: string,
      env?: Host,
      newcomer?: string,
      session?: SessionSeed,
      browser?: string,
      from?: string,
      arrived?: Arrival['arrived'],
      app?: boolean,
    ) => Promise<Arrived | Response>
    /** an app's own sign-in page */
    appSignInPage: (
      req: Request,
      env: E,
      at: { space: Space; app?: App; mount: string },
    ) => Promise<Response>
  }

/** Signing in over what a host lends. */
export let signInOf = <E extends SignInEnv>(host: SignInHost<E>): SignIn<E> => {
  let {
    directory: dirOf,
    meta,
    browsing,
    minted,
    sessionAt,
    sessionStart,
    signedOut,
    door,
    joining,
    taken,
    seeding,
    previewOf,
    installVersion,
    letterRows,
    mailable,
    textable,
    phoneOf,
    plans,
    connected,
    woken,
    storeSend,
    search,
    closing,
    confirming,
  } = host
  let {
    acted,
    askAllow,
    askCode,
    askEmail,
    askHandoff,
    askLink,
    askRestore,
    lost,
  } = host.cards
  let { FULL, siteOf, worded, keep, oneBuild, openBuild, previewed } =
    host.newcomers
  let oauth = oauthDoor<E>({ ...host, pages: (req, env) => ours(req, env) })
  let { api, asked, clientName, grants, shopAsked, unheld } = oauth
  // The directory as @yaks/visits reads and writes it, as the platform.
  let ledgerOf = (env: E): Ledger => ({
    query: (q, opts) => meta(env).query(q as Line, opts),
    apply: (bundles) => meta(env).apply(bundles, KERNEL),
  })

  // The app at a return address: on a space's address under the apex, or on a
  // customer's own domain (handoff.ts `destination`). The app at the path, under
  // an address it has left too, else the home app. One strangers may not open is
  // named as its space, so a guessed address never says a private app's title.
  // A space's address with no app at it is the space's own list of apps, and
  // yaks.app's sign-in; a domain on that space is still the space's. Always the
  // directory's name, never the request's.
  let shopAt = async (env: E, back: string): Promise<Shop | undefined> => {
    let url = URL.parse(back)
    if (url?.protocol != 'https:') return undefined
    let dir = dirOf(env)
    let served = (await destination(dir, back, env))?.served
    if (served?.app) {
      let { eid, title, slug } = served.app
      return { name: title || slug, app: eid }
    }
    let under = served ? null : route(url.hostname, url.pathname, env).space
    let space = served?.space ??
      (under ? await dir.space(under) ?? await dir.formerly(under) : null)
    if (!space) return undefined
    let slug = url.pathname.split('/')[1]
    let { app, home } = await dir.routing(space, slug)
    let on = [app ?? (slug ? await dir.former(space, slug) : null), home]
      .find((a) => a && !a.trashed)
    if (on && reads(mode(on.access), null)) {
      return { name: on.title || on.slug, app: on.eid }
    }
    return on || served
      ? { name: await strangerName(dir, space) ?? url.host }
      : undefined
  }

  // The app a sign-in is for, where it is for one rather than for yaks.app: the
  // shop its authorization names, or the app it returns to (`shopAt`).
  let shopFor = async (
    env: E,
    q: string | null | undefined,
    back: string | null | undefined,
  ): Promise<Shop | undefined> => {
    if (q) {
      return await shopAsked(env, new URLSearchParams(q).getAll('resource'))
    }
    if (back) return await shopAt(env, back)
  }

  let appNamed = async (
    env: E,
    q: string | null | undefined,
    back: string | null | undefined,
  ) => (await shopFor(env, q, back))?.name

  // A script's request, which reads its answer, not a form's navigation.
  let jsonAsked = (req: Request) =>
    req.headers.get('accept') == 'application/json'
  // What a form drawn outside the card (./signin-part.ts) is told, with the
  // cookies the card's answer would have set.
  let jsonSaid = (said: object, status = 200, from?: Response) => {
    let headers = new Headers({ 'cache-control': 'private, no-store' })
    for (let cookie of from?.headers.getSetCookie() ?? []) {
      headers.append('set-cookie', cookie)
    }
    return Response.json(said, { status, headers })
  }
  let jsonWhy = (message: string, status: number) =>
    jsonSaid({ error: { message } }, status)

  let redirect = (to: string, set?: string, status = 302) =>
    new Response(null, {
      status,
      headers: { location: to, ...(set ? { 'set-cookie': set } : {}) },
    })

  // The address on a person's row, which says whom a funnel step is for
  // (@yaks/visits/funnel-step `step`): null for a row with none, such as a
  // newcomer's.
  let addressIn = (row?: Record<string, unknown>) =>
    (row?.email as { address?: string } | undefined)?.address ?? null

  // The row of a person somebody can sign in as: one wearing an address or a
  // number, else null. A newcomer wears neither, and whoever started their
  // build may still hold their browser (./signin-door.ts `begun`), so a door that
  // mints a credential reaching past this browser (a standing link, OAuth
  // consent) mints none for them: the account is the person their address
  // makes them (@yaks/directory/newcomer `keep`, T-770).
  type Addressed = { email?: { address: string }; phone?: { number: string } }

  let addressed = async (env: E, person: string | null) => {
    if (!person) return null
    let [row] = await meta(env).query(
      line`.entity.eid=${person}&.person ?email ?phone`,
    ) as Addressed[]
    return row?.email || row?.phone ? row : null
  }

  // Who is asking, out of the platform session cookie and nothing else. It is
  // deliberately not `withAuth` above, which also answers an agent's bearer:
  // the doors that read it belong to the signed-in web surface, and an agent
  // that cannot reach them cannot be talked into them (billing.ts `buyer` takes
  // the same line for a purchase, C-33033). Every door that mints a credential
  // from its caller (`/login`, OAuth consent) reads this, so a bearer narrowed
  // to one space, or revoked tomorrow, never becomes a whole account's session.
  let browser = async (env: E, req: Request) => {
    return (await sessionAt(req, env))?.person ?? null
  }

  // The secret signs sessions and keys the code digests. Unset, sign-in cannot
  // work at all, and saying so out loud beats a token nobody can verify: the
  // throw becomes an exception entity behind the soft page (index.ts).
  let secret = (env: E) => {
    if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
    return env.SESSION_SECRET
  }

  let spaceAtHost = async (env: E, host: string) => {
    let dir = dirOf(env)
    let slug = route(host, '/', env).space
    return slug ? await dir.space(slug) : (await dir.serves(host))?.space
  }

  // The destination end of the handoff, routed before the app: the person
  // authenticated on the platform and arrived with a one-time token bound to this
  // host. `opener` (handoff.ts) verifies and spends it; on success we mint this
  // hostname's own host-only cookie and send them on with the token
  // stripped from the address and no referrer to carry it off the page. A token
  // that fails any check becomes a fresh sign-in on the platform, aimed back at
  // where they were, with consent asked again before a handoff is issued. So
  // does one for a sign-in this host's own page began (`began`) in a browser
  // that isn't the one that began it: no press was asked for it on yaks.app.
  let handoff = async (req: Request, env: E): Promise<Response> => {
    let url = new URL(req.url)
    let to = safeNext(url.searchParams.get('next') ?? '/')
    let host = hostOf(req, env)
    let space = await spaceAtHost(env, host)
    let began = cookieValue(req.headers.get('cookie'), BEGAN)
    let hand = await opener(
      url.searchParams.get('t') ?? '',
      secret(env),
      host,
      spender((bundles) => meta(env).apply(bundles, KERNEL)),
      Date.now(),
      (hand) =>
        !!space && (!hand.space || hand.space == space.eid) &&
        (!hand.began || began == hand.began),
    )
    if (!hand || !space) {
      return redirect(
        `https://${apex(env)}/login?return=${
          encodeURIComponent(`https://${host}${to}`)
        }`,
      )
    }
    await claimGuest(req, env, hand.person)
    let headers = new Headers({
      location: to,
      'set-cookie': await minted(
        req,
        env,
        secret(env),
        hand.person,
        space.eid,
      ),
      'referrer-policy': 'no-referrer',
    })
    if (hand.began) headers.append('set-cookie', finished)
    return new Response(null, { status: 303, headers })
  }

  /**
   * The person is known, and signing in is having a space (T-32482): theirs
   * already, or minted here at the front of their address, so no agent ever has
   * to ask them for a name and the card asks nothing but the address and the
   * code (T-34236). It is also what their dashboard shows when nothing else aims
   * them (`backTo`), and the first person ever to arrive owns the platform.
   * Every way of signing up ends here: a code, a link, a letter (`joined`) and
   * a text (`textedIn`).
   */
  let settle = async (
    env: E,
    person: string,
    owning: Promise<Space> = dirOf(env).own(person),
  ): Promise<Space> => {
    let own = await owning
    await founding(env, person)
    return own
  }

  // The first person ever to arrive owns the platform: a seat in its own space.
  // A new platform holds none until it is seeded (directory.ts `seeding`),
  // which the code that signed them up and minted their space, no directory
  // write, did not do.
  let founding = async (env: E, person: string) => {
    let dir = dirOf(env)
    if (!await dir.memberless()) return
    let platform = () => dir.platform()
    let space = await platform() ??
      await seeding(env).then(platform)
    if (space && await dir.memberless(space)) {
      await meta(env).apply([{
        entity: { eid: '$seat' },
        member: { space: space.eid, person, role: 'owner' },
      }], KERNEL)
    }
  }

  // Whoever's code the words a person signed up with carry is credited with
  // them (referral.ts `credit`), for the month it gives once they build an app.
  // A failure there is reported, and the sign-up stands. Answers whether it
  // was credited.
  let invitedBy = async (
    env: E,
    person: string,
    by: Parameters<typeof credit>[2],
  ) => {
    try {
      return await credit(dirOf(env), person, by)
    } catch (e) {
      caught(e, { request: 'invite credit' })
      return false
    }
  }

  let wordsBy = (said: string) => {
    let code = codeIn(said)
    return code ? { code } : null
  }

  // A first sign-in on the web is credited to what brought them in: `by`, the
  // most recent referral link their browser followed (arrival.ts `referred`),
  // a space invitation's among them, else the badge that brought
  // a newcomer to the box, kept on them. Somebody who came in before, by a
  // letter or a text, is signing in, not up.
  let broughtIn = async (
    env: E,
    person: string,
    newcomer: string | undefined,
    by: Parameters<typeof credit>[2],
  ) => {
    try {
      let people = [person, ...newcomer && newcomer != person ? [newcomer] : []]
      let rows = await meta(env).query(
        line`.entity.eid=${people}&?arrived&?newcomer`,
      ) as Row[]
      let who = rows.find((r) => r.entity.eid == person)
      if (who?.arrived && !who.newcomer) return false
      let boxed = rows.find((r) => r.entity.eid == newcomer && r.newcomer)
        ?.arrived?.app
      return await credit(
        dirOf(env),
        person,
        by ?? (boxed ? { app: idOf(boxed) } : null),
      )
    } catch (e) {
      caught(e, { request: 'referral' })
      return false
    }
  }

  // The month owed when the box already built the referred person's first app
  // before they gave an address (referral-reward.ts).
  let owed = async (env: E, person: string) => {
    let dir = dirOf(env)
    let [referral, built] = await Promise.all([
      dir.referral(person),
      dir.built(person),
    ])
    if (!referral || !built) return
    let { reward } = await import('@yaks/billing/referral-reward')
    await reward(dir, await plans(env), referral)
  }

  // Whether the person at an address already has a space of their own, which
  // is who the Operator's letter greets as met (signin.ts `GREETING`) and whose
  // letter to the sign-up address is no sign-up (@yaks/operator/operator-letters).
  let met = async (env: E, email: string) => {
    let dir = dirOf(env)
    let person = await dir.personAt(canon(email))
    return !!person && (await dir.seats(person, 'owner')).length > 0
  }

  // A code asked for, kept and sent after the card that says so has been
  // answered (T-149702): the card says the same whether or not the address had
  // had its letters (signin.ts `asked`), so nothing in it waits on the
  // directory's write, and the letter waits on nothing but that write. The
  // letter carries the code and the one click that spends it
  // (@yaks/identity/link): the same code said as a link, so it lasts the same ten
  // minutes and dies the moment either one is used, and somebody reading it on a
  // phone retypes nothing. It is the Operator's, wherever it was asked for,
  // greeting someone who has a space as met, and a reply to it signs them up as
  // following the link does (signin.ts `codeLetter`). A text goes from the
  // platform's number.
  //
  // One that never leaves is a break for us to read, and the person's to know
  // (M-16612): it is reported, unless a carrier's block (expected until the
  // texting campaign is approved) or the provider's refusal of the address
  // itself, which is the person's to fix; and answered, why it never left and
  // whether we were told, for the code card to say
  // (signin-pages.ts `askCode`). A deploy with no sender says so the same way.
  // A write that fails is reported, and nothing was sent to say anything
  // about. Answers null for a letter that left, one
  // still waiting on the mail when the card stops asking, or one never sent
  // because the address had had its letters, which the card says nothing
  // about.
  let send = async (
    env: E,
    req: Request,
    o: {
      address: string
      ask: Ask
      from: string
      q: string | null
      back: string | null
      /** asked on an app's own sign-in page: the letter's link hands them back
       * there, and the code names the app */
      on?: Errand
      space?: string
    },
  ) => {
    let { address, ask, on } = o
    let text = texted(address)
    let kept = false
    try {
      // A deploy that cannot post a letter says so in one sentence, the way
      // sell.ts answers for a missing secret, rather than minting a code nobody
      // can receive. Asked here, behind the card, because the sender may be a
      // key of the platform's own (@yaks/connections/platform-keys), which an isolate's first
      // ask waits seconds to read; and before `lodge`, so the address spends
      // none of its hour's letters (signin.ts sends) on it.
      if (!text && !(await mailable(env))) return { why: NO_MAIL, told: false }
      let session = browserOf(req, env.SESSION_SECRET, env)
      let domain = on && new URL(on.page).hostname
      let codeHost = o.space && domain ? domain : apex(env)
      let once = {
        email: address,
        code: ask.code,
        q: o.q || undefined,
        back: o.back || undefined,
        errand: on,
        space: o.space,
      }
      let letters = text ? [] : await Promise.all([
        onceLink(secret(env), once, apex(env)),
        met(env, address).catch((e) => {
          defect(e, { request: 'POST /login (met)' })
          return false
        }),
        on?.name ?? appNamed(env, o.q, o.back),
      ]).then(([link, greeted, shop]) =>
        letterRows(
          shop
            ? shopLetter(address, ask.code, link, shop, codeHost)
            : codeLetter(
              address,
              ask.code,
              link,
              greeted ? 'back' : 'new',
              env,
            ),
          env,
        )
      )
      let browser = (await session)?.via
      let letter = letters.find((b) => b.deliver)
      let source = req.headers.get('origin')
      if (
        letter && source == `https://${YAK_SH}` &&
        askable(req.method, new URL(req.url).pathname, source)
      ) {
        letter.signup_source = { source: YAK_SH }
      }
      kept = !!await lodge(meta(env), secret(env), address, ask, o.from, {
        browser,
        ...o.space ? { space: o.space } : {},
        ...letter?.signup_source ? { letter: letter.entity.eid } : {},
      }, letters)
      if (!kept) return null
      step(env, 'code_sent', req, { who: address })
      if (text) {
        let phone = await phoneOf(env)
        await sendPlatformText(meta(env), (text) => phone.send(text), {
          to: address,
          text: codeText(
            ask.code,
            on?.name ?? await appNamed(env, o.q, o.back),
            codeHost,
          ),
        }, 'sign-in code')
        return null
      }
      // The directory's pool sends it as the write commits; its bounce is read
      // back for a few seconds, which a letter that left or bounced has always
      // had. The pool reported a bounce that was not the address's own.
      let bounced = await bounce(meta(env), letter!.entity.eid, env.CLOCK)
      return bounced && {
        why: bounced.refused ? NO_MAILBOX : OUR_FAULT,
        told: !bounced.refused,
      }
    } catch (e) {
      let yours = e instanceof Undeliverable
      let told = !yours && !(e instanceof Blocked)
      if (told) defect(e, { request: 'POST /login' })
      if (!kept) return null
      return {
        why: yours
          ? NO_MAILBOX
          : e instanceof Blocked || e instanceof CallError
          ? e.message
          : OUR_FAULT,
        told,
      }
    }
  }

  // How long a code's card waits to say what became of its letter, which has
  // always gone or failed well within it: after it, the card ends saying
  // nothing.
  let LETTER = 10_000

  // A code asked for at what was typed, on yaks.app's card or an app's own
  // page: why none goes there, or the letter's fate. A code is kept and sent
  // behind the answer (`send`), and the page says at its end what became of the
  // letter once it is known, so nothing waits on a store (T-150301).
  let askedFor = async (
    env: E,
    req: Request,
    typed: string,
    o: {
      q: string | null
      back: string | null
      on?: Errand
      space?: string
    },
    c: Clock,
  ): Promise<Asked> => {
    let address = canon(typed)
    let texts = await textable(env)
    let text = texts && texted(address)
    if (!text && !sendable(address)) {
      return { address, why: texts ? NOT_ADDRESS : NOT_EMAIL, status: 400 }
    }
    // Per source, before `mint`, so a loop spends none of any address's
    // letters: the address cap above protects an inbox, this one the
    // platform's mail from somebody asking for a code at every address. It
    // is counted per visitor by the hour as well, since this one is by the
    // minute: the codes nobody spent, in the write that keeps the code
    // (signin.ts `asked`), and texts here (`mayText`), since a text costs.
    let from = await visitor(secret(env), source(req))
    if (
      !await c.time(
        'rate',
        async () =>
          (await Promise.all([
            within(env.SIGNIN_RATE, place(req), failing('rate limit')),
            !text || mayText(meta(env), from),
          ])).every(Boolean),
      )
    ) {
      return { address, why: TOO_MANY, status: 429 }
    }
    // Apart from this answer's count: its trips are not this answer's.
    let ask = drawn()
    let sending = apart(() => send(env, req, { address, ask, from, ...o }))
    background(sending.then(() => {}))
    let letter = new Promise<Failed | null>((done) => {
      let stop = (env.CLOCK ?? system).after(LETTER, () => done(null))
      sending.then((why) => {
        stop()
        done(why)
      })
    })
    return { address, letter }
  }

  /**
   * Signing up by a letter whose domain vouched for its sender (@yaks/operator/operator-letters,
   * D-136811): the same sign-up a code gives, for someone who never opened the
   * page. The person behind the address, found or minted and called what the
   * letter called them, else the front of their address; whoever's invite the
   * letter's words carry, credited; that they came by a letter, for one who had
   * no space yet (arrivals.ts); and their own space, which makes them a sign-up
   * (arrivals.ts `signedUp`).
   */
  let joined = async (
    env: E,
    email: string,
    name?: string,
    said = '',
    sourceOfReply?: () => Promise<string | undefined>,
  ) => {
    let back = await met(env, email)
    let person = await personOf(
      meta(env),
      email,
      name,
      name ? 'email' : 'fallback',
    )
    await invitedBy(env, person, wordsBy(said))
    // Somebody with a space of their own is writing in, not signing up.
    if (!back) {
      await arrivedBy(env, person, 'email', undefined, {
        source: await sourceOfReply?.(),
      })
    }
    return { person, space: await settle(env, person), signup: !back }
  }

  let claimGuest = async (req: Request, env: E, person: string) =>
    claimed(
      ledgerOf(env),
      await browserOf(req, env.SESSION_SECRET, env),
      person,
    )

  // Where a sign-up came from (arrivals.ts `welcomed`): a report rather than a
  // sign-up refused, since it is only what the funnel reads.
  let arrivedBy = (
    env: E,
    person: string,
    door: Door,
    req?: Request,
    more?: Parameters<typeof arrivedOf>[2] & { source?: string },
  ) =>
    welcomed(
      ledgerOf(env),
      person,
      arrivedOf(req ? arrival(req) : null, door, { ...more, req }),
      more?.source,
    )
      .then(() => {}, (e) => caught(e, { request: 'arrived' }))

  /**
   * Signing up by a text to the platform's number (@yaks/operator/operator-text-arrivals,
   * D-136811): the same sign-up, for a number nobody wears, or worn by someone
   * who has no space and agreed to no texts (@yaks/operator/operator-text-arrivals `phonedIn`).
   * The person is minted wearing it where nobody does, with the words they sent
   * kept as their consent to be texted back (`sms_consent`, in one write with them, so no person is left with a
   * number and no consent), whoever's invite those words carry credited, and
   * given their own space.
   */
  let textedIn = async (
    env: E,
    number: string,
    consent: string,
    at: string,
    person: string = crypto.randomUUID(),
  ) => {
    await meta(env).apply([
      { entity: { eid: person }, person: {}, phone: { number } },
      {
        entity: { eid: consentEid(person) },
        sms_consent: { person, consent, at },
      },
    ], KERNEL)
    await invitedBy(env, person, wordsBy(consent))
    await arrivedBy(env, person, 'text')
    return { person, space: await settle(env, person) }
  }

  // Who is landing: the person, their own space when the write that signed
  // them in found it (signin.ts `Arrived`), and what this visit
  // proved, when it proved anything: a code typed or a link followed
  // (@yaks/identity/link), already stamped on the person as their last way in
  // (signin.ts `stamped`), and whether it was their first. An already-signed-in
  // browser lands here too and names none, because nothing was proved.
  type Landing = {
    /** The browser already holds this person's session (`GET /login` signed
     * in): it is only sent on. Its guest work was claimed and its cookie set
     * when it signed in, and the cookie slides on its own (session.ts
     * `browsing`), so landing again writes nothing to the directory. */
    held?: boolean
    person: string
    own?: Arrived['own']
    proved?: Proved
    session?: SessionSeed
    newcomer?: string
    recorded?: boolean
    /** Who sent the invitation whose link this is, for one that is. */
    inviter?: string
    /** Signed in by accepting a mailed invitation: yaks.app's own sign-in, even
     * where it lands on an app. */
    invited?: boolean
    /** Signed in on an app's own page: where they go back to, the space the
     * cookie is held to (none on our own zone) and the app that brought them,
     * or the space whose own page it was (`from`). */
    here?: { to: string; space: string | null; app?: string; from?: string }
  }

  // The person is known: the cookie, the space that is theirs, the first-owner
  // bootstrap, and wherever they were going.
  let landed = async (
    req: Request,
    env: E,
    {
      person,
      own: home,
      proved,
      session,
      newcomer,
      inviter,
      invited,
      recorded,
      held,
      here,
    }: Landing,
    q: string,
    back: string,
    c: Clock = clock(),
  ) => {
    let dir = dirOf(env)
    // Record the referral before handing over a newcomer's apps. If the box
    // already built one, give the reward once it belongs to the new account.
    // The space invitation whose letter signed them in credited its sender
    // as it was accepted (invite.ts `seated`); else the referral link their
    // browser kept is credited.
    let by = proved?.first && !inviter
      ? referred(req) ??
        (here?.app
          ? { from_app: here.app }
          : here?.from
          ? { from_space: here.from }
          : null)
      : null
    let credited = !!inviter || proved?.first && (by || newcomer) &&
        await c.time('referral', () => broughtIn(env, person, newcomer, by))
    await c.time(
      'keep',
      async () =>
        proved?.address &&
        keep(env, dir, newcomer ?? await browser(env, req), person),
    )
    if (credited) {
      background(
        apart(() => owed(env, person)).then(
          () => {},
          (e) => caught(e, { request: 'referral month' }),
        ),
      )
    }
    // Their space, and the platform for the first person ever, are settled
    // behind the answer (T-148852). One sent nowhere in particular lands
    // straight on their own (T-149706), where /manage was one more trip for the
    // browser that found it again: the one the code's own write found marked
    // theirs (T-150300) or minted them, having none (T-151251), which a
    // newcomer's handover leaves theirs (@yaks/directory/newcomer `keep` marks what it hands
    // over theirs only for somebody with no space), else found, marked or
    // minted in one write (directory.ts `own`), once, here, after the handover:
    // somebody owning spaces none marked theirs, or handed a newcomer's.
    let to = back && onZone(back, env)
    // An app's sign-in mints no space (T-9173), and neither does a browser that
    // is signed in already and only being sent on: a person with a space lands
    // on it, and anybody else on their account page (D-523).
    // A space's own page is yaks.app's sign-in, at that space's address.
    let shop = here?.app
      ? { app: here.app }
      : here || invited
      ? undefined
      : await shopFor(env, q, back)
    let own = home || shop || held ? null : dir.own(person)
    background(
      apart(() =>
        (own ? settle(env, person, own) : founding(env, person))
          .then(() => {}, (e) => defect(e, { request: 'settle' }))
      ),
    )
    // Where somebody new came from is kept. It is a sign-up once they have a
    // space of their own too (arrivals.ts `signedUp`), which an app's customer
    // may never ask for.
    if (proved) {
      step(env, 'signed_in', req, { who: proved.who })
      if (proved.first && !recorded) {
        background(
          apart(() => cameIn(req, env, person, q, inviter, shop)).then(
            () => {},
            (e) => caught(e, { request: 'arrived' }),
          ),
        )
      }
    }
    // A sign-in that started a session claimed the browser in its own write
    // (@yaks/identity/graph `arrival`).
    if (!held && !session) {
      await c.time('claimed', () => claimGuest(req, env, person))
    }
    let set = held ? undefined : await minted(
      req,
      env,
      secret(env),
      person,
      here?.space ?? null,
      session,
    )
    // Signing in grants nothing more. An authorize request it carried came
    // from whoever asked for the code or the letter, maybe somebody else
    // entirely (T-777), so the browser, signed in now, is sent to the consent
    // card, which names the client and the host it reports to and is the one
    // place a grant is made (/oauth/allow).
    if (q) return redirect(`${OAUTH.authorize}?${q}`, set, 303)
    // An app's own page asked for the code on this host, so it is signed in
    // here, with no handoff to press.
    if (here) return redirect(here.to, set, 303)
    // A customer's own hostname asks for a click before receiving a session:
    // proving the account on our site does not authorize signing into theirs.
    // Other returns are our own zone or the fallback, decided by `backTo`.
    let at = back
      ? await c.time('destination', () => destination(dir, back, env))
      : null
    if (at) {
      let page = askHandoff(
        at.host,
        back,
        await handoffConsenting(
          secret(env),
          person,
          back,
          at.space,
        ),
        env,
      )
      if (set) page.headers.set('set-cookie', set)
      return page
    }
    // A space they can't be given now is the settle's to report, and /manage
    // tries again. Let the destination prepare the Operator and open its store
    // with the conversation read. A speculative wake here can start owed work
    // just as the person arrives and needs that same object (T-3196).
    let land = (space: Pick<Space, 'slug'>) =>
      hostUrl(env, chatPath(space.slug))
    return redirect(
      to ||
        (home ? land(home) : await c.time(
          'own',
          () =>
            (own ?? dir.owned(person)).then(
              (space) =>
                space ? land(space) : hostUrl(env, managePath('profile')),
              () => hostUrl(env, MANAGE),
            ),
        )),
      set,
      303,
    )
  }

  /**
   * An app idea from the home page's box, built (D-146737). Somebody signed in
   * builds in their own space. A stranger becomes a newcomer: a person with no
   * address yet, signed in on this browser, whose space holds one build's
   * dollars (@yaks/directory/newcomer `oneBuild`), once the day and their address have builds
   * left (`counted`); past either they meet the sign-in card saying so. Words
   * that are the web address of the site they have now ask for it rebuilt
   * (@yaks/directory/newcomer `worded`), as the site of the `org` the page's box named, and
   * what is built from it is a private preview until they show the site is
   * theirs (@yaks/directory/newcomer `previewing`).
   */
  let begun = async (
    req: Request,
    env: E,
    said: string,
    org = '',
  ) => {
    let typed = said.trim().slice(0, SAID)
    if (!typed) return redirect(hostUrl(env, '/'), undefined, 303)
    let words = worded(typed, org)
    let person = await browser(env, req)
    // A cookie outlives a newcomer whose space nobody kept and was erased
    // (erase.ts `vacated`): their browser is a stranger again.
    let [known] = person
      ? await meta(env).query(
        line`.entity.eid=${person}&.person ?email ?phone ?newcomer`,
      )
      : []
    if (!known) person = null
    // Whose network a signed-out browser builds from, asked beside the rest.
    let near = person
      ? undefined
      : takerOf(req, null, { dir: dirOf(env), secret: secret(env) })
    let set: string | undefined
    let space: Space
    let site = siteOf(typed)
    if (!person) {
      person = crypto.randomUUID()
      let from = arrival(req)
      let [network, session] = await Promise.all([
        visitor(secret(env), source(req)),
        sessionStart(req, env),
      ])
      let opening = {
        arrived: arrivedOf(from, 'box', { req }),
        // An agent's check or script opens a test account, not a visitor's.
        newcomer: {
          at: new Date().toISOString(),
          campaign: campaign(from),
          client: clientOf(req, from),
        },
        session,
        ...site ? { site } : {},
      }
      let opened = await openBuild(env, network, person, opening)
      if (!opened) {
        return jsonAsked(req)
          ? Response.json({ error: { message: FULL } }, { status: 429 })
          : signCard(env, { why: FULL, status: 429 })
      }
      if (opened == 'counted') {
        await meta(env).apply([{
          entity: { eid: person },
          person: {},
          arrived: opening.arrived,
          newcomer: opening.newcomer,
        }], KERNEL)
        set = await minted(req, env, secret(env), person)
        space = await settle(env, person)
        await oneBuild(env, space)
        if (site) await previewed(env, space, site)
      } else {
        space = opened
        set = await minted(req, env, secret(env), person, null, session)
        background(
          connected(env, person, req).catch((e) =>
            caught(e, { request: 'sign-in located' })
          ),
        )
        await founding(env, person)
      }
    } else {
      space = await settle(env, person)
      if (site) await previewed(env, space, site)
    }
    let request = crypto.randomUUID()
    let chat = hostUrl(env, chatPath(space.slug, request))
    let held = { person, role: 'owner' as const }
    await storeSend(env, space, held, {
      id: request,
      say: words,
      request: {
        channel: 'chat',
        page: hostUrl(env, chatPath(space.slug)),
        ...site ? { rebuild: true } : {},
      },
    })
    // A build by somebody signed in, whose box builds in their own space, is
    // no stranger's (@yaks/visits/funnel `STEPS`). One by somebody the
    // directory says is nobody's, such as a newcomer an agent's check opened,
    // counts apart whatever their browser says now.
    let row = known as Row | undefined
    step(env, row && !newcomerIs(row) ? 'started_signed_in' : 'started', req, {
      who: addressIn(known),
      test: testIs(row),
      taker: await near,
    })
    // A page that keeps the conversation where the words were typed asks for
    // where it is, in place of being sent there.
    if (jsonAsked(req)) {
      return Response.json({
        chat,
        panel: hostUrl(env, homePanel(space.slug)),
        newcomer: !row || newcomerIs(row),
      }, {
        headers: {
          'cache-control': 'private, no-store',
          ...set ? { 'set-cookie': set } : {},
        },
      })
    }
    return redirect(chat, set, 303)
  }

  // The longest idea the box takes, in characters: a few paragraphs.
  let SAID = 4000

  /** A code attempt either signs its person in, answering who that is and
   * whether it is their first time, or returns the same closed sign-in card.
   * `newcomer` is who the browser is signed in as (signin.ts `guess`). */
  let codeCheck = async (
    store: Meta,
    address: string,
    digest: string,
    q = '',
    back = '',
    env: Host = {},
    newcomer?: string,
    session?: SessionSeed,
    browser?: string,
    from?: string,
    arrived?: Arrival['arrived'],
    app?: boolean,
    space?: string,
  ): Promise<Arrived | Response> =>
    await guess(store, address, digest, {
      newcomer,
      session,
      browser,
      from,
      arrived,
      app,
      space,
      legacy: !!space,
    }) ??
      askCode({
        address,
        q,
        back,
        why: MISTYPED,
        status: 400,
      }, env)

  // A code typed after `address`, on yaks.app's card or an app's own page: the
  // landing it opens, or yaks.app's card again where it opened nothing. The
  // guess that opens the code finds or mints whoever signs in and stamps them
  // signed in (signin.ts `guess`), so a new person waits on one trip for the
  // code, who they are and whether it is their first sign-in.
  let guessed = async (
    env: E,
    req: Request,
    { address, code, q, back, app, from, space }: {
      address: string
      code: string
      q: string
      back: string
      app: boolean
      space?: string
      /** the space whose own page it was typed on */
      from?: string
    },
    c: Clock,
  ): Promise<Landing | Response> => {
    let newcomer = await c.time('credentials', () => arrivingOn(env, req))
    let session = await sessionStart(req, env)
    let came = arrival(req)
    // An arrival kept with the code reads as somebody met before, so one a
    // referral or a space's own page is credited for is kept after the credit
    // (`landed`).
    let origin = !newcomer && !q && !app && !from && !referred(req)
      ? arrivedOf(came, 'login', { req })
      : undefined
    let arrived = await c.time('check', async () =>
      codeCheck(
        meta(env),
        address,
        await mac(address, code, secret(env)),
        q,
        back,
        env,
        newcomer,
        session,
        instrumentEid(session.via),
        await visitor(secret(env), source(req)),
        origin,
        app,
        space,
      ))
    return arrived instanceof Response
      ? arrived
      : proving(arrived, address, newcomer)
  }

  // What a sign-in proved, for the funnel (`landed`): whether it was their
  // first, and the address it is for (@yaks/visits/funnel-step `step`).
  type Proved = { first: boolean; who: string | null; address?: true }

  let proving = (
    arrived: Arrived,
    address: string,
    newcomer?: string,
  ): Landing => ({
    person: arrived.person,
    newcomer,
    own: arrived.own,
    recorded: arrived.recorded,
    session: arrived.session,
    proved: { first: arrived.first, who: canon(address), address: true },
  })

  // A standing link spends no code, so no guess stamps its person: they are
  // read and stamped here (`vouched`).
  let stood = async (env: E, standing: Standing) => {
    let person = await whose(standing, links(env.OAUTH_KV, dirOf(env)))
    return person ? await vouched(env, person) : null
  }

  // A standing link's password typed after its account's address
  // (@yaks/identity/link `password`): it lands as the link would, and anything
  // else is the card's mistyped code again, saying nothing about whether the
  // address has an account.
  let typedIn = async (env: E, address: string, typed: string) => {
    let [row] = await meta(env).query(personLine(address)) as {
      entity: { eid: string }
    }[]
    let person = row &&
      await opens(
        secret(env),
        links(env.OAUTH_KV, dirOf(env)),
        row.entity.eid,
        typed,
      )
    return person ? await vouched(env, person, true) : null
  }

  // A person a link or a passkey proved without a code (a standing link, an
  // invitation's), read and stamped as signed in `via` it, the stamp after the
  // answer, which says nothing that depends on it (T-34158); or null for a
  // person who is gone, whom no link signs in, whatever its ledger says.
  let vouched = async (
    env: E,
    person: string,
    address = false,
    via: Via = 'link',
  ): Promise<Landing | null> => {
    let store = meta(env)
    let [row] = await store.query(
      line`.entity.eid=${person}&.person ?signed_in ?email`,
    )
    if (!row) return null
    let before = (row as Person | undefined)?.signed_in
    background(
      store.apply([{
        entity: { eid: person },
        signed_in: stamped(before, new Date().toISOString(), via),
      }], KERNEL).then(() => {}, (e) => defect(e, { request: 'signed_in' })),
    )
    return {
      person,
      proved: {
        first: !before,
        who: addressIn(row),
        ...address ? { address: true as const } : {},
      },
    }
  }

  // The sign-in card, saying whether a number works on it here (`textable`) and
  // naming the app it is for (`appNamed`).
  let signCard = async (env: E, at: Parameters<typeof askEmail>[0] = {}) => {
    let [texts, preview, providers, shop] = await Promise.all([
      textable(env),
      previewOf(env, at.back),
      oidc.offered(env),
      appNamed(env, at.q, at.back),
    ])
    return askEmail(
      { ...at, texts, preview, copy: preview?.copy, providers, shop },
      env,
    )
  }

  // The directory as passkeys read and write it, writing as the platform.
  let keyStore = (env: E): passkeys.Store => ({
    query: (q) => meta(env).query(q),
    apply: (bundles) => meta(env).apply(bundles, KERNEL),
  })

  // What taking a sign-in address off an account is lent, and putting one
  // back. A text that can't go is said to the person, and reported unless a
  // carrier's block, which is expected.
  let removal = (env: E): RemovalHost => ({
    store: meta(env),
    secret: secret(env),
    env,
    letterRows: (letter) => letterRows(letter, env),
    text: async (to, text) => {
      try {
        if (!await textable(env)) return false
        let phone = await phoneOf(env)
        await sendPlatformText(meta(env), (text) => phone.send(text), {
          to,
          text,
        }, 'address removal')
        return true
      } catch (e) {
        if (!(e instanceof Blocked)) {
          caught(e, { request: 'address removed (text)' })
        }
        return false
      }
    },
  })

  // The page that offers to put an address back, or says why it can't be.
  let restoring = async (env: E, act: () => Promise<Response>) => {
    try {
      return await act()
    } catch (e) {
      if (e instanceof CallError) return askRestore({ why: e.message }, env)
      throw e
    }
  }

  // The passkey doors at `path`, or null for a path that is none of them.
  let passkeyDoor = async (
    req: Request,
    env: E,
    path: string,
    field: (name: string) => string,
  ): Promise<Response | null> => {
    if (path == PASSKEY_OPTIONS) {
      return passkeys.signInOptions(env, secret(env))
    }
    if (path == PASSKEY) {
      let q = field('q'), back = field('return')
      // Posted from the page an app sent them to (`awayPage`).
      let app = field('app')
      let errand = app ? await errandIn(secret(env), app) : null
      if (app && !errand) return signCard(env, { why: LAPSED, status: 400 })
      let said = await passkeys.signedIn(
        env,
        secret(env),
        keyStore(env),
        req,
        field('passkey'),
      )
      let arrived = 'person' in said
        ? await vouched(env, said.person, true, 'passkey')
        : null
      let why = 'why' in said ? said.why : passkeys.UNKNOWN
      let answer = arrived
        ? errand
          ? await returned(req, env, errand, arrived)
          : quiet(await landed(req, env, arrived, q, back))
        : errand
        ? awayPage(env, errand, { stage: staged }, {
          passkey: app,
          said: why,
          status: 400,
        })
        : await signCard(env, { q, back, why, status: 400 })
      answer.headers.append('set-cookie', passkeys.spent)
      return answer
    }
    let person = await browser(env, req)
    if (!person) {
      return new Response('Sign in to add a passkey.', {
        status: 401,
        headers: { [REFUSED]: '1' },
      })
    }
    if (path == PASSKEY_ADD_OPTIONS) {
      let dir = dirOf(env)
      let [email, name] = await Promise.all([
        dir.emailAt(person),
        dir.nameAt(person),
      ])
      let called = email ?? await numberOf(meta(env), person) ?? name ??
        'yaks.app'
      return passkeys.addOptions(env, secret(env), keyStore(env), person, {
        name: called,
        displayName: name || called,
      })
    }
    if (path == PASSKEY_ADD) {
      let why = await passkeys.added(
        env,
        secret(env),
        keyStore(env),
        req,
        person,
        field('passkey'),
        req.headers.get('user-agent') ?? '',
      )
      return why
        ? new Response(why, {
          status: 400,
          headers: { 'set-cookie': passkeys.spent },
        })
        : redirect(hostUrl(env, managePath('profile')), passkeys.spent, 303)
    }
    if (path == PASSKEY_REMOVE) {
      await passkeys.removed(keyStore(env), person, field('passkey'))
      return redirect(hostUrl(env, managePath('profile')), undefined, 303)
    }
    return null
  }

  // Revoke a newcomer's old external credentials before their verified address
  // can attach. A wrong guess leaves their browser and retry identity intact;
  // successful arrival cancels browser copies atomically with that address.
  let arrivingOn = async (env: E, req: Request) => {
    let person = await browser(env, req)
    if (person && await dirOf(env).newcomer(person)) {
      await unheld(env, person, { browsers: false })
    }
    return person ?? undefined
  }

  // Whether this browser is a newcomer's with a build, which signing in on it
  // hands to the account it proves (@yaks/directory/newcomer `keep`).
  let building = async (env: E, req: Request) => {
    let person = await browser(env, req)
    let dir = dirOf(env)
    return !!person && await dir.newcomer(person) &&
      (await dir.seats(person, 'owner')).length > 0
  }

  // A letter's one click spends its code just as the form does, and keeps
  // the newcomer's build on the browser that proved the address.
  let spent = async (
    env: E,
    req: Request,
    once: Once,
    app?: boolean,
  ) => {
    let newcomer = await arrivingOn(env, req)
    let arrived = await spend(meta(env), secret(env), once.email, once.code, {
      session: await sessionStart(req, env),
      newcomer,
      via: 'link',
      space: once.space,
      app: app ?? !!await appNamed(env, once.q, once.back),
    })
    return arrived && proving(arrived, once.email, newcomer)
  }

  // A pass followed: it lands where a spent code lands, and one that has been
  // spent, revoked or expired is the sign-in card again, still carrying whatever
  // the link was going to finish.
  let followed = async (req: Request, env: E, pass: Pass | null) => {
    let once = pass?.once
    let errand = once?.errand
    let arrived = once
      ? await spent(env, req, once, errand && !!errand.app)
      : pass?.standing
      ? await stood(env, pass.standing)
      : null
    if (!arrived) {
      if (errand) {
        return awayPage(env, errand, { stage: staged }, {
          said: EXPIRED,
          status: 400,
        })
      }
      return signCard(env, {
        q: once?.q,
        back: once?.back,
        why:
          'The sign-in link expired or was already used. Request a new link?',
        status: 400,
      })
    }
    if (errand) return returned(req, env, errand, arrived)
    return quiet(
      await landed(req, env, arrived, once?.q ?? '', once?.back ?? ''),
    )
  }

  // The same answer, saying nothing about where it came from: the address
  // carried the pass, and a redirect off this page — to an app, or to an OAuth
  // client's own redirect_uri — would otherwise hand the link on in a Referer.
  let quiet = (r: Response) => {
    let headers = new Headers(r.headers)
    headers.set('referrer-policy', 'no-referrer')
    return new Response(r.body, { status: r.status, headers })
  }

  // Somebody an app's page sent here (`Errand`) and now signed in, sent back to
  // that page's address: by the zone's cookie on our own zone, and on the app's
  // own domain by a handoff the browser that began there spends with no press.
  let returned = async (
    req: Request,
    env: E,
    errand: Errand,
    arrived: Landing,
    code = false,
  ) => {
    let host = new URL(errand.to).hostname
    let zone = !foreign(host, env)
    let space = code && zone ? await spaceAtHost(env, host) : null
    let fallback = code && zone && space?.eid != errand.space
    let to = fallback ? null : !zone || space
      ? await handoffTo(
        secret(env),
        dirOf(env),
        arrived.person,
        errand.to,
        Date.now(),
        env,
        errand.space,
        errand.nonce,
        space ? { host, space: space.eid } : undefined,
      )
      : errand.to
    if (!to) return lost(env)
    let here = { to, space: null, app: errand.app, from: errand.space }
    return quiet(
      await landed(req, env, { ...arrived, here }, '', errand.to),
    )
  }

  /** An app's own sign-in page (@yaks/identity/signin-page, D-523), wired to
   * this sign-in: the same asks, limits, guesses and landing as yaks.app's
   * card, on the app's host. `mount` is the root the app answers at. With no
   * app it is the space's own, for its Dashboard at its root. A space whose
   * title strangers aren't shown is named by its address. */
  let appSignInPage = async (
    req: Request,
    env: E,
    { space, app, mount }: { space: Space; app?: App; mount: string },
  ): Promise<Response> => {
    let root = shownRoot(req, mount)
    let page = new URL(SIGNIN_PAGE.slice(1), root)
    let called = await strangerName(dirOf(env), space) ?? root.host
    let name = app ? shownName(called, app, req.headers.has(MOUNT)) : called
    // The app's line is read beside its name, and a stranger kept from the
    // name is kept from the line too.
    let lead = app && name == (app.title || app.slug)
      ? await meta(env).query(line`.entity.eid=${app.eid}&.app ?signin_page`)
        .then(
          ([row]) => (row as { signin_page?: { lead?: string } })?.signin_page,
          (e) => void caught(e, { request: 'sign-in lead', app: app.eid }),
        )
      : undefined
    // Signed in here, as the app they are going back to reads it: the cookie
    // held to this space, including on its address under yaks.app.
    let here = (to: string) => ({
      to,
      space: space.eid,
      app: app?.eid,
      from: space.eid,
    })
    let land = async (to: string, arrived: Landing | null, c = clock()) =>
      arrived &&
      quiet(await landed(req, env, { ...arrived, here: here(to) }, '', to, c))
    let icon = app
      ? `${page.pathname}?icon&v=${installVersion(app)}`
      : hostUrl(env, OPERATOR_ICON)
    // What yaks.app is told of somebody sent there from this page.
    let errandTo = (to: string): Errand => ({
      name,
      icon: new URL(icon, root).href,
      theme: app?.theme,
      lead: lead?.lead,
      page: page.href,
      to,
      space: space.eid,
      app: app?.eid,
      nonce: crypto.randomUUID(),
    })
    return signInPage(
      req,
      {
        name,
        lead: lead?.lead,
        icon,
        theme: app?.theme,
      },
      mount,
      env,
      {
        signedIn: async () =>
          !!await addressed(
            env,
            (await sessionAt(req, env, space.eid))?.person ?? null,
          ),
        texts: () => textable(env),
        // A preview that can't be read leaves the page naming the app.
        preview: (back) =>
          previewOf(env, back).catch((e) =>
            void caught(e, { request: 'sign-in preview', app: app?.eid })
          ),
        note: CODE_NOTE,
        apexCodes: true,
        ask: (typed, back) => {
          let c = clock()
          let on = errandTo(back)
          return c.counting(async () => {
            let asked = await askedFor(
              env,
              req,
              typed,
              { q: null, back, on, space: space.eid },
              c,
            )
            return 'why' in asked ? asked : { ...asked, nonce: on.nonce }
          })
        },
        code: (typed, code, to) => {
          let address = canon(typed)
          let c = clock()
          return c.counting(async () => {
            let arrived = await guessed(env, req, {
              address,
              code,
              q: '',
              back: to,
              app: !!app,
              space: space.eid,
              from: app ? undefined : space.eid,
            }, c)
            return arrived instanceof Response
              ? null
              : await land(to, arrived, c)
          })
        },
        // Only a letter this page's own app asked for: a yaks.app letter's
        // link stays yaks.app's.
        link: async (t) => {
          let once = (await passOf(t, secret(env)))?.once
          let to = once && returnOn(page, once.back)
          if (!once || !to) return null
          let errand = errandTo(to)
          return quiet(redirect(
            await onceLink(secret(env), { ...once, errand }, apex(env)),
            began(errand.nonce),
            303,
          ))
        },
        ways: async () => [
          ...(await oidc.offered(env)).map(({ name, title, logo }) => ({
            name,
            label: `Continue with ${title}`,
            logo,
          })),
          { name: 'passkey', label: 'Sign in with a passkey' },
        ],
        away: async (way, to) => {
          let path = way == 'code'
            ? '/login'
            : way == 'passkey'
            ? PASSKEY
            : Object.hasOwn(oidc.PROVIDERS, way)
            ? oidc.beginPath(way as oidc.Named)
            : null
          if (!path) return null
          return await sendAway(env, secret(env), path, errandTo(to))
        },
        stage: staged,
      },
    )
  }

  // Consent granted: the grant is written and the browser is sent home to the
  // client with its code.
  let allow = async (req: Request, env: E, q: string, person: string) => {
    let ask = await asked(req, env, q)
    if (ask instanceof Response) return ask
    let client = await grants(env).lookupClient(ask.clientId)
    let { redirectTo } = await consent(
      api(env),
      ask,
      person,
      client?.clientName,
    )
    step(env, 'connector_granted', req, {
      who: await dirOf(env).emailAt(person),
    })
    return redirect(redirectTo)
  }

  // Where somebody signing in for the first time came from (arrivals.ts): by
  // an app, naming it, when the sign-in is for one (`shopFor`); by an
  // assistant's connector when an authorize request rides along, naming the
  // client as it registered; by an invitation's link when it names an inviter;
  // else by the sign-in page. A newcomer kept on this browser came by the box,
  // which already says so.
  let cameIn = async (
    req: Request,
    env: E,
    person: string,
    q: string,
    inviter?: string,
    shop?: { app?: string },
  ) => {
    let ask = q ? await asked(req, env, q).catch(() => null) : null
    let assistant = ask && !(ask instanceof Response)
      ? (await api(env).lookupClient(ask.clientId))?.clientName ?? ask.clientId
      : undefined
    let way: Door = shop
      ? 'app'
      : q
      ? 'connector'
      : inviter
      ? 'invitation'
      : 'login'
    await arrivedBy(env, person, way, req, {
      assistant,
      inviter,
      app: shop?.app,
    })
  }

  // Everything the provider does not own: the sign-in cards and the consent
  // page. It is the provider's `defaultHandler`, so it sees a request only
  // after /oauth/token, /oauth/register, /oauth/me and the well-known
  // documents have had their say.
  let ours = async (req: Request, env: E): Promise<Response> => {
    let url = new URL(req.url)
    let path = url.pathname
    let provider = oidc.routed(path)
    // What an app's page sent somebody here with, to sign in by Google, Apple
    // or a passkey (@yaks/identity/signin-page `sendAway`).
    let appCode = hostOf(req, env) == apex(env) && path == '/login'
    let sent = req.method == 'GET' &&
        (path == PASSKEY || provider?.at == 'begin')
      ? url.searchParams.get('app')
      : null
    if (
      env.SESSION_SECRET &&
      (req.method == 'POST' &&
          (path == '/login' || path == '/login/code' ||
            provider?.at == 'begin') ||
        sent && provider) &&
      !await browserOf(req, env.SESSION_SECRET, env)
    ) {
      return browsing(req, env, (browser) => ours(browser, env))
    }
    let codePage = async (sent: string, field?: (name: string) => string) => {
      let errand = await errandIn(secret(env), sent)
      if (!errand) return signCard(env, { why: LAPSED, status: 400 })
      let doors = { stage: staged, texts: () => textable(env), note: CODE_NOTE }
      if (!field) return apexCodePage(env, errand, sent, doors)
      let { to: back, app, space } = errand
      let address = canon(field('address'))
      let code = field('code')
      let c = clock()
      if (!code) {
        let asked = await askedFor(env, req, address, {
          q: null,
          back,
          on: errand,
        }, c)
        return apexCodePage(env, errand, sent, doors, asked)
      }
      let arrived = await guessed(env, req, {
        address,
        code,
        q: '',
        back,
        app: !!app,
        from: space,
      }, c)
      return arrived instanceof Response
        ? apexCodePage(env, errand, sent, doors, undefined, address)
        : returned(req, env, errand, arrived, true)
    }
    return identityRoute(req, {
      provider,
      sent,
      hasSession: !!env.SESSION_SECRET,
    }, ({ form, field }) => ({
      // An invitation's one click (invite.ts, T-37880): accepted for the person
      // it names, signed in on this browser, and anybody else shown the press.
      invitation: async () => {
        let t = url.searchParams.get('t') ?? ''
        return door(t, env, dirOf(env), await browser(env, req), secret(env))
      },
      // The press: the letter's link proved its address, as a sign-in letter's
      // does (T-162634), so its person is signed in where they land, the app or
      // space it was to. One the link no longer signs in is the click again.
      acceptInvitation: async () => {
        let t = field('t'), dir = dirOf(env)
        let took = await taken(t, env, dir, secret(env))
        let arrived = took ? await vouched(env, took.person, true) : null
        if (!took || !arrived) {
          return door(t, env, dir, await browser(env, req), secret(env))
        }
        let inviter = took.by ?? undefined
        let as = { ...arrived, inviter, invited: true }
        return quiet(await landed(req, env, as, '', took.link))
      },
      // An invite link (invite.ts `joining`): whoever signs in on it joins.
      joinInvitation: async () => {
        return joining(
          req,
          joinCode(path),
          env,
          dirOf(env),
          await browser(env, req),
          (at) => signCard(env, at),
        )
      },
      // The custom-domain end of cross-domain sign-in (`handoff`). index.ts sends
      // it here on a foreign host before `aimed` moves the address, so it is the
      // one door this handler answers for a hostname that is not ours.
      handoff: () => {
        return handoff(req, env)
      },
      // The connector page is the dashboard's Agents page: links to `/connect`,
      // signed in or not, land there, and the dashboard's own door sends a
      // stranger to sign in first.
      connect: () => {
        return redirect(managePath('agents'))
      },
      confirm: ({ confirm }) => {
        return confirming(req, env, confirm[1], confirm[2], confirm[3], {
          confirm: field('confirm'),
          token: field('t'),
        })
      },
      close: ({ close }) => {
        return closing(req, env, close[1], {
          confirm: field('confirm'),
          token: field('t'),
        })
      },
      // Signing out starts fresh guest work; old attribution receipts stay owned.
      // Only a POST, so a link a mail client fetches signs nobody out.
      logout: async () => {
        return redirect(
          hostUrl(env, '/'),
          await signedOut(req, env, secret(env)),
          303,
        )
      },
      // The home page's box (@yaks/directory/newcomer): the words go to the Operator of the
      // space they build in, and the browser follows them into its chat. A
      // landing page whose box asks for a site says whose (`org`).
      start: async () => {
        return await begun(req, env, field('say'), field('org'))
      },
      search: () => {
        return search(
          req,
          env,
          dirOf(env),
          req.method == 'POST' ? form : undefined,
        )
      },
      // The site's navigation learns the Dashboard it opens, and wakes that
      // space's Operator, as soon as the browser's session is known, and draws the pencil for a person who may
      // write the site's pages (@yaks/gallery/public-site `pencil`). Deploy checks only need the
      // sign-in answer.
      who: async () => {
        let person = await browser(env, req)
        let opening = async () => {
          if (!person || !url.searchParams.has(DASHBOARD)) return
          let own = (await dirOf(env).seats(person, 'owner').catch((error) => {
            caught(error, { request: 'home Operator wake' })
            return []
          })).find((s) => s.own)?.space
          if (!own || own.trashed) return
          woken(env, own.eid)
          return dashboardPath(own.slug)
        }
        let drawing = async () => {
          if (!person || !url.searchParams.has(PENCIL)) return
          return await host.pencil(req, env).catch(
            (error) => {
              caught(error, { request: 'home pencil' })
              return null
            },
          ) ?? undefined
        }
        let [dashboard, pencil] = await Promise.all([opening(), drawing()])
        return Response.json({
          signedIn: !!person,
          deploy: versionOf(env.CF_VERSION_METADATA),
          dashboard,
          pencil,
        }, {
          headers: { 'cache-control': 'private, no-store' },
        })
      },
      // The person's own invite as a QR code a friend scans, which the home
      // page shows a person signed in (@yaks/dashboard/site-nav `INVITE_CODE`):
      // it opens their invite link, which works for anyone, anywhere, so it
      // needs none of the fine print a code that opens a text does.
      inviteCode: async () => {
        let person = await browser(env, req)
        if (!person) return new Response(null, { status: 404 })
        let code = await codeOf(dirOf(env), person)
        return new Response(
          qr(
            linkOf(env, code),
            'Your invite code: scan to sign up for yaks.app',
          ),
          {
            headers: {
              'content-type': 'image/svg+xml',
              'cache-control': 'private, max-age=86400',
            },
          },
        )
      },
      referral: async ({ invite }) => {
        let dir = dirOf(env)
        let inviter = await dir.referrer(invite)
        if (!inviter) return signCard(env)
        if (req.method == 'GET') step(env, 'invite', req, { kept: true })
        return signCard(env, { by: await dir.nameAt(inviter) ?? '' })
      },
      signIn: async () => {
        let errand = appCode && url.searchParams.get('app')
        if (errand) return codePage(errand)
        let back = url.searchParams.get('return')
        // Signed in already: skip the email box. `landed` asks for consent on
        // a customer's own hostname, follows our zone and refuses a stranger's
        // return, just as it does after a fresh sign-in. Only the browser's own
        // session counts: `landed` mints a cookie for the whole account, which a
        // bearer narrowed to one space, or revocable, must never become (T-705).
        let person = await browser(env, req)
        if (person) {
          return landed(req, env, { person, held: true }, '', back ?? '')
        }
        return signCard(env, { back })
      },
      handoffConsent: async () => {
        let person = await browser(env, req)
        let back = field('return')
        let dir = dirOf(env)
        let at = await destination(dir, back, env)
        if (
          !person || !at || !await handoffConsented(
            secret(env),
            person,
            back,
            at.space,
            field('consent'),
          )
        ) {
          return new Response(LAPSED, {
            status: 403,
            headers: { [REFUSED]: '1' },
          })
        }
        let to = await handoffTo(
          secret(env),
          dir,
          person,
          back,
          Date.now(),
          env,
          at.space,
        )
        return to ? quiet(redirect(to, undefined, 303)) : lost(env)
      },
      // An address, and a code on its way to it: a letter to an email address,
      // or a text to a US mobile number once the platform texts strangers
      // (`textable`, T-136826). The platform reads nothing about the address
      // here — not whether anyone has named it, not whether it has spaces or apps
      // or an account at all (T-34236 took the last of that away with the card's
      // second question): a stranger learns exactly what a letter to somebody
      // else's address teaches them, which is nothing.
      //
      // An address that has had its codes for the hour mints nothing (signin.ts
      // sends) and this answers the card it always answers: same status, same
      // bytes. A refusal that showed would say that somebody had been asking about
      // this address, which is more than the door was ever willing to tell.
      //
      // The box was `email` before it took a number, and a card a browser still
      // holds from before posts that name.
      mailCode: () => {
        let errand = appCode && field('app')
        if (errand) return codePage(errand, field)
        let typed = field('address') || field('email')
        let q = field('q') || null
        let back = field('return') || null
        // Each wait a named stage on the answer's `Server-Timing` (@yaks/workerd/timing),
        // with its store hops and waits, as spending the code has: this is the
        // first thing a new person waits on.
        let c = clock()
        return c.counting(async () => {
          let said = await askedFor(env, req, typed, { q, back }, c)
          if ('why' in said) {
            if (jsonAsked(req)) return jsonWhy(said.why, said.status)
            return signCard(env, {
              q,
              back,
              why: said.why,
              status: said.status,
            })
          }
          let { address, letter } = said
          // A form waits for its letter: it has no card to say later that the
          // code never left.
          if (jsonAsked(req)) {
            let left = await letter
            return left ? jsonWhy(left.why, 502) : jsonSaid({ address })
          }
          return timed(askCode({ address, q, back, letter }, env), c)
        })
      },
      spendCode: () => {
        let address = canon(field('address') || field('email'))
        let q = field('q')
        let back = field('return')
        // Each wait a named stage on the answer's `Server-Timing`, as asking
        // for the code has: this is the second thing a new person waits on.
        let c = clock()
        let typed = typedPassword(field('code'))
        return c.counting(async () => {
          // A standing link's password, in the box a code goes in
          // (@yaks/identity/link).
          if (typed) {
            let arrived = await c.time(
              'check',
              () => typedIn(env, address, typed),
            )
            return timed(
              arrived ? await landed(req, env, arrived, q, back, c) : askCode(
                { address, q, back, why: MISTYPED, status: 400 },
                env,
              ),
              c,
            )
          }
          let arrived = await guessed(env, req, {
            address,
            code: field('code'),
            q,
            back,
            app: !!await appNamed(env, q, back),
          }, c)
          if (arrived instanceof Response) {
            return timed(
              jsonAsked(req)
                ? jsonWhy(
                  arrived.status == 400
                    ? MISTYPED
                    : 'Sign-in could not be completed. Try again.',
                  arrived.status,
                )
                : arrived,
              c,
            )
          }
          let went = await landed(req, env, arrived, q, back, c)
          return timed(
            jsonAsked(req) ? jsonSaid({ signed: true }, 200, went) : went,
            c,
          )
        })
      },
      // A passkey (@yaks/identity/passkeys): the sign-in card's button and its
      // address field's autofill sign in whoever holds one, landing them as a
      // letter's link would, and a person signed in adds or removes their own
      // from their Profile.
      passkey: async () => {
        return await passkeyDoor(req, env, path, field) ?? undefined
      },
      // An address taken off the account (./address-removal.ts), by the browser
      // signed in as its person and never a bearer, so no agent can do it.
      removeAddress: async () => {
        let profile = hostUrl(env, managePath('profile'))
        let person = await browser(env, req)
        if (!person) {
          return redirect(
            `${hostUrl(env, '/login')}?return=${encodeURIComponent(profile)}`,
            undefined,
            303,
          )
        }
        let said = await removeAddress(removal(env), person, field('address'))
          .then((say) => ({ say }), (e) => {
            if (e instanceof CallError) return { say: e.message, no: true }
            throw e
          })
        return telling(redirect(profile, undefined, 303), said, MANAGE)
      },
      // The link the addresses that remain were sent. It signs nobody in, and
      // opening it writes nothing: its one button puts the address back.
      viewRestore: () => {
        let t = url.searchParams.get('t') ?? ''
        return restoring(
          env,
          async () =>
            askRestore({ t, address: await restorable(removal(env), t) }, env),
        )
      },
      restoreAddress: () => {
        return restoring(env, async () => {
          let address = await restoreAddress(removal(env), field('t'))
          return quiet(acted(`${address} signs you in again.`, env))
        })
      },
      // Somebody an app's page sent: off to the provider, or the passkey button.
      appSignIn: async ({ sent, provider }) => {
        let errand = await errandIn(secret(env), sent)
        if (!errand) return signCard(env, { why: LAPSED, status: 400 })
        if (!provider) {
          return awayPage(env, errand, { stage: staged }, { passkey: sent })
        }
        return await oidc.begin(env, provider.name, { app: sent }) ??
          awayPage(env, errand, { stage: staged }, {
            said: oidc.NOT_FINISHED(oidc.PROVIDERS[provider.name].title),
            status: 503,
          })
      },
      // "Continue with Google" or Apple: another provider vouches for an address
      // (oidc.ts), and whoever wears it lands just as a code that opened would
      // land them: the person it already is, or somebody new with a space. A
      // return posted as a form comes back here as a GET (`reposted`). One an
      // app's page began goes back to it (`returned`).
      repostProvider: ({ form: reposted }) => {
        return oidc.reposted(req, reposted)
      },
      beginProvider: async ({ provider }) => {
        let q = field('q') || null
        let back = field('return') || null
        return await oidc.begin(env, provider.name, {
          q: q ?? undefined,
          back: back ?? undefined,
        }) ?? signCard(env, {
          q,
          back,
          why: oidc.NOT_FINISHED(oidc.PROVIDERS[provider.name].title),
          status: 503,
        })
      },
      finishProvider: async ({ provider }) => {
        let { name } = provider
        let said = await oidc.complete(env, name, req)
        let errand = said.app ? await errandIn(secret(env), said.app) : null
        let answer = said.app && !errand
          ? await signCard(env, { why: LAPSED, status: 400 })
          : 'why' in said
          ? errand
            ? awayPage(env, errand, { stage: staged }, {
              said: said.why,
              status: 400,
            })
            : await signCard(env, {
              q: said.q,
              back: said.back,
              why: said.why,
              status: 400,
            })
          : await (async () => {
            let newcomer = await arrivingOn(env, req)
            let session = await sessionStart(req, env)
            let arrived = await arrive(meta(env), said.address, name, {
              name: said.name,
              newcomer,
              session,
              browser: instrumentEid(session.via),
              app: !!errand?.app || !!await appNamed(env, said.q, said.back),
            })
            let landing = proving(arrived, said.address, newcomer)
            return errand
              ? returned(req, env, errand, landing)
              : landed(req, env, landing, said.q ?? '', said.back ?? '')
          })()
        // The return's address carried a code, which a Referer must not hand on.
        let out = quiet(answer)
        out.headers.append('set-cookie', oidc.spent(name))
        return out
      },
      // One click instead of six digits (@yaks/identity/link): the letter's own
      // link, or a standing one somebody was handed. Opening a letter's link
      // spends nothing — a preview fetch would spend it for nobody — so it
      // answers one button that posts the pass back here. The card names the
      // account the press signs in to: a letter's, the address its sealed pass
      // was mailed to, and says when the press also keeps this browser's build
      // there; a standing link's, whose it is.
      viewLink: async () => {
        let t = url.searchParams.get('t') ?? ''
        let pass = await passOf(t, secret(env))
        if (pass?.once) {
          return askLink(t, pass.once.back ?? null, env, pass.once.email, {
            once: true,
            keeps: await building(env, req),
            shop: pass.once.errand?.name ??
              await appNamed(env, pass.once.q, pass.once.back),
          })
        }
        let person = pass?.standing &&
          await whose(pass.standing, links(env.OAUTH_KV, dirOf(env)))
        let row = await addressed(env, person || null)
        let account = row?.email?.address ?? row?.phone?.number
        return account
          ? askLink(t, null, env, account)
          : await followed(req, env, null)
      },
      useLink: async () => {
        return await followed(req, env, await passOf(field('t'), secret(env)))
      },
      // A standing link, minted for whoever is signed in and for nobody else — the
      // reviewer credential an app directory asks for, since it needs no mailbox
      // (T-34351). It grants nothing the request's own cookie does not already
      // carry, a session being the longer-lived credential of the two, and unlike
      // that cookie it can be taken back by name.
      //
      // The cookie is the only credential it takes (`browser`): an agent holding a
      // bearer must not be able to turn API access into a browser session it could
      // mail anywhere, which is the line billing.ts takes for a purchase (C-33033).
      manageLinks: async () => {
        let person = await browser(env, req)
        if (!person) return unauthorized(req, env)
        if (!await addressed(env, person)) {
          return Response.json({
            error: {
              code: 'no_address',
              message:
                'Give your email first: a standing link signs in an account, and this browser has none yet.',
            },
          }, { status: 403 })
        }
        let book = links(env.OAUTH_KV, dirOf(env))
        if (!book) {
          return Response.json({
            error: {
              code: 'no_ledger',
              message: 'a link nothing could revoke is not minted',
            },
          }, { status: 503 })
        }
        let said = field('revoke')
        if (said) {
          return Response.json({ revoked: await revoke(book, person, said) })
        }
        try {
          let { standing, url: link, password } = await stand(
            secret(env),
            book,
            {
              person,
              days: field('days') ? Number(field('days')) : undefined,
              host: apex(env),
            },
          )
          return Response.json({
            url: link,
            password,
            id: standing.id,
            expires: new Date(standing.exp * 1000).toISOString(),
            // Every standing link this person still has, so whoever mints one can
            // see what else is outstanding and revoke it by name.
            links: await book.ids(person),
          })
        } catch (e) {
          let status = refusing(e, { request: `POST ${LINK}` })
          return Response.json({
            error: { code: 'refused', message: (e as Error).message },
          }, { status })
        }
      },
      // The consent page: the sign-in card wearing the client's name, or one
      // button for a browser that is already signed in.
      authorize: async () => {
        let q = url.search.slice(1)
        let ask = await asked(req, env, q)
        if (ask instanceof Response) return ask
        // Consent mints a connector token for the whole account, so it is the
        // browser's to give, never a bearer's (`browser`, T-705).
        // A newcomer is asked to sign in, as a stranger is (`addressed`).
        let person = await browser(env, req)
        let row = await addressed(env, person)
        step(env, 'connector_start', req, { who: addressIn(row ?? undefined) })
        if (!person || !row) {
          return signCard(env, { q, who: await clientName(env, ask) })
        }
        return askAllow(
          row.email?.address ?? shown(row.phone!.number),
          q,
          await clientName(env, ask),
          await consenting(secret(env), person, q),
          env,
          (await shopAsked(env, ask.resource))?.name,
        )
      },
      allow: async () => {
        let person = await browser(env, req)
        let q = field('q')
        if (!person || !await addressed(env, person)) {
          return signCard(env, { q })
        }
        if (!await consented(secret(env), person, q, field('consent'))) {
          return new Response('That consent page has expired. Connect again.', {
            status: 403,
          })
        }
        return allow(req, env, q, person)
      },
    }), () => lost(env))
  }

  let { agents, disconnectAgent, fetch, oauthGrants, services } = oauth
  return {
    agents,
    disconnectAgent,
    fetch,
    oauthGrants,
    services,
    unheld,
    browser,
    secret,
    handoff,
    settle,
    joined,
    textedIn,
    codeCheck,
    appSignInPage,
  }
}
