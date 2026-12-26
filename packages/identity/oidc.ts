// Signing in with an account somewhere else, "Continue with Google" or with
// Apple: the OpenID Connect authorization-code flow (@yaks/oauth `client`,
// `identity`) over each provider given as data in PROVIDERS. Nothing here
// knows Google or Apple but their rows.
//
// A sign-in begins at `POST /login/<name>`, or `GET /login/<name>?app=` for a
// person an app's sign-in page sent (signin-page.ts), which sends
// the browser to the provider holding the attempt in a sealed cookie, and
// returns at `/login/<name>/callback`, where the code is exchanged and the id_token read.
// A provider that posts its return as a form (`response_mode: 'form_post'`,
// which Apple requires once an address is asked for) returns by a cross-site
// POST, which no SameSite=Lax cookie rides: neither the attempt's nor the
// browser's own. That POST is answered by sending the browser on to the same
// callback with the posted fields as its query (`reposted`), a top-level GET
// that carries them, so every return is read the one way.
// What comes back is an address the provider verified and any profile name
// it supplied. identity.ts signs in whoever wears the address the way a code that opened would
// (signin.ts `arrive`), so a verified address that already has a person is
// that person, and a new one is somebody new with a space of their own.
//
// Each provider signs in as its own OAuth client, kept in the platform's vault
// under its name (@yaks/connections `registration`, `yak admin client`), apart
// from the client an integration of the same company connects with: revoking
// either leaves the other working. A deploy holding no client for a provider
// offers no button for it.
//
// Only who they are and their address is asked for (Google's `openid email
// profile`, Apple's `name email`), which no provider makes a client verify
// before strangers may use it.
import {
  type Attempt,
  client,
  identity,
  OAuthError,
  type Provider,
  type Tokens,
} from '@yaks/oauth'
import { type Registered, registered } from '@yaks/connections'
import { type Host, url } from '@yaks/platform/host'
import { cookieValue } from '@yaks/platform/cookie'
import { opened, seal } from '@yaks/platform/seal'
import { vaulted, type Vaulting, vaultOf } from '@yaks/connections/vault'
import { caught, observer } from '@yaks/workerd/defects'
import type { SigninProvider } from './signin-rules.ts'
import type { Offered } from './signin-provider.ts'

/** What signing in elsewhere asks of its host: the vault holding each
 * provider's client, the secret an attempt is sealed with, and how a
 * provider's token endpoint is reached. */
export type OidcEnv = Host & Vaulting & {
  SESSION_SECRET?: string
  SIGNIN_FETCH?: typeof fetch
}

/** A provider a person signs in with, as data. */
export type Oidc =
  & Pick<Provider, 'authorize' | 'token' | 'pkce' | 'auth' | 'audience'>
  & {
    /** What the button calls it: "Continue with <title>". */
    title: string
    /** The mark its button wears, as the provider's brand asks: an SVG. */
    logo: string
    /** Each spelling of its issuer an id_token may carry. */
    issuers: string[]
    scopes: string[]
    params?: Record<string, string>
    /** The OAuth client it signs in as, by the name the vault keeps it
     * under. */
    client: string
    /** The error a return carries when the person pressed Cancel, beside
     * OAuth's own `access_denied`. */
    cancelled?: string
    /** The return's field that carries the person's name as JSON,
     * `{"name":{"firstName","lastName"}}`, for a provider whose id_token
     * names nobody (Apple's `user`, sent the first time only). */
    named?: string
  }

export let PROVIDERS: Record<SigninProvider, Oidc> = {
  google: {
    title: 'Google',
    logo:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    scopes: ['openid', 'email', 'profile'],
    // Somebody with two Google accounts picks one rather than being signed
    // in as whichever their browser last used.
    params: { prompt: 'select_account' },
    client: 'google-signin',
  },
  apple: {
    title: 'Apple',
    // The Apple mark in the button's own text color, as Apple's buttons
    // wear it.
    logo:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>',
    authorize: 'https://appleid.apple.com/auth/authorize',
    token: 'https://appleid.apple.com/auth/token',
    issuers: ['https://appleid.apple.com'],
    scopes: ['name', 'email'],
    // Apple posts the return as a form once a name or address is asked for.
    params: { response_mode: 'form_post' },
    // Its token endpoint documents no PKCE, and takes the client's secret in
    // the body, as a JWT the client signs with its key (@yaks/oauth
    // `signedSecret`).
    pkce: false,
    auth: 'post',
    audience: 'https://appleid.apple.com',
    cancelled: 'user_cancelled_authorize',
    named: 'user',
    client: 'apple-signin',
  },
}

/** A provider's name, which is also how a person who used it got in
 * (signin.ts `Via`) and where their name came from: a new provider's name
 * joins `signed_in.via` and `person_name.source` in the directory's
 * vocabulary (@yaks/platform vocab/directory.vocab.json). */
export type Named = SigninProvider

/** Where a sign-in at `name` begins. */
export { beginPath, type Offered } from './signin-provider.ts'

/** Where a sign-in at `name` returns, as registered with the provider. */
export let callbackPath = (name: Named): string => `/login/${name}/callback`

/**
 * The provider a path begins or returns a sign-in at, or null.
 *
 * ```ts
 * import { routed } from '@yaks/identity/oidc'
 * import { assertEquals } from '@std/assert'
 * assertEquals(routed('/login/google'), { name: 'google', at: 'begin' })
 * assertEquals(routed('/login/google/callback'), {
 *   name: 'google',
 *   at: 'callback',
 * })
 * assertEquals(routed('/login/code'), null)
 * assertEquals(routed('/login/toString'), null)
 * ```
 */
export let routed = (
  path: string,
): { name: Named; at: 'begin' | 'callback' } | null => {
  let [, name, back] = /^\/login\/([a-z]+)(\/callback)?$/.exec(path) ?? []
  if (!name || !Object.hasOwn(PROVIDERS, name)) return null
  return { name: name as Named, at: back ? 'callback' : 'begin' }
}

// The client a provider signs in as here, or none: no vault, none kept, or
// a vault that would not answer, which is reported and offers no button.
let clientOf = (env: OidcEnv, name: Named) =>
  vaulted(env)
    ? registered(vaultOf(env), PROVIDERS[name].client).catch((e) => {
      caught(e, { request: 'oidc client', provider: name })
      return undefined
    })
    : Promise.resolve(undefined)

/** Each provider this deploy can sign somebody in with, for the sign-in
 * card's buttons. */
export let offered = async (env: OidcEnv): Promise<Offered[]> => {
  let names = Object.keys(PROVIDERS) as Named[]
  let held = await Promise.all(names.map((name) => clientOf(env, name)))
  return names.filter((_, i) => held[i]).map((name) => {
    let { title, logo } = PROVIDERS[name]
    return { name, title, logo }
  })
}

// The attempt in flight, sealed into a cookie only the callback reads, with
// what the sign-in card carried: an authorize request's query and the page to
// hand them back to, or the errand of the app's page that sent them here
// (signin-page.ts).
let ATTEMPT = 'yak_oidc'
let AGE = 600

type Held = {
  name: Named
  attempt: Attempt & { verifier: string }
  q?: string
  back?: string
  app?: string
}

let flow = (
  env: OidcEnv,
  name: Named,
  registered: Registered,
  kept: Tokens = {},
) =>
  client({ ...PROVIDERS[name], client: registered }, {
    // The grant is read once, here, and kept nowhere: signing in is all it
    // was for.
    store: {
      read: () => Promise.resolve(kept),
      update: (_, fn) => fn(kept),
    },
    key: name,
    redirect: url(env, callbackPath(name)),
    fetch: env.SIGNIN_FETCH,
    observe: observer(),
  })

/** The answer that sends a browser to `name` to sign in, holding the attempt;
 * null when this deploy keeps no client for it. */
export let begin = async (
  env: OidcEnv,
  name: Named,
  carried: { q?: string; back?: string; app?: string },
): Promise<Response | null> => {
  let registered = await clientOf(env, name)
  if (!registered || !env.SESSION_SECRET) return null
  let { url: to, attempt } = await flow(env, name, registered).begin()
  let held: Held = {
    name,
    attempt,
    ...carried.q ? { q: carried.q } : {},
    ...carried.back ? { back: carried.back } : {},
    ...carried.app ? { app: carried.app } : {},
  }
  return new Response(null, {
    status: 303,
    headers: {
      location: to,
      'set-cookie': `${ATTEMPT}=${await seal(
        'oidc',
        held,
        env.SESSION_SECRET,
      )}; Path=${
        callbackPath(name)
      }; Max-Age=${AGE}; Secure; HttpOnly; SameSite=Lax`,
    },
  })
}

/** A return posted as a form, sent on to the same callback as a GET whose
 * query is the form, where the browser's cookies ride with it. */
export let reposted = (req: Request, form: FormData): Response => {
  let to = new URL(req.url)
  for (let [k, v] of form) {
    if (typeof v == 'string') to.searchParams.set(k, v)
  }
  return new Response(null, {
    status: 303,
    headers: { location: to.href, 'referrer-policy': 'no-referrer' },
  })
}

/** The cookie that forgets an attempt once it has come back. */
export let spent = (name: Named): string =>
  `${ATTEMPT}=; Path=${callbackPath(name)}; Max-Age=0; Secure; HttpOnly`

/** What a return from `name` proved: the address it verified and what the
 * card carried, or why it proved nothing, said to the person. */
export type Returned =
  & { q?: string; back?: string; app?: string }
  & ({ address: string; name?: string } | { why: string })

export let NOT_FINISHED = (title: string): string =>
  `The sign-in with ${title} didn't finish. Try again, or get a code by email.`

export let UNVERIFIED = (title: string): string =>
  `${title} hasn't confirmed an email address for that account. ` +
  'Sign in with a code by email instead.'

// The name a return's `named` field says, `{"name":{"firstName","lastName"}}`,
// or none for a field that is missing or says something else.
let nameIn = (field: string | null) => {
  try {
    let { firstName, lastName } = JSON.parse(field ?? '')?.name ?? {}
    let said = [firstName, lastName].filter((p) => typeof p == 'string')
      .join(' ').trim()
    return said || undefined
  } catch {
    return undefined
  }
}

/** Read a return from `name`: the attempt this browser holds, the code
 * exchanged for its tokens, and the address the id_token vouches for. */
export let complete = async (
  env: OidcEnv,
  name: Named,
  req: Request,
): Promise<Returned> => {
  let { title, issuers, cancelled, named } = PROVIDERS[name]
  let sealed = cookieValue(req.headers.get('cookie'), ATTEMPT)
  let held = sealed && env.SESSION_SECRET
    ? await opened<Held>('oidc', sealed, env.SESSION_SECRET)
    : null
  let carried = { q: held?.q, back: held?.back, app: held?.app }
  let registered = await clientOf(env, name)
  if (!held || held.name != name || !registered) {
    return { ...carried, why: NOT_FINISHED(title) }
  }
  let kept: Tokens = {}
  try {
    await flow(env, name, registered, kept).complete(held.attempt, req.url)
    let who = identity(kept, { issuers, audience: registered.id })
    if (!who.email || !who.verified) {
      return { ...carried, why: UNVERIFIED(title) }
    }
    let said = who.name ??
      (named ? nameIn(new URL(req.url).searchParams.get(named)) : undefined)
    return { ...carried, address: who.email, name: said }
  } catch (e) {
    // Somebody pressing Cancel at the provider is no failure of ours.
    let code = e instanceof OAuthError ? e.code : ''
    if (code != 'access_denied' && code != cancelled) {
      caught(e, { request: `GET ${callbackPath(name)}` })
    }
    return { ...carried, why: NOT_FINISHED(title) }
  }
}
