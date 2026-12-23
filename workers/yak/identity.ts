import { ledgerOf } from './visit.ts'
import { newcomerIs, type Row } from '@yaks/platform/directory-row'
import { trashedCredential } from './credential-trash.ts'
import { trashedDomain } from './domain-trash.ts'
import { linked } from './preview-route.ts'
import { mode, reads } from '@yaks/member'
// The identity part (D-32318 §Auth): one sign-in for the whole platform, at
// the apex, and the OAuth 2.1 door agents come through. Two ways in, one
// answer — a person's eid — which every other part reads through `withAuth`
// (asking.ts).
//
// A person proves who they are by receiving mail: `POST /login` mints a
// six-digit code (signin.ts) — up to three an hour for any one address, and
// over that it mints nothing and mails nothing while answering the same card,
// so the ceiling says nothing about the address (T-33020) — and hands it to
// the mail seam (mail.ts); or a text, when the address is a US mobile number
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
// Or they follow a LINK (link.ts, T-34351). Every code letter carries one that
// spends that same code, so a person reading it on a phone types nothing; and
// `POST /login/link` mints a standing one, which signs its holder in until the
// expiry its minter set. That is the credential an app directory's reviewer is
// given — OpenAI rejects anything behind a mailbox — and it is worth a session
// and no more: it is minted by the account it signs in, from a browser cookie
// that is the longer-lived of the two, and `GET /login/link` lands whoever
// follows it exactly where a spent code lands them.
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
// A third way in is minted from the second: a GRANT (grants.ts, T-34385), the
// short-lived bearer the connector hands a person for their own terminal.
// This door verifies it — it is a sealed value of ours, not the provider's, so
// `asking` opens it (asking.ts) — and it resolves to the same eid the other two do,
// with a life of hours and a row that can be deleted to end it.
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
import { line } from '@yaks/query'
import { claimed } from '@yaks/platform/attribution'
import { apex, type Host, url as hostUrl } from '@yaks/platform/host'
import {
  AuthorizationError,
  type AuthRequest,
  CimdFetchError,
  getOAuthApi,
  type ListOptions,
  type OAuthHelpers,
  OAuthProvider,
} from '@yaks/cloudflare/oauth-provider'
import { cookieValue, opened, seal } from '@yaks/platform/token'
import {
  agentsOf,
  disconnect,
  disconnectAll,
  type Kept,
  replace,
  servicesOf,
} from './connected.ts'
import {
  consented as handoffConsented,
  consenting as handoffConsenting,
  destination,
  HANDOFF,
  handoffTo,
  opener,
  safeNext,
  spender,
} from './handoff.ts'
export { HANDOFF } from './handoff.ts'
import {
  type Directory,
  directory,
  idOf,
  testIs,
  unspaced,
} from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { installVersion } from '@yaks/platform/install-icons'
import {
  type Asked,
  awayPage,
  BEGAN,
  type Errand,
  errandIn,
  type Failed,
  finished,
  LAPSED,
  MISTYPED,
  sendAway,
  shownName,
  signInPage,
} from '@yaks/platform/signin-page'
import { staged } from '@yaks/web/stage'
import { type Book, listing, through } from '@yaks/cloudflare/oauth-provider'
import {
  doomed,
  erase,
  keeping,
  kept,
  naming,
  refused,
  ticketed,
  trashedAccount,
  trashedApp,
  trashSpace,
  went,
} from './erase.ts'
import { type Kind, ticketed as confirmed } from './confirm.ts'
import { heldNumber, trashedNumber } from './numbers.ts'
import { trashedTunnel } from './tunnel-trash.ts'
import { retiredStorage } from './durable-retirement.ts'
import { ledger, revoke as revokeGrants } from './grants.ts'
import {
  links,
  type Once,
  onceLink,
  onceOn,
  opens,
  type Pass,
  passOf,
  revoke,
  stand,
  type Standing,
  typedPassword,
  whose,
} from './link.ts'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { door, joining, taken } from './invite.ts'
import { joinCode } from '@yaks/platform/referral'
import { bounce, letterRows, mailable } from './mail.ts'
import { type Clock, clock, timed } from './timing.ts'
import { apart, elapsed, recall, writing } from '@yaks/workerd/hops'

// What the sign-in card says when no letter can leave: the deploy's operator
// reads which secret is missing, and a visitor reads that nothing is wrong
// with their address.
export let NO_MAIL = 'Sign-in mail is not switched on here yet: this deploy ' +
  'has no MAIL_TOKEN (README, Configuration).'
// Too many codes asked for from one place (@yaks/workerd/rate): about the source, never
// the address, so saying it tells nobody anything about an inbox.
export let TOO_MANY = 'Too many codes have been asked for from here just ' +
  'now. Try again in a minute.'
export let NOT_EMAIL = 'Enter a valid email address.'
// What the card says when the mail provider refused the address itself
// (@yaks/mail `Undeliverable`): the person's to fix, so nobody was told.
export let NO_MAILBOX = 'that address takes no mail. Check it and try again'
// What a page says when the failure is ours: the words of what failed go to
// the tracker, never to a person.
let OUR_FAULT = 'something went wrong on our side'
// An act that stopped partway: our own refusal as it reads, anything else
// said plainly.
let unfinished = (e: unknown) =>
  `That did not finish: ${
    e instanceof CallError ? e.message : `${OUR_FAULT}. Try again.`
  }`
export let NOT_ADDRESS = 'Enter a valid email address or US mobile ' +
  'number. Check it and try again.'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import { CallError } from '@yaks/tools/errors'
import { meta } from './speaks.ts'
import { lost } from './pages.ts'
import {
  acted,
  askAllow,
  askCode,
  askConfirm,
  askDelete,
  askEmail,
  askHandoff,
  askLink,
  deleted,
} from './signin-pages.ts'
import {
  askable,
  chatPath,
  dashboardPath,
  foreign,
  hostOf,
  LOGOUT,
  MANAGE,
  managePath,
  MOUNT,
  OAUTH,
  onZone,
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
import * as passkeys from '@yaks/platform/passkeys'
import { woken } from './build-door.ts'
import { INVITE, LINK, SLUG } from '@yaks/platform/names'
import {
  counted,
  FULL,
  keep,
  oneBuild,
  previewed,
  siteOf,
  START,
  worded,
} from './newcomer.ts'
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
  visitor,
} from '@yaks/platform/signin'
import { system } from '@yaks/fp'
import { textable } from './phones.ts'
import { place, RETRY, source, within } from '@yaks/workerd/rate'
import {
  browserOf,
  browsing,
  type Caller,
  domainOf,
  minted,
  sessionAt,
  sessionStart,
  signedOut,
} from './session.ts'
import type { SessionSeed } from './browser-sessions.ts'
import {
  DASHBOARD,
  INVITE_CODE,
  PENCIL,
  SEARCH,
  WHO,
} from '@yaks/platform/site-nav'
import { versionOf } from '@yaks/platform/running'
import {
  background,
  caught,
  defect,
  failing,
  refusing,
} from '@yaks/workerd/defects'
import { step } from './funnel.ts'
import {
  arrival,
  arrivedOf,
  campaign,
  clientOf,
  type Door,
  referred,
} from '@yaks/platform/platform-arrival'
import { welcomed } from '@yaks/platform/arrivals'
import { Blocked, consentEid, shown } from '@yaks/phone'
import { sendable, Undeliverable } from '@yaks/mail'
import { codeIn, codeOf, credit, linkOf } from '@yaks/platform/referral'
import { inviteAt } from '@yaks/platform/referral-link'
import { qr } from '@yaks/platform/qr'
import { asking, unauthorized, withAuth } from './asking.ts'
import { instrumentEid } from '@yaks/platform/instrument'
import * as oidc from './oidc.ts'

import { endpoints, forUs } from './oauth.ts'
import { type Props, providerOptions } from '@yaks/cloudflare/oauth-provider'
export { unwrapped } from './oauth.ts'

// Who is asking, and how they got in: session.ts's word, beside `Who`. Said
// again here because this door is what mints one, and every caller of it
// reads the type off this module.
export type { Caller }

// The provider's helpers over this env: parsing an authorize request,
// naming a client, writing a grant, unwrapping a token. `opts` is the same
// configuration `fetch` runs, so the two never disagree.
let api = (env: Env) => getOAuthApi<Env>(opts(env), provided(env))

// The person's grants as the directory lists them (grant-rows.ts): read
// through `dir`, so a page's own directory client asks them in its trip.
let book = (dir: Directory): Book => ({
  read: (person) => dir.grants(person),
  write: (entities) => dir.apply({ entities }, KERNEL),
})

// The env the provider is handed: its KV writes each grant's row as it
// writes the grant (grant-rows.ts `through`).
let provided = (env: Env): Env =>
  env.OAUTH_KV
    ? Object.create(env, {
      OAUTH_KV: {
        value: through(env.OAUTH_KV as object, {
          write: (entities) => book(dirOf(env)).write(entities),
        }),
      },
    })
    : env

let NOT_US = 'yaks.app grants access to yaks.app and to no other resource'

// The app whose own MCP door (app-mcp.ts) an authorization names as its one
// resource: the other thing yaks.app grants access to, a token that opens
// that door alone (oauth-provider.ts `unwrapped`).
let doorOf = async (env: Env, resource: string | string[] | undefined) => {
  let named = [resource ?? []].flat()
  if (named.length != 1) return null
  let { appAt } = await import('./app-mcp.ts')
  return await appAt(env, dirOf(env), named[0])
}

/** What a sign-in is for, where it is for one app rather than yaks.app: the
 * name its card and its code's letter say the customer is signing in to, and
 * the app, where one is named. */
type Shop = { name: string; app?: string }

// The shop an authorization asks to use, where it names one app's own door
// rather than yaks.app.
let shopAsked = async (
  env: Env,
  resource: string | string[] | undefined,
): Promise<Shop | undefined> => {
  if (forUs(resource, env)) return undefined
  let shop = await doorOf(env, resource)
  return shop
    ? { name: shop.app.title || shop.app.slug, app: shop.app.eid }
    : undefined
}

// The app at a return address: on a space's address under the apex, or on a
// customer's own domain (handoff.ts `destination`). The app at the path, under
// an address it has left too, else the home app. One strangers may not open is
// named as its space, so a guessed address never says a private app's title.
// A space's address with no app at it is the space's own list of apps, and
// yaks.app's sign-in; a domain on that space is still the space's. Always the
// directory's name, never the request's.
let shopAt = async (env: Env, back: string): Promise<Shop | undefined> => {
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
  return on || served ? { name: space.title || space.slug } : undefined
}

// The app a sign-in is for, where it is for one rather than for yaks.app: the
// shop its authorization names, or the app it returns to (`shopAt`).
let shopFor = async (
  env: Env,
  q: string | null | undefined,
  back: string | null | undefined,
): Promise<Shop | undefined> => {
  if (q) return await shopAsked(env, new URLSearchParams(q).getAll('resource'))
  if (back) return await shopAt(env, back)
}

let appNamed = async (
  env: Env,
  q: string | null | undefined,
  back: string | null | undefined,
) => (await shopFor(env, q, back))?.name

// Every credential the platform gave a person, taken back: their connectors'
// and the box's OAuth grants, the CLI's grants and their standing sign-in
// links. An erased account's token otherwise outlives it (T-144541): a grant
// never expires, and the next call as it wrote the dead row back.
export let unheld = async (
  env: Env,
  person: string,
  { browsers = true } = {},
) => {
  if (browsers) {
    await (await import('./browser-sessions.ts')).endAll(env, person)
  }
  await disconnectAll(grants(env), person)
  let dir = dirOf(env)
  let granted = ledger(env.OAUTH_KV, dir)
  if (granted) await revokeGrants(granted, person, '')
  let standing = links(env.OAUTH_KV, dir)
  if (standing) await revoke(standing, person, '')
}

// Where signing in happens, and the sentence a refusal says about it. A
// refusal is read by a person's agent, so it says a sentence beside its code
// and names where signing in happens — the treatment every other door already
// had, and the one this one missed (C-32607 item 1, apps.ts says). The address
// itself lives in @yaks/platform/routes, with the platform's other addresses, and
// is re-exported here because this is where the doors read it.
export { SAYS, SIGN_IN } from '@yaks/platform/routes'

let redirect = (to: string, set?: string, status = 302) =>
  new Response(null, {
    status,
    headers: { location: to, ...(set ? { 'set-cookie': set } : {}) },
  })

let dirOf = (env: Env) => directory(bound(env.DIRECTORY, dirPart.fetch, env))

// The address on a person's row, which says whom a funnel step is for
// (funnel.ts `step`): null for a row with none, such as a newcomer's.
let addressIn = (row?: Record<string, unknown>) =>
  (row?.email as { address?: string } | undefined)?.address ?? null

// The row of a person somebody can sign in as: one wearing an address or a
// number, else null. A newcomer wears neither, and whoever started their
// build may still hold their browser (identity.ts `begun`), so a door that
// mints a credential reaching past this browser (a standing link, OAuth
// consent) mints none for them: the account is the person their address
// makes them (newcomer.ts `keep`, T-770).
type Addressed = { email?: { address: string }; phone?: { number: string } }

let addressed = async (env: Env, person: string | null) => {
  if (!person) return null
  let [row] = await meta(env).query(
    line`.entity.eid=${person}&.person ?email ?phone`,
  ) as Addressed[]
  return row?.email || row?.phone ? row : null
}

// The provider as connected.ts reads it, each wait on it an `oauth_wait`
// (timing.ts). A person's grants are their directory rows (grant-rows.ts
// `listing`), read through `dir`; theirs and each client are read once a
// request (hops.ts `recall`), so a page can ask them ahead of knowing whether
// it shows them (manage.ts `foresee`), until a grant is revoked. A client
// whose metadata document cannot be fetched just now is unknown, not gone:
// its grants still stand.
let grants = (env: Env, dir = dirOf(env), readOnly = false) => {
  let oauth = api(env)
  let waiting = <T>(work: () => Promise<T>) => elapsed('oauth_wait', work)
  let listed = listing(env.OAUTH_KV, book(dir), (work) => {
    if (readOnly) return
    background(
      apart(work).then(
        () => {},
        (e) => caught(e, { request: 'grants_listed' }),
      ),
    )
  })
  return {
    listUserGrants: (person: string, _?: ListOptions) =>
      recall(
        'oauth',
        `grants ${person}`,
        () => waiting(() => listed(person)),
      ),
    revokeGrant: (id: string, person: string) =>
      writing('oauth', () => waiting(() => oauth.revokeGrant(id, person))),
    lookupClient: (id: string) =>
      recall('oauth', `client ${id}`, () =>
        waiting(async () => {
          try {
            return await oauth.lookupClient(id)
          } catch (error) {
            if (error instanceof CimdFetchError) return undefined
            throw error
          }
        })),
  }
}

export let oauthGrants = (env: Env, person: string, dir?: Directory) =>
  grants(env, dir).listUserGrants(person)

/** The agents a person has connected (connected.ts), read through `dir`
 * when a page holds one, so they come in its trip. */
export let agents = (env: Env, person: string, dir?: Directory) =>
  agentsOf(grants(env, dir), person)

/** Disconnects the agent `agent` of `person` (connected.ts `disconnect`),
 * revoking every grant it stands for. */
export let disconnectAgent = (
  env: Env,
  person: string,
  agent: string,
  dir?: Directory,
) => disconnect(grants(env, dir), person, agent)

/** The outside services holding a grant from this person (connected.ts). */
export let services = (
  env: Env,
  person: string,
  dir?: Directory,
  readOnly = false,
) => servicesOf(grants(env, dir, readOnly), person)

// Who is asking, out of the platform session cookie and nothing else. It is
// deliberately not `withAuth` above, which also answers an agent's bearer:
// the doors that read it belong to the signed-in web surface, and an agent
// that cannot reach them cannot be talked into them (billing.ts `buyer` takes
// the same line for a purchase, C-33033). Every door that mints a credential
// from its caller (`/login`, OAuth consent) reads this, so a bearer narrowed
// to one space, or revoked tomorrow, never becomes a whole account's session.
let browser = async (env: Env, req: Request) => {
  return (await sessionAt(req, env))?.person ?? null
}

// Closing a space (erase.ts, T-33166): `/space/<slug>/delete`, the one door a
// space is ever closed at — so a person, signed in, is the only caller who
// ever reaches it.
//
// Two acts, one door (T-34431). By default it puts the space in the trash:
// nothing is erased, everything remains recoverable, and the owner takes
// it back from the space's own address. `forever` is the other one, and the
// only way to ask for it is a ticket the letter carried, because the kernel
// signs the ticket and nobody else can mint one — so a person who came
// straight off the web is offered the act that can be taken back, and the one
// that cannot is the one their assistant had to be asked for out loud.
//
// The GET only ever draws. A mail client that fetches every link in a letter
// before anyone reads it must not be able to delete a space by doing its job,
// so the act is the POST and the page is what asks for it.
//
// A space that is not this person's answers exactly what a space that does
// not exist answers: a stranger learns nothing about anybody's address here.
//
// The POST is a write, so a page at any other address is refused before it
// gets here (@yaks/platform/routes `guarded`). `SameSite=Lax` is no help with that: every
// space is same-site with the apex, so a form posted from a page in anybody's
// space arrives carrying the cookie (T-37874).
let closing = async (
  req: Request,
  env: Env,
  slug: string,
  form: { confirm: string; token: string },
) => {
  let url = new URL(req.url)
  let person = await browser(env, req)
  // Signed out — which is what an agent is here, having no cookie — they are
  // sent to sign in and handed back to this very page (T-32593). The return
  // address is on our own zone by construction.
  if (!person) {
    return redirect(
      `/login?return=${encodeURIComponent(url.pathname + url.search)}`,
    )
  }
  // Fresh reads, every one: this is the one act that cannot be taken back, so
  // an app made a moment ago must not be missed because a 30-second read cache
  // had not heard of it — its store and its bytes would outlive the space and
  // be inherited by whoever takes the address next (directory.ts fresh,
  // billing.ts reads the same way).
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let space = await dir.space(slug)
  if (!space || (await dir.role(space, person)) != 'owner') return lost(env)
  let d = await doomed(dir, space, person)
  // The letter's ticket, if this visit carries one: minted for this space and
  // this person, and dead after an hour (erase.ts). It stands in for typing
  // the name, because following a link out of a letter that named everything
  // about to go is the deliberate act the typing is there to be — and it is
  // what carries `forever`.
  let held = req.method == 'POST' ? form.token : url.searchParams.get('t') ?? ''
  let ok = held ? await ticketed(held, secret(env)) : null
  let mine = !!ok && ok.space == space.eid && ok.person == person
  let forever = mine && !!ok?.forever && !!space.trashed
  let lines = forever ? naming(d, env) : keeping(d, env)
  let stop = await refused(space, env) ||
    // Already there, and this visit is not the one that erases it: trashing
    // again would change its original trash mark for no reason, so nothing
    // happens and they are told both ways out.
    (space.trashed && !forever
      ? `${slug} is already in the trash. Restore it at https://${slug}.${
        apex(env)
      }/, or ask your ` +
        'assistant to delete it for good'
      : '')
  if (stop) return askDelete({ slug, lines, stop, forever, status: 409 }, env)
  if (req.method != 'POST') {
    return askDelete({
      slug,
      lines,
      forever,
      token: mine ? held : null,
      why: held && !mine
        ? 'That link has expired or was for something else. You can still ' +
          'delete this space by typing its name.'
        : undefined,
    }, env)
  }
  if (!mine && form.confirm.trim() != slug) {
    return askDelete({
      slug,
      lines,
      forever,
      why: `Type ${slug} exactly, and it goes${
        forever ? '' : ' to the trash'
      }.`,
      status: 400,
    }, env)
  }
  try {
    let who = { person, role: 'owner' as const }
    if (!forever) {
      await trashSpace(env, dir, space, who)
      return deleted(kept(d, env), false, env)
    }
    let out = await erase(env, dir, d, who)
    return deleted(went(d, out, env), !out.trashed, env)
  } catch (e) {
    // What could not be finished is said on the page rather than swallowed
    // behind the soft error page: a domain its provider would not give back is
    // the one failure here that costs money, and asking again finishes what
    // did not go (erase.ts holds the order that makes that safe).
    caught(e, { request: 'POST /manage (delete)', space: slug })
    return askDelete({
      slug,
      lines,
      forever,
      why: unfinished(e),
      status: 502,
    }, env)
  }
}

// Every act only a person may confirm, by the name its door carries
// (confirm.ts): one door, and the kinds as data.
let KINDS = Object.fromEntries(
  [
    trashedApp,
    trashedAccount,
    heldNumber,
    trashedNumber,
    trashedDomain,
    trashedCredential,
    retiredStorage,
    trashedTunnel,
  ].map((
    k,
  ) => [k.kind, k as Kind<unknown>]),
)

// `/space/<slug>/confirm/<kind>/<target>`, the only door an act that cannot
// be undone is done at (confirm.ts). The same rules as `closing`: signed in
// on the web as the space's owner, the GET only draws, and the POST acts,
// with the letter's ticket or the target's name typed back. Anyone else is
// answered as if there were no such space.
let confirming = async (
  req: Request,
  env: Env,
  slug: string,
  kind: string,
  target: string,
  form: { confirm: string; token: string },
) => {
  let url = new URL(req.url)
  let person = await browser(env, req)
  if (!person) {
    return redirect(
      `/login?return=${encodeURIComponent(url.pathname + url.search)}`,
    )
  }
  let k = Object.hasOwn(KINDS, kind) ? KINDS[kind] : null
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let space = await dir.space(slug)
  if (!k || !space || (await dir.role(space, person)) != 'owner') {
    return lost(env)
  }
  let t = await k.find(dir, space, target, env, person)
  if (!t) return lost(env)
  let held = req.method == 'POST' ? form.token : url.searchParams.get('t') ?? ''
  let ok = held ? await confirmed(held, secret(env)) : null
  let mine = !!ok && ok.kind == kind && ok.space == space.eid &&
    ok.target == target && ok.person == person
  let at = {
    action: `/space/${slug}/confirm/${kind}/${target}`,
    title: k.title(t),
    reversible: k.reversible,
    until: k.until(t),
    typed: k.typed(t),
    press: k.press(t),
    lines: k.lines(space, t, env),
  }
  let stop = k.stop?.(t)
  if (stop) return askConfirm({ ...at, stop, status: 409 }, env)
  if (req.method != 'POST') {
    return askConfirm({
      ...at,
      token: mine ? held : null,
      why: held && !mine
        ? 'That link has expired or was for something else. You can still ' +
          `do this by typing ${at.typed}.`
        : undefined,
    }, env)
  }
  if (!mine && form.confirm.trim() != at.typed) {
    return askConfirm({
      ...at,
      why: `Type ${at.typed} exactly, and it is done.`,
      status: 400,
    }, env)
  }
  try {
    let who = { person, role: 'owner' as const }
    return acted(await k.act(env, dir, space, t, who), env)
  } catch (e) {
    caught(e, { request: `POST /space/confirm/${kind}`, space: slug })
    return askConfirm({
      ...at,
      why: unfinished(e),
      status: 502,
    }, env)
  }
}

// Taking an address: the space wears the slug its owner chose, at any time —
// the same move space_set makes (directory.ts `rename`, D-131924), so the
// apps go with it, the address it leaves redirects until another space takes
// it, and nothing in the bucket moves. Answers the address or a sentence,
// never both; the card renders whichever it gets.
//
// `at` names which space, for the owner block on a space's own page, where
// the answer is the space being looked at rather than whichever one `own()`
// calls theirs (apps.ts `saved`, T-34236). Without it, their own.
export let choose = async (
  env: Env,
  person: string,
  want: string,
  at?: Space,
): Promise<{ address?: string; slug?: string; error?: string }> => {
  let dir = dirOf(env)
  let space = at ?? await dir.own(person)
  if (want == space.slug) {
    return { address: `${want}.${apex(env)}`, slug: want }
  }
  if (!SLUG.test(want)) {
    return {
      error: 'An address is lowercase letters, numbers and dashes, ' +
        'starting with a letter or a number — like dana or dana-notes.',
    }
  }
  if (unspaced(want)) {
    return {
      error: `${want}.${apex(env)} is kept for yaks.app itself. Try another?`,
    }
  }
  if (await dir.space(want)) {
    return { error: `${want}.${apex(env)} is taken. Try another?` }
  }
  try {
    // The title follows the address for a space nobody has named, which is
    // known by the name it answers to (directory.ts `own`); a name somebody
    // gave it stays.
    await dir.rename(space, {
      slug: want,
      title: space.title == space.slug ? want : null,
    }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  } catch {
    // Two people can want one name at once; the unique slug decides, and the
    // loser is told the ordinary thing rather than shown a broken page.
    return { error: `${want}.${apex(env)} is taken. Try another?` }
  }
  return { address: `${want}.${apex(env)}`, slug: want }
}

// The secret signs sessions and keys the code digests. Unset, sign-in cannot
// work at all, and saying so out loud beats a token nobody can verify: the
// throw becomes an exception entity behind the soft page (index.ts).
let secret = (env: Env) => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

// The custom-domain end of the handoff (index.ts routes HANDOFF here on a
// foreign host, before `aimed` would carry it to the app): the person
// authenticated on the platform and arrived with a one-time token bound to this
// host. `opener` (handoff.ts) verifies and spends it; on success we mint this
// hostname's own host-only cookie — `domainOf` answers '' for a foreign host,
// so the cookie sticks to it and no other — and send them on with the token
// stripped from the address and no referrer to carry it off the page. A token
// that fails any check becomes a fresh sign-in on the platform, aimed back at
// where they were, with consent asked again before a handoff is issued. So
// does one for a sign-in this host's own page began (`began`) in a browser
// that isn't the one that began it: no press was asked for it on yaks.app.
export let handoff = async (req: Request, env: Env): Promise<Response> => {
  let url = new URL(req.url)
  let to = safeNext(url.searchParams.get('next') ?? '/')
  let hand = await opener(
    url.searchParams.get('t') ?? '',
    secret(env),
    hostOf(req, env),
    spender((bundles) => meta(env).apply(bundles, KERNEL)),
  )
  let at = await dirOf(env).serves(hostOf(req, env))
  let elsewhere = !!hand?.began &&
    cookieValue(req.headers.get('cookie'), BEGAN) != hand.began
  if (!hand || elsewhere || !at || hand.space && hand.space != at.space.eid) {
    return redirect(
      `https://${apex(env)}/login?return=${
        encodeURIComponent(`https://${hostOf(req, env)}${to}`)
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
      at.space.eid,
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
export let settle = async (
  env: Env,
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
let founding = async (env: Env, person: string) => {
  let dir = dirOf(env)
  if (!await dir.memberless()) return
  let platform = () => dir.platform()
  let space = await platform() ??
    await dirPart.seeding(meta(env)).then(platform)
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
  env: Env,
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
  env: Env,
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
let owed = async (env: Env, person: string) => {
  let dir = dirOf(env)
  let [referral, built] = await Promise.all([
    dir.referral(person),
    dir.built(person),
  ])
  if (!referral || !built) return
  let [{ reward }, { plans }] = await Promise.all([
    import('@yaks/platform/referral-reward'),
    import('./payments.ts'),
  ])
  await reward(dir, await plans(env), referral)
}

// Whether the person at an address already has a space of their own, which
// is who the Operator's letter greets as met (signin.ts `GREETING`) and whose
// letter to the sign-up address is no sign-up (inbox.ts `signingUp`).
export let met = async (env: Env, email: string) => {
  let dir = dirOf(env)
  let person = await dir.personAt(canon(email))
  return !!person && (await dir.seats(person, 'owner')).length > 0
}

// A code asked for, kept and sent after the card that says so has been
// answered (T-149702): the card says the same whether or not the address had
// had its letters (signin.ts `asked`), so nothing in it waits on the
// directory's write, and the letter waits on nothing but that write. The
// letter carries the code and the one click that spends it (link.ts): the
// same code said as a link, so it lasts the same ten minutes and dies the
// moment either one is used, and somebody reading it on a phone retypes
// nothing. It is the Operator's, wherever it was asked for, greeting someone
// who has a space as met, and a reply to it signs them up as following the
// link does (signin.ts `codeLetter`). A text goes from the platform's number.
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
  env: Env,
  req: Request,
  o: {
    address: string
    ask: Ask
    from: string
    q: string | null
    back: string | null
    /** asked on an app's own sign-in page: the letter's link lands there, and
     * the code names the app */
    on?: { page: string; shop: string }
  },
) => {
  let { address, ask, on } = o
  let text = texted(address)
  let kept = false
  try {
    // A deploy that cannot post a letter says so in one sentence, the way
    // sell.ts answers for a missing secret, rather than minting a code nobody
    // can receive. Asked here, behind the card, because the sender may be a
    // key of the platform's own (platform-keys.ts), which an isolate's first
    // ask waits seconds to read; and before `lodge`, so the address spends
    // none of its hour's letters (signin.ts sends) on it.
    if (!text && !(await mailable(env))) return { why: NO_MAIL, told: false }
    let session = browserOf(req, env.SESSION_SECRET, env)
    let once = {
      email: address,
      code: ask.code,
      q: o.q || undefined,
      back: o.back || undefined,
    }
    let letters = text ? [] : await Promise.all([
      on
        ? onceOn(secret(env), once, on.page)
        : onceLink(secret(env), once, apex(env)),
      met(env, address).catch((e) => {
        defect(e, { request: 'POST /login (met)' })
        return false
      }),
      on?.shop ?? appNamed(env, o.q, o.back),
    ]).then(([link, greeted, shop]) =>
      letterRows(
        shop
          ? shopLetter(address, ask.code, link, shop)
          : codeLetter(address, ask.code, link, greeted ? 'back' : 'new', env),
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
      ...letter?.signup_source ? { letter: letter.entity.eid } : {},
    }, letters)
    if (!kept) return null
    step(env, 'code_sent', req, { who: address })
    if (text) {
      let { phoneOf } = await import('./phones.ts')
      await (await phoneOf(env)).send({
        to: address,
        text: codeText(
          ask.code,
          on?.shop ?? await appNamed(env, o.q, o.back),
        ),
      })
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
  env: Env,
  req: Request,
  typed: string,
  o: {
    q: string | null
    back: string | null
    on?: { page: string; shop: string }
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
 * Signing up by a letter whose domain vouched for its sender (inbox.ts,
 * D-136811): the same sign-up a code gives, for someone who never opened the
 * page. The person behind the address, found or minted and called what the
 * letter called them, else the front of their address; whoever's invite the
 * letter's words carry, credited; that they came by a letter, for one who had
 * no space yet (arrivals.ts); and their own space, which makes them a sign-up
 * (arrivals.ts `signedUp`).
 */
export let joined = async (
  env: Env,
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

let claimGuest = async (req: Request, env: Env, person: string) =>
  claimed(ledgerOf(env), await browserOf(req, env.SESSION_SECRET, env), person)

// Where a sign-up came from (arrivals.ts `welcomed`): a report rather than a
// sign-up refused, since it is only what the funnel reads.
let arrivedBy = (
  env: Env,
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
 * Signing up by a text to the platform's number (operator-texts.ts,
 * D-136811): the same sign-up, for a number nobody wears, or worn by someone
 * who has no space and agreed to no texts (operator-texts.ts `phonedIn`).
 * The person is minted wearing it where nobody does, with the words they sent
 * kept as their consent to be texted back (`sms_consent`, in one write with them, so no person is left with a
 * number and no consent), whoever's invite those words carry credited, and
 * given their own space.
 */
export let textedIn = async (
  env: Env,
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
// proved, when it proved anything: a code typed or a link followed (link.ts),
// already stamped on the person as their last way in (signin.ts `stamped`),
// and whether it was their first. An already-signed-in browser lands here too
// and names none, because nothing was proved.
type Landing = {
  claim?: boolean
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
   * cookie is held to (none on our own zone) and the app that brought them. */
  here?: { to: string; space: string | null; app: string }
}

// The person is known: the cookie, the space that is theirs, the first-owner
// bootstrap, and wherever they were going.
let landed = async (
  req: Request,
  env: Env,
  {
    person,
    own: home,
    proved,
    session,
    newcomer,
    claim,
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
    ? referred(req) ?? (here ? { from_app: here.app } : null)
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
  // newcomer's handover leaves theirs (newcomer.ts `keep` marks what it hands
  // over theirs only for somebody with no space), else found, marked or
  // minted in one write (directory.ts `own`), once, here, after the handover:
  // somebody owning spaces none marked theirs, or handed a newcomer's.
  let to = back && onZone(back, env)
  // An app's sign-in mints no space (T-9173), and neither does a browser that
  // is signed in already and only being sent on: a person with a space lands
  // on it, and anybody else on their account page (D-523).
  let shop = here
    ? { app: here.app }
    : invited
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
  if (!held && (!session || claim)) {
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
  let land = (space: Pick<Space, 'slug'>) => hostUrl(env, chatPath(space.slug))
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
 * dollars (newcomer.ts `oneBuild`), once the day and their address have builds
 * left (`counted`); past either they meet the sign-in card saying so. Words
 * that are the web address of the site they have now ask for it rebuilt
 * (newcomer.ts `worded`), as the site of the `org` the page's box named, and
 * what is built from it is a private preview until they show the site is
 * theirs (newcomer.ts `previewing`).
 */
let begun = async (
  req: Request,
  env: Env,
  said: string,
  org = '',
  at: { demo?: string; step?: string } = {},
) => {
  let typed = said.trim().slice(0, SAID)
  if (!typed) return redirect(hostUrl(env, '/'), undefined, 303)
  // A step of a home-page demo stepped into (D-462): the demo's app as that
  // step left it, and its conversation through it, which their words go on.
  // A demo that can't be read or copied is reported, and their words are
  // still built, as an idea of their own.
  let failed = (e: unknown) => {
    caught(e, { request: 'POST /start', demo: at.demo, step: at.step })
    return null
  }
  let walk = at.demo && at.step
    ? await import('./stepping.ts')
      .then((m) => m.walkedTo(env, dirOf(env), at.demo!, at.step!))
      .catch(failed)
    : null
  let words = walk ? typed : worded(typed, org)
  let person = await browser(env, req)
  // A cookie outlives a newcomer whose space nobody kept and was erased
  // (erase.ts `vacated`): their browser is a stranger again.
  let [known] = person
    ? await meta(env).query(
      line`.entity.eid=${person}&.person ?email ?phone ?newcomer`,
    )
    : []
  if (!known) person = null
  let set: string | undefined
  if (!person) {
    if (!await counted(env, await visitor(secret(env), source(req)))) {
      return signCard(env, { why: FULL, status: 429 })
    }
    person = crypto.randomUUID()
    let from = arrival(req), came = campaign(from)
    await meta(env).apply([{
      entity: { eid: person },
      person: {},
      arrived: arrivedOf(from, 'box', { req }),
      // A script's newcomer, or an agent's check's, is nobody's
      // (@yaks/platform/bots `testIs`), whatever it goes on to build.
      newcomer: {
        at: new Date().toISOString(),
        campaign: came,
        client: clientOf(req, from),
      },
    }], KERNEL)
    set = await minted(req, env, secret(env), person)
  }
  let space = await settle(env, person)
  if (set) await oneBuild(env, space)
  let site = walk ? '' : siteOf(typed)
  if (site) await previewed(env, space, site)
  let request = crypto.randomUUID()
  let chat = hostUrl(env, chatPath(space.slug, request))
  let { operatorDoor } = await import('./build-door.ts')
  let held = { person, role: 'owner' as const }
  let stepped = walk
    ? await steppedIn(env, space, held, walk).catch(failed)
    : null
  await operatorDoor(env, space, held, 'receive', {
    say: words,
    request: {
      channel: 'chat',
      files: [],
      page: hostUrl(env, chatPath(space.slug)),
      ...site ? { rebuild: true } : {},
      ...stepped ? { stepped } : {},
    },
    options: { id: request },
  })
  // A build by somebody signed in, whose box builds in their own space, is
  // no stranger's (funnel.ts `STEPS`). One by somebody the directory says is
  // nobody's, such as a newcomer an agent's check opened, counts apart
  // whatever their browser says now.
  let row = known as Row | undefined
  step(env, row && !newcomerIs(row) ? 'started_signed_in' : 'started', req, {
    who: addressIn(known),
    test: testIs(row),
  })
  return redirect(chat, set, 303)
}

// A home-page demo stepped into, given `space`: a copy of its app at the
// step's release, and the person's conversation begun with the demo's lines
// through it, where they have none yet (operator.ts `begunWith`). What the
// words' framing says of it (walkthrough.ts `STEPPING`).
let steppedIn = async (
  env: Env,
  space: Space,
  held: { person: string; role: 'owner' },
  walk: Stepping,
) => {
  let [{ call }, { operatorDoor }] = await Promise.all([
    import('./tools.ts'),
    import('./build-door.ts'),
  ])
  let installed = await call(
    { env, dir: dirOf(env), person: held.person },
    'app_install',
    { space: space.slug, name: walk.name, version: walk.version },
  )
  let { begun } = await operatorDoor(env, space, held, 'stepped', {
    lines: walk.lines,
  }) as { begun: boolean }
  return {
    demo: walk.name,
    step: walk.step,
    begun,
    app: `${space.slug}/${installed.value?.app}`,
    outside: walk.outside,
  }
}

type Stepping = NonNullable<
  Awaited<ReturnType<typeof import('./stepping.ts').walkedTo>>
>

// The longest idea the box takes, in characters: a few paragraphs.
let SAID = 4000

/** A code attempt either signs its person in, answering who that is and
 * whether it is their first time, or returns the same closed sign-in card.
 * `newcomer` is who the browser is signed in as (signin.ts `guess`). */
export let codeCheck = async (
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
): Promise<Arrived | Response> =>
  await guess(store, address, digest, {
    newcomer,
    session,
    browser,
    from,
    arrived,
    app,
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
  env: Env,
  req: Request,
  { address, code, q, back, app }: {
    address: string
    code: string
    q: string
    back: string
    app: boolean
  },
  c: Clock,
): Promise<Landing | Response> => {
  let newcomer = await c.time('credentials', () => arrivingOn(env, req))
  let session = await sessionStart(req, env)
  let came = arrival(req)
  let origin = !newcomer && !q && !app && !referred(req)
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
    ))
  return arrived instanceof Response
    ? arrived
    : proving(arrived, address, newcomer)
}

// What a sign-in proved, for the funnel (`landed`): whether it was their
// first, and the address it is for (funnel.ts `step`).
type Proved = { first: boolean; who: string | null; address?: true }

let proving = (
  arrived: Arrived,
  address: string,
  newcomer?: string,
): Landing => ({
  person: arrived.person,
  newcomer,
  own: arrived.own,
  claim: arrived.claim,
  recorded: arrived.recorded,
  session: arrived.session,
  proved: { first: arrived.first, who: canon(address), address: true },
})

// A standing link spends no code, so no guess stamps its person: they are
// read and stamped here (`vouched`).
let stood = async (env: Env, standing: Standing) => {
  let person = await whose(standing, links(env.OAUTH_KV, dirOf(env)))
  return person ? await vouched(env, person) : null
}

// A standing link's password typed after its account's address (link.ts
// `password`): it lands as the link would, and anything else is the card's
// mistyped code again, saying nothing about whether the address has an
// account.
let typedIn = async (env: Env, address: string, typed: string) => {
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
  env: Env,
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

// The number a person wears, for one with no address.
let phoneAt = async (env: Env, person: string) => {
  let [row] = await meta(env).query(line`.entity.eid=${person}`) as {
    phone?: { number: string }
  }[]
  return row?.phone?.number ?? null
}

// What a link to a sign-in says of the address it hands back to.
let previewOf = (env: Env, back: string | null | undefined) =>
  linked(
    env,
    back,
    dirOf(env),
    (space, app) =>
      import('./gallery.ts').then((g) => g.pictureOf(env, space, app)),
  )

// The sign-in card, saying whether a number works on it here (`textable`) and
// naming the app it is for (`appNamed`).
let signCard = async (env: Env, at: Parameters<typeof askEmail>[0] = {}) => {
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
let keyStore = (env: Env): passkeys.Store => ({
  query: (q) => meta(env).query(q),
  apply: (bundles) => meta(env).apply(bundles, KERNEL),
})

// The passkey doors at `path`, or null for a path that is none of them.
let passkeyDoor = async (
  req: Request,
  env: Env,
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
    return new Response('Sign in to add a passkey.', { status: 401 })
  }
  if (path == PASSKEY_ADD_OPTIONS) {
    let dir = dirOf(env)
    let [email, name] = await Promise.all([
      dir.emailAt(person),
      dir.nameAt(person),
    ])
    let called = email ?? await phoneAt(env, person) ?? name ?? 'yaks.app'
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
let arrivingOn = async (env: Env, req: Request) => {
  let person = await browser(env, req)
  if (person && await dirOf(env).newcomer(person)) {
    await unheld(env, person, { browsers: false })
  }
  return person ?? undefined
}

// Whether this browser is a newcomer's with a build, which signing in on it
// hands to the account it proves (newcomer.ts `keep`).
let building = async (env: Env, req: Request) => {
  let person = await browser(env, req)
  let dir = dirOf(env)
  return !!person && await dir.newcomer(person) &&
    (await dir.seats(person, 'owner')).length > 0
}

// A letter's one click spends its code just as the form does, and keeps
// the newcomer's build on the browser that proved the address.
let spent = async (
  env: Env,
  req: Request,
  once: Once,
  app?: boolean,
) => {
  let newcomer = await arrivingOn(env, req)
  let arrived = await spend(meta(env), secret(env), once.email, once.code, {
    session: await sessionStart(req, env),
    newcomer,
    via: 'link',
    app: app ?? !!await appNamed(env, once.q, once.back),
  })
  return arrived && proving(arrived, once.email, newcomer)
}

// A pass followed: it lands where a spent code lands, and one that has been
// spent, revoked or expired is the sign-in card again, still carrying whatever
// the link was going to finish.
let followed = async (req: Request, env: Env, pass: Pass | null) => {
  let once = pass?.once
  let arrived = once
    ? await spent(env, req, once)
    : pass?.standing
    ? await stood(env, pass.standing)
    : null
  if (!arrived) {
    return signCard(env, {
      q: once?.q,
      back: once?.back,
      why: 'The sign-in link expired or was already used. Request a new link?',
      status: 400,
    })
  }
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
  env: Env,
  errand: Errand,
  arrived: Landing,
) => {
  let to = foreign(new URL(errand.to).hostname, env)
    ? await handoffTo(
      secret(env),
      dirOf(env),
      arrived.person,
      errand.to,
      Date.now(),
      env,
      errand.space,
      errand.nonce,
    )
    : errand.to
  if (!to) return lost(env)
  let here = { to, space: null, app: errand.app }
  return quiet(
    await landed(req, env, { ...arrived, here }, '', errand.to),
  )
}

/** An app's own sign-in page (@yaks/platform/signin-page, D-523), wired to
 * this sign-in: the same asks, limits, guesses and landing as yaks.app's
 * card, on the app's host. `mount` is the root the app answers at. */
export let appSignInPage = async (
  req: Request,
  env: Env,
  { space, app, mount }: { space: Space; app: App; mount: string },
): Promise<Response> => {
  let root = shownRoot(req, mount)
  let page = new URL(SIGNIN_PAGE.slice(1), root)
  let name = shownName(space, app, req.headers.has(MOUNT))
  // The app's line is read beside its name, and a stranger kept from the
  // name is kept from the line too.
  let lead = name == (app.title || app.slug)
    ? await meta(env).query(line`.entity.eid=${app.eid}&.app ?signin_page`)
      .then(
        ([row]) => (row as { signin_page?: { lead?: string } })?.signin_page,
        (e) => void caught(e, { request: 'sign-in lead', app: app.eid }),
      )
    : undefined
  // Signed in here, as the app they are going back to reads it: the cookie
  // of a whole account on our zone, or of this space on its own domain.
  let here = (to: string) => ({
    to,
    space: domainOf(req, env) ? null : space.eid,
    app: app.eid,
  })
  let land = async (to: string, arrived: Landing | null, c = clock()) =>
    arrived &&
    quiet(await landed(req, env, { ...arrived, here: here(to) }, '', to, c))
  let icon = `${page.pathname}?icon&v=${installVersion(app)}`
  return signInPage(
    req,
    {
      name,
      lead: lead?.lead,
      icon,
      theme: app.theme,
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
          void caught(e, { request: 'sign-in preview', app: app.eid })
        ),
      note: CODE_NOTE,
      ask: (typed, back) => {
        let c = clock()
        return c.counting(() =>
          askedFor(env, req, typed, {
            q: null,
            back,
            on: { page: page.href, shop: name },
          }, c)
        )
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
            app: true,
          }, c)
          return arrived instanceof Response ? null : await land(to, arrived, c)
        })
      },
      // Only a letter this page's own app asked for: a yaks.app letter's
      // link stays yaks.app's.
      linked: async (t) => {
        let once = (await passOf(t, secret(env)))?.once
        return once && returnOn(page, once.back) ? once : null
      },
      link: async (t, to) => {
        let once = (await passOf(t, secret(env)))?.once
        return once ? land(to, await spent(env, req, once, true)) : null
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
        let path = way == 'passkey'
          ? PASSKEY
          : Object.hasOwn(oidc.PROVIDERS, way)
          ? oidc.beginPath(way as oidc.Named)
          : null
        if (!path) return null
        return await sendAway(env, secret(env), path, {
          name,
          icon: new URL(icon, root).href,
          theme: app.theme,
          page: page.href,
          to,
          space: space.eid,
          app: app.eid,
          nonce: crypto.randomUUID(),
        })
      },
      stage: staged,
    },
  )
}

// The authorize request as the provider reads it, re-parsed from the query
// the browser carried back: `q` is untrusted, and parsing is what validates
// it against the client — registered, or fetched from the metadata document
// its id points at — its redirect URI, and PKCE. A client we cannot even
// name is refused here; one we can is told in its own language. A metadata
// document we cannot fetch is the client's own outage, not ours, so it is
// said plainly rather than thrown into the exception page.
let asked = async (req: Request, env: Env, q: string) => {
  let url = new URL(`/oauth/authorize?${q}`, req.url)
  try {
    let ask = await api(env).parseAuthRequest(new Request(url.href))
    if (forUs(ask.resource, env) || await doorOf(env, ask.resource)) return ask
    throw new AuthorizationError('invalid_target', {
      description: NOT_US,
      redirectUri: ask.redirectUri,
      state: ask.state || undefined,
      issuer: new URL(hostUrl(env, '/')).origin,
    })
  } catch (e) {
    if (e instanceof CimdFetchError) {
      return new Response(
        `Could not read the client metadata document at ${e.metadataUrl}`,
        { status: 400 },
      )
    }
    if (!(e instanceof AuthorizationError)) throw e
    if (!e.redirectUri) return new Response(e.description, { status: 400 })
    let back = new URL(e.redirectUri)
    back.searchParams.set('error', e.code)
    back.searchParams.set('error_description', e.description)
    if (e.state) back.searchParams.set('state', e.state)
    if (e.issuer) back.searchParams.set('iss', e.issuer)
    return redirect(back.href)
  }
}

/** A person's consent to an authorize request: the grant written, and where
 * the client's code is sent. The grant this replaces stays until the client
 * exchanges the new grant's code (`tokenExchangeCallback` below, connected.ts
 * `replace`), so a sign-in abandoned at the client leaves the old one working
 * (T-121901). The grant keeps the name its client gave itself (connected.ts
 * `Kept`), so listing the person's agents reads no registration. */
export let consent = (
  oauth: Pick<OAuthHelpers, 'completeAuthorization'>,
  ask: AuthRequest,
  person: string,
  client?: string,
) =>
  oauth.completeAuthorization({
    request: ask,
    userId: person,
    metadata: (client ? { client } : {}) satisfies Kept,
    scope: ask.scope,
    props: { person } satisfies Props,
    revokeExistingGrants: false,
  })

// Consent granted: the grant is written and the browser is sent home to the
// client with its code.
let allow = async (req: Request, env: Env, q: string, person: string) => {
  let ask = await asked(req, env, q)
  if (ask instanceof Response) return ask
  let client = await grants(env).lookupClient(ask.clientId)
  let { redirectTo } = await consent(api(env), ask, person, client?.clientName)
  step(env, 'connector_granted', req, {
    who: await dirOf(env).emailAt(person),
  })
  return redirect(redirectTo)
}

// The consent form's own token: this person, this authorize request, the next
// hour, sealed for nothing but this (lib/token.ts). The Allow button is the
// one form here that grants a stranger a year of access, so it does not rest
// on the origin check alone: a POST that did not come from the page drawn for
// this person and this request is refused (T-37874).
let CONSENT = 60 * 60

type Consent = { person: string; q: string; exp: number }

let consenting = (secret: string, person: string, q: string) =>
  seal(
    'consent',
    {
      person,
      q,
      exp: Math.floor(Date.now() / 1000) + CONSENT,
    } satisfies Consent,
    secret,
  )

let consented = async (
  secret: string,
  person: string,
  q: string,
  token: string,
) => {
  let c = token ? await opened<Consent>('consent', token, secret) : null
  return !!c && c.person == person && c.q == q &&
    typeof c.exp == 'number' && c.exp * 1000 > Date.now()
}

// Where somebody signing in for the first time came from (arrivals.ts): by
// an app, naming it, when the sign-in is for one (`shopFor`); by an
// assistant's connector when an authorize request rides along, naming the
// client as it registered; by an invitation's link when it names an inviter;
// else by the sign-in page. A newcomer kept on this browser came by the box,
// which already says so.
let cameIn = async (
  req: Request,
  env: Env,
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

// The name a person sees on the consent card: what the client called itself
// when it registered, or its bare id, and beside it the host the authorization
// is sent to. The name is the client's own choice, so anybody can register as
// "Claude"; the host of its redirect is the one thing on the card it cannot
// borrow from somebody else (T-37877).
let clientName = async (env: Env, ask: AuthRequest) =>
  `${
    (await api(env).lookupClient(ask.clientId))?.clientName ?? ask.clientId
  } (${new URL(ask.redirectUri).host})`

// Everything the provider does not own: the sign-in cards and the consent
// page. It is the provider's `defaultHandler`, so it sees a request only
// after /oauth/token, /oauth/register, /oauth/me and the well-known
// documents have had their say.
let ours = async (req: Request, env: Env): Promise<Response> => {
  let url = new URL(req.url)
  let path = url.pathname
  let provider = oidc.routed(path)
  // What an app's page sent somebody here with, to sign in by Google, Apple
  // or a passkey (@yaks/platform/signin-page `sendAway`).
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
  // A POST that carries no form at all is a form with nothing in it: the
  // page below simply asks again, rather than throwing at a stray body.
  let form = req.method == 'POST'
    ? await req.formData().catch(() => new FormData())
    : new FormData()
  let field = (name: string) => String(form.get(name) ?? '')

  // An invitation's one click (invite.ts, T-37880): accepted for the person
  // it names, signed in on this browser, and anybody else shown the press.
  if (path == INVITE && req.method == 'GET') {
    let t = url.searchParams.get('t') ?? ''
    return door(t, env, dirOf(env), await browser(env, req), secret(env))
  }
  // The press: the letter's link proved its address, as a sign-in letter's
  // does (T-162634), so its person is signed in where they land, the app or
  // space it was to. One the link no longer signs in is the click again.
  if (path == INVITE && req.method == 'POST') {
    let t = field('t'), dir = dirOf(env)
    let took = await taken(t, env, dir, secret(env))
    let arrived = took ? await vouched(env, took.person, true) : null
    if (!took || !arrived) {
      return door(t, env, dir, await browser(env, req), secret(env))
    }
    let inviter = took.by ?? undefined
    let as = { ...arrived, inviter, invited: true }
    return quiet(await landed(req, env, as, '', took.link))
  }

  // An invite link (invite.ts `joining`): whoever signs in on it joins.
  if (path.startsWith(`${INVITE}/`)) {
    return joining(
      req,
      joinCode(path),
      env,
      dirOf(env),
      await browser(env, req),
      (at) => signCard(env, at),
    )
  }

  // The custom-domain end of cross-domain sign-in (`handoff`). index.ts sends
  // it here on a foreign host before `aimed` moves the address, so it is the
  // one door this handler answers for a hostname that is not ours.
  if (path == HANDOFF && req.method == 'GET') return handoff(req, env)

  // The connector page is the dashboard's Agents page: links to `/connect`,
  // signed in or not, land there, and the dashboard's own door sends a
  // stranger to sign in first.
  if (path == '/connect' && req.method == 'GET') {
    return redirect(managePath('agents'))
  }

  // Closing a space: a page and a form like the rest of this file, and the
  // only door that destroys anything (index.ts routes `/space/` here).
  let confirm = /^\/space\/([a-z0-9-]+)\/confirm\/([a-z]+)\/([0-9a-f-]{36})$/
    .exec(path)
  if (confirm && (req.method == 'GET' || req.method == 'POST')) {
    return confirming(req, env, confirm[1], confirm[2], confirm[3], {
      confirm: field('confirm'),
      token: field('t'),
    })
  }
  let close = /^\/space\/([a-z0-9-]+)\/delete$/.exec(path)
  if (close && (req.method == 'GET' || req.method == 'POST')) {
    return closing(req, env, close[1], {
      confirm: field('confirm'),
      token: field('t'),
    })
  }

  // Signing out starts fresh guest work; old attribution receipts stay owned.
  // Only a POST, so a link a mail client fetches signs nobody out.
  if (path == LOGOUT && req.method == 'POST' && env.SESSION_SECRET) {
    return redirect(
      hostUrl(env, '/'),
      await signedOut(req, env, env.SESSION_SECRET),
      303,
    )
  }

  // The home page's box (newcomer.ts): the words go to the Operator of the
  // space they build in, and the browser follows them into its chat. A
  // landing page whose box asks for a site says whose (`org`).
  if (path == START && req.method == 'POST' && env.SESSION_SECRET) {
    return await begun(req, env, field('say'), field('org'), {
      demo: field('demo'),
      step: field('step'),
    })
  }

  if (path == SEARCH && (req.method == 'GET' || req.method == 'POST')) {
    return (await import('./jump.ts')).search(
      req,
      env,
      dirOf(env),
      req.method == 'POST' ? form : undefined,
    )
  }

  // The site's navigation learns the Dashboard it opens, and wakes that
  // space's Operator, as soon as the browser's session is known, and draws the pencil for a person who may
  // write the site's pages (site.ts `pencil`). Deploy checks only need the
  // sign-in answer.
  if (path == WHO && req.method == 'GET') {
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
      return await (await import('./site.ts')).pencil(req, env).catch(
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
  }

  // The person's own invite as a QR code a friend scans, which the home
  // page shows a person signed in (@yaks/platform/site-nav `INVITE_CODE`):
  // it opens their invite link, which works for anyone, anywhere, so it
  // needs none of the fine print a code that opens a text does.
  if (path == INVITE_CODE && req.method == 'GET') {
    let person = await browser(env, req)
    if (!person) return new Response(null, { status: 404 })
    let code = await codeOf(dirOf(env), person)
    return new Response(
      qr(linkOf(env, code), 'Your invite code: scan to sign up for yaks.app'),
      {
        headers: {
          'content-type': 'image/svg+xml',
          'cache-control': 'private, max-age=86400',
        },
      },
    )
  }

  // A person's invite link (referral.ts `linkOf`): the sign-in card, saying
  // who invited them and what they get. The code is kept on the browser
  // (arrival.ts), so whichever door it signs up by credits that person
  // (`landed`). A code nobody holds is the plain card, and opens nothing.
  let invite = inviteAt(path)
  if (invite && (req.method == 'GET' || req.method == 'HEAD')) {
    let dir = dirOf(env)
    let inviter = await dir.referrer(invite)
    if (!inviter) return signCard(env)
    if (req.method == 'GET') step(env, 'invite', req, { kept: true })
    return signCard(env, { by: await dir.nameAt(inviter) ?? '' })
  }

  if (path == '/login' && req.method == 'GET') {
    let back = url.searchParams.get('return')
    // Signed in already: skip the email box. `landed` asks for consent on
    // a customer's own hostname, follows our zone and refuses a stranger's
    // return, just as it does after a fresh sign-in. Only the browser's own
    // session counts: `landed` mints a cookie for the whole account, which a
    // bearer narrowed to one space, or revocable, must never become (T-705).
    let person = await browser(env, req)
    if (person) return landed(req, env, { person, held: true }, '', back ?? '')
    return signCard(env, { back })
  }

  if (path == '/login/handoff' && req.method == 'POST') {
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
      return new Response(LAPSED, { status: 403 })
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
  }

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
  if (path == '/login' && req.method == 'POST') {
    let typed = field('address') || field('email')
    let q = field('q') || null
    let back = field('return') || null
    // Each wait a named stage on the answer's `Server-Timing` (timing.ts),
    // with its store hops and waits, as spending the code has: this is the
    // first thing a new person waits on.
    let c = clock()
    return c.counting(async () => {
      let said = await askedFor(env, req, typed, { q, back }, c)
      if ('why' in said) {
        return signCard(env, { q, back, why: said.why, status: said.status })
      }
      let { address, letter } = said
      return timed(askCode({ address, q, back, letter }, env), c)
    })
  }

  if (path == '/login/code' && req.method == 'POST') {
    let address = canon(field('address') || field('email'))
    let q = field('q')
    let back = field('return')
    // Each wait a named stage on the answer's `Server-Timing`, as asking
    // for the code has: this is the second thing a new person waits on.
    let c = clock()
    let typed = typedPassword(field('code'))
    return c.counting(async () => {
      // A standing link's password, in the box a code goes in (link.ts).
      if (typed) {
        let arrived = await c.time('check', () => typedIn(env, address, typed))
        return timed(
          arrived
            ? await landed(req, env, arrived, q, back, c)
            : askCode({ address, q, back, why: MISTYPED, status: 400 }, env),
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
      if (arrived instanceof Response) return timed(arrived, c)
      return timed(await landed(req, env, arrived, q, back, c), c)
    })
  }

  // A passkey (@yaks/platform/passkeys): the sign-in card's button and its
  // address field's autofill sign in whoever holds one, landing them as a
  // letter's link would, and a person signed in adds or removes their own
  // from their Profile.
  if (req.method == 'POST' && path.startsWith(PASSKEY)) {
    let answer = await passkeyDoor(req, env, path, field)
    if (answer) return answer
  }

  // Somebody an app's page sent: off to the provider, or the passkey button.
  if (sent) {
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
  }

  // "Continue with Google" or Apple: another provider vouches for an address
  // (oidc.ts), and whoever wears it lands just as a code that opened would
  // land them: the person it already is, or somebody new with a space. A
  // return posted as a form comes back here as a GET (`reposted`). One an
  // app's page began goes back to it (`returned`).
  if (provider?.at == 'callback' && req.method == 'POST') {
    return oidc.reposted(req, form)
  }
  if (provider?.at == 'begin' && req.method == 'POST') {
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
  }
  if (provider?.at == 'callback' && req.method == 'GET') {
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
          app: !!errand || !!await appNamed(env, said.q, said.back),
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
  }

  // One click instead of six digits (link.ts): the letter's own link, or a
  // standing one somebody was handed. Opening a letter's link spends nothing —
  // a preview fetch would spend it for nobody — so it answers one button that
  // posts the pass back here. The card names the account the press signs in
  // to: a letter's, the address its sealed pass was mailed to, and says when
  // the press also keeps this browser's build there; a standing link's, whose
  // it is.
  if (path == LINK && req.method == 'GET') {
    let t = url.searchParams.get('t') ?? ''
    let pass = await passOf(t, secret(env))
    if (pass?.once) {
      return askLink(t, pass.once.back ?? null, env, pass.once.email, {
        once: true,
        keeps: await building(env, req),
        shop: await appNamed(env, pass.once.q, pass.once.back),
      })
    }
    let person = pass?.standing &&
      await whose(pass.standing, links(env.OAUTH_KV, dirOf(env)))
    let row = await addressed(env, person || null)
    let account = row?.email?.address ?? row?.phone?.number
    return account
      ? askLink(t, null, env, account)
      : await followed(req, env, null)
  }
  if (path == LINK && req.method == 'POST' && field('t')) {
    return await followed(req, env, await passOf(field('t'), secret(env)))
  }

  // A standing link, minted for whoever is signed in and for nobody else — the
  // reviewer credential an app directory asks for, since it needs no mailbox
  // (T-34351). It grants nothing the request's own cookie does not already
  // carry, a session being the longer-lived credential of the two, and unlike
  // that cookie it can be taken back by name.
  //
  // The cookie is the only credential it takes (`browser`): an agent holding a
  // bearer must not be able to turn API access into a browser session it could
  // mail anywhere, which is the line billing.ts takes for a purchase (C-33033).
  if (path == LINK && req.method == 'POST') {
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
      let { standing, url: link, password } = await stand(secret(env), book, {
        person,
        days: field('days') ? Number(field('days')) : undefined,
        host: apex(env),
      })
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
  }

  // The consent page: the sign-in card wearing the client's name, or one
  // button for a browser that is already signed in.
  if (path == '/oauth/authorize' && req.method == 'GET') {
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
  }

  if (path == '/oauth/allow' && req.method == 'POST') {
    let person = await browser(env, req)
    let q = field('q')
    if (!person || !await addressed(env, person)) return signCard(env, { q })
    if (!await consented(secret(env), person, q, field('consent'))) {
      return new Response('That consent page has expired. Connect again.', {
        status: 403,
      })
    }
    return allow(req, env, q, person)
  }

  return lost(env)
}

// Identity supplies the HTTP doors and the effect a reauthorization owes.
// A query can unwrap a bearer without loading any of them.
let opts = (env: Env) =>
  providerOptions(endpoints, env, {
    defaultHandler: { fetch: ours },
    apiHandler: {
      fetch: async (req: Request, env: Env) => {
        let who = await withAuth(env, req)
        return who ? Response.json(who) : unauthorized(req, env)
      },
    },
    // A re-authorization replaces the person's older grant for that client only
    // now, when the client holds the new grant (connected.ts `replace`).
    tokenExchangeCallback: async (o) => {
      if (o.grantType == 'authorization_code') {
        await replace(grants(env), o.userId, o.grantId)
      }
    },
  })

// The Worker runtime hands a fetch handler an ExecutionContext; a kernel part
// is given only its request and its env (env.ts). The provider wants one to
// pass along and to hang `props` on, so it gets a plain object — nothing here
// defers work past the response.
let context = () => ({
  props: {},
  waitUntil: () => {},
  passThroughOnException: () => {},
})

// A token request's form, and the client id and secret it presented: in the
// form, or as Basic credentials, which carry the id with them. Null when
// either will not read.
let presented = async (req: Request) => {
  let basic = /^Basic\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')
  try {
    let form = new URLSearchParams(await req.clone().text())
    let named: [string, string | null] = basic
      ? atob(basic[1]).split(':').map(decodeURIComponent) as [string, string]
      : [form.get('client_id') ?? '', form.get('client_secret')]
    return { form, named }
  } catch {
    return null
  }
}

// A secret a public client was never issued, dropped before the provider sees
// it (T-34416). ChatGPT registers itself `token_endpoint_auth_method: none`
// and then puts a `client_secret` in the token request anyway — an empty one
// counts, the provider only asks whether the field is there — and the mismatch
// is refused `invalid_client`, which the person reads as "your yaks.app
// connection has expired, reconnect it".
//
// Accepting it gives up nothing. A public client has no registered secret to
// check the presented one against; what protects its code is PKCE, which is
// unchanged, and the check that just fired only compares two labels. So the
// field is removed and the request goes on as the `none` it always was — and
// only for a client that registered `none`. A client that registered a secret
// method still has to present the right one, which is the check that matters.
//
// Basic is the same mistake said in a header, and it takes the client_id with
// it, so the id moves into the form where the provider reads it next.
let plain = async (req: Request, env: Env): Promise<Request> => {
  if (req.method != 'POST' || new URL(req.url).pathname != OAUTH.token) {
    return req
  }
  // Anything unreadable here is the provider's to refuse, not ours to guess
  // at: a body that will not parse and Basic credentials that are not base64
  // go on untouched and meet the error they have coming.
  let read = await presented(req)
  if (!read) return req
  let { form, named: [id, secret] } = read
  // Nothing to drop unless a secret was offered at all.
  if (!id || secret == null) return req
  let client = await getOAuthApi<Env>(opts(env), env).lookupClient(id)
    .catch((e) => {
      caught(e, { request: 'POST /oauth/token' })
      return null
    })
  if (client?.tokenEndpointAuthMethod != 'none') return req
  form.delete('client_secret')
  form.set('client_id', id)
  let headers = new Headers(req.headers)
  headers.delete('authorization')
  headers.delete('content-length')
  return new Request(req.url, {
    method: 'POST',
    headers,
    body: form.toString(),
  })
}

// A token request naming a resource that is neither this platform (`forUs`)
// nor an app's own door (`doorOf`): the provider would mint a token for it on
// a grant that named none. One naming a door is held to the grant by the
// provider, which refuses a resource its grant did not name, so a grant for
// one app's door never widens into the account.
let elsewhere = async (req: Request, env: Env) => {
  if (req.method != 'POST' || new URL(req.url).pathname != OAUTH.token) {
    return false
  }
  let form = await req.clone().text().then(
    (body) => new URLSearchParams(body),
    () => null,
  )
  let named = form?.getAll('resource')
  return !forUs(named, env) && !await doorOf(env, named)
}

// A provider per request, since its configuration is read from the env: the
// library builds its own implementation per call anyway (`getOAuthApi`), so
// this costs an object, not a connection.
export let fetch = async (req: Request, env: Env): Promise<Response> => {
  // An explicit apex also names the OAuth issuer behind a local proxy.
  if (env.APEX && hostOf(req, env) == apex(env)) {
    let at = new URL(req.url)
    req = new Request(hostUrl(env, at.pathname + at.search), req)
  }
  // Registering a client is the one provider door that writes on a stranger's
  // say-so (a KV row per client), so it is the one held to a rate (@yaks/workerd/rate).
  // The refusal is the RFC 6749 error shape a client already parses.
  if (
    req.method == 'POST' && new URL(req.url).pathname == OAUTH.register &&
    !await within(env.REGISTER_RATE, source(req), failing('rate limit'))
  ) {
    return Response.json({
      error: 'too_many_requests',
      error_description: 'Too many registrations from one place. ' +
        'Try again in a minute.',
    }, { status: 429, headers: { 'retry-after': String(RETRY) } })
  }
  let path = new URL(req.url).pathname
  // Account discovery belongs to the same provider that minted the token.
  // Read the address live: tokens keep their existing format and held grants
  // are neither reissued nor changed. A cookie alone is not a userinfo token.
  if (path == '/oauth/userinfo') {
    let headers = {
      'cache-control': 'private, no-store',
      'access-control-allow-origin': '*',
    }
    if (req.method == 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          'access-control-allow-methods': 'GET, OPTIONS',
          'access-control-allow-headers': 'Authorization',
        },
      })
    }
    if (req.method != 'GET') {
      return new Response(null, {
        status: 405,
        headers: { ...headers, allow: 'GET, OPTIONS' },
      })
    }
    // A token granted for one app's door names its account too: the consent
    // page that granted it already showed the client whose account it was.
    let { who } = await asking(env, req, undefined, undefined, true)
    if (who?.via != 'oauth') {
      let res = unauthorized(req, env)
      return new Response(res.body, {
        status: res.status,
        headers: { ...Object.fromEntries(res.headers), ...headers },
      })
    }
    // A person who signed up with a number has no address: their number is
    // OpenID's `phone_number` claim instead.
    let email = await directory(bound(env.DIRECTORY, dirPart.fetch, env))
      .emailAt(who.person)
    let number = email ? null : await phoneAt(env, who.person)
    if (!email && !number) {
      return Response.json({ error: 'no_account' }, { status: 404, headers })
    }
    return Response.json(
      email
        ? { sub: who.person, email }
        : { sub: who.person, phone_number: number },
      { headers },
    )
  }
  let sent = await plain(req, env)
  if (await elsewhere(sent, env)) {
    return Response.json({
      error: 'invalid_target',
      error_description: NOT_US,
    }, { status: 400, headers: { 'cache-control': 'no-store' } })
  }
  let res = await new OAuthProvider<Env>(opts(env))
    .fetch(sent, provided(env), context() as never)
  // The provider owns all its metadata; add only the account-discovery door
  // it does not offer a configuration field for.
  if (
    path == '/.well-known/oauth-authorization-server' && res.ok &&
    req.method == 'GET'
  ) {
    let metadata = await res.json() as Record<string, unknown>
    let headers = new Headers(res.headers)
    headers.delete('content-length')
    return Response.json({
      ...metadata,
      userinfo_endpoint: hostUrl(env, '/oauth/userinfo'),
    }, { headers })
  }
  return res
}
