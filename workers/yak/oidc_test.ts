// "Continue with Google" and with Apple end to end, in process: the sign-in
// card's button, the trip to the provider's authorize endpoint, and the
// return, whose code its token endpoint (stood in for at SIGNIN_FETCH)
// answers with an id_token. Apple posts its return as a form.
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { chatPath } from '@yaks/platform/routes'
import { registration } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { platform } from './testing.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { COOKIE, cookieValue } from '@yaks/platform/cookie'
import { verify } from '@yaks/identity/token'
import * as identity from './identity.ts'
import * as site from './site.ts'
import {
  type Named,
  NOT_FINISHED,
  PROVIDERS,
  UNVERIFIED,
} from '@yaks/identity/oidc'
import { claims } from '@yaks/oauth'
import { toBase64 } from '@yaks/fp'

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let SECRET = 'an oidc probe secret'
let CLIENT = 'yaks-signin.apps.googleusercontent.com'
let google = PROVIDERS.google
let apple = PROVIDERS.apple

// Apple's client keeps a key it signs its secret with, not a secret.
let pkcs8 = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign'],
).then((k) => crypto.subtle.exportKey('pkcs8', (k as CryptoKeyPair).privateKey))
let CLIENTS = {
  google: { id: CLIENT, secret: 'shh' },
  apple: {
    id: CLIENT,
    key: { id: 'K1', issuer: 'TEAM', pem: toBase64(new Uint8Array(pkcs8)) },
  },
}

let jwt = (claims: object) =>
  `e30.${btoa(JSON.stringify(claims)).replaceAll('=', '')}.sig`

// What Google's id_token says, for an address: verified, for our client.
let said = (email: string, more: object = {}) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT,
  sub: email,
  exp: Math.floor(Date.now() / 1000) + 3600,
  email,
  email_verified: true,
  ...more,
})

// What Apple's says: its issuer, and `email_verified` as a string.
let saidByApple = (email: string, more: object = {}) => ({
  iss: 'https://appleid.apple.com',
  aud: CLIENT,
  sub: email,
  exp: Math.floor(Date.now() / 1000) + 3600,
  email,
  email_verified: 'true',
  ...more,
})

let setup = async (kept = true) => {
  // Each code a provider hands back, and the claims its exchange answers with.
  let codes = new Map<string, object>()
  let exchanged: URLSearchParams[] = []
  let p = platform(SECRET, {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
    SIGNIN_FETCH: (input, init) => {
      assert(Object.values(PROVIDERS).some((p) => p.token == String(input)))
      let form = new URLSearchParams(String(init?.body))
      exchanged.push(form)
      let claims = codes.get(form.get('code')!)
      return Promise.resolve(
        claims
          ? Response.json({ access_token: 'at', id_token: jwt(claims) })
          : Response.json({ error: 'invalid_grant' }, { status: 400 }),
      )
    },
  })
  if (kept) {
    await meta(p.env).apply(
      (Object.keys(CLIENTS) as Named[]).map((name) =>
        registration(PROVIDERS[name].client, CLIENTS[name])
      ),
      KERNEL,
    )
  }
  let at = (path: string, init: RequestInit = {}) =>
    identity.fetch(new Request(`https://yaks.app${path}`, init), p.env)
  let jar = (r: Response) =>
    r.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) =>
      !c.endsWith('=')
    ).join('; ')
  // Press the button, and come back from the provider with a code whose
  // exchange answers `claims`, or with what `back` puts on the return instead.
  let signIn = async (
    claims: object | null,
    back: (state: string) => string = (state) => `code=C&state=${state}`,
    name: Named = 'google',
  ) => {
    let provider = PROVIDERS[name]
    let went = await at(`/login/${name}`, {
      method: 'POST',
      body: new URLSearchParams({ return: '' }),
    })
    assertEquals(went.status, 303)
    let to = new URL(went.headers.get('location')!)
    if (claims) codes.set('C', claims)
    let fields = back(to.searchParams.get('state')!)
    let callback = `/login/${name}/callback`
    // Apple posts the return cross-site, which carries no Lax cookie, and is
    // sent on to the same place as a GET that does.
    let posted = provider.params?.response_mode
      ? await at(callback, {
        method: 'POST',
        body: new URLSearchParams(fields),
      })
      : null
    if (posted) assertEquals(posted.status, 303)
    let again = posted && new URL(posted.headers.get('location')!)
    let r = await at(
      again ? again.pathname + again.search : `${callback}?${fields}`,
      { headers: { cookie: jar(went) } },
    )
    codes.clear()
    return { to, r }
  }
  let people = (email: string) =>
    meta(p.env).query(line`.person&.email.address=${email}&?signed_in&?doc`)
  let whoIs = async (r: Response) =>
    (await verify(cookieValue(jar(r), COOKIE) ?? '', SECRET))?.person
  // The card Site draws for a stranger and its cache keeps.
  let keptCard = async () =>
    (await site.fetch(new Request(site.at(p.env, '/login')), p.env)).text()
  return { at, signIn, people, whoIs, exchanged, keptCard }
}

test('the sign-in card offers Google once its client is kept, and only then', async () => {
  let card = async (kept: boolean) =>
    await (await (await setup(kept)).at('/login')).text()
  let [offered, not] = await Promise.all([card(true), card(false)])
  assertStringIncludes(offered, 'action="/login/google"')
  assertStringIncludes(offered, 'Continue with Google')
  assert(!not.includes('/login/google'))
})

test('the card kept for strangers offers each provider whose client is kept', async () => {
  let [offered, not] = await Promise.all(
    [true, false].map(async (kept) => (await setup(kept)).keptCard()),
  )
  for (let name of Object.keys(CLIENTS)) {
    assertStringIncludes(offered, `action="/login/${name}"`)
    assert(!not.includes(`/login/${name}`))
  }
  assertStringIncludes(not, 'Send me a code')
})

test('the button sends the browser to Google for openid, email and profile alone', async () => {
  let { to } = await (await setup()).signIn(null)
  assertEquals(to.origin + to.pathname, google.authorize)
  assertEquals(
    Object.fromEntries(
      ['client_id', 'redirect_uri', 'scope', 'response_type', 'prompt'].map((
        k,
      ) => [k, to.searchParams.get(k)]),
    ),
    {
      client_id: CLIENT,
      redirect_uri: 'https://yaks.app/login/google/callback',
      scope: 'openid email profile',
      response_type: 'code',
      prompt: 'select_account',
    },
  )
  assertEquals(to.searchParams.get('code_challenge_method'), 'S256')
})

test('a new verified address is somebody new, signed in on their own space', async () => {
  let s = await setup()
  let email = 'new.person@gmail.com'
  let { r } = await s.signIn(
    said('New.Person@gmail.com', { name: 'Nella Person' }),
  )
  assertEquals(r.status, 303)
  let [person] = await s.people(email)
  assertEquals(await s.whoIs(r), person.entity.eid)
  assertEquals(person.doc, { title: 'Nella Person' })
  assertEquals((person.signed_in as { via: string }).via, 'google')
  assert((person.signed_in as { first?: string }).first)
  // Their own space's chat, made for them in the write that signed them in.
  assertEquals(
    r.headers.get('location'),
    `https://yaks.app${chatPath('new-person')}`,
  )
  assertEquals(r.headers.get('referrer-policy'), 'no-referrer')
  // The exchange spent the code with the verifier and our client's secret.
  let [form] = s.exchanged
  assertEquals(form.get('grant_type'), 'authorization_code')
  assert(form.get('code_verifier'))
})

test('an address that already has a person signs in as them, never a second', async () => {
  let s = await setup()
  let email = 'ada@example.com'
  let first = await s.signIn(said(email))
  assertEquals((await s.people(email))[0].doc, { title: 'ada' })
  let again = await s.signIn(said(email, { name: 'Ada Lewis' }))
  let held = await s.people(email)
  assertEquals(held.length, 1)
  assertEquals(await s.whoIs(again.r), held[0].entity.eid)
  assertEquals(await s.whoIs(first.r), held[0].entity.eid)
  assertEquals(held[0].doc, { title: 'Ada Lewis' })
  await s.signIn(said(email))
  assertEquals((await s.people(email))[0].doc, { title: 'Ada Lewis' })
})

test('a return that proves nothing signs nobody in and says so', async () => {
  let s = await setup()
  let refused = async (
    claims: object | null,
    why: string,
    back?: (state: string) => string,
  ) => {
    let { r } = await s.signIn(claims, back)
    assertEquals(r.status, 400)
    assertStringIncludes(
      parseHTML(await r.text()).document.body.textContent!,
      why.split('.')[0],
    )
    assertEquals(await s.whoIs(r), undefined)
  }
  let email = 'eve@example.com'
  await refused(said(email, { email_verified: false }), UNVERIFIED('Google'))
  await refused(said(email, { aud: 'another' }), NOT_FINISHED('Google'))
  await refused(
    said(email, { iss: 'https://evil.test' }),
    NOT_FINISHED('Google'),
  )
  await refused(
    said(email),
    NOT_FINISHED('Google'),
    () => 'code=C&state=forged',
  )
  await refused(
    null,
    NOT_FINISHED('Google'),
    (state) => `error=access_denied&state=${state}`,
  )
  assertEquals(await s.people(email), [])
})

test('a deploy with no Google client answers the button with the card', async () => {
  let s = await setup(false)
  let r = await s.at('/login/google', { method: 'POST' })
  assertEquals(r.status, 503)
  await r.body?.cancel()
})

test('the button sends the browser to Apple for a name and an address, returned as a form', async () => {
  let s = await setup()
  assertStringIncludes(
    await (await s.at('/login')).text(),
    'Continue with Apple',
  )
  let { to } = await s.signIn(null, undefined, 'apple')
  assertEquals(to.origin + to.pathname, apple.authorize)
  assertEquals(
    Object.fromEntries(
      ['client_id', 'redirect_uri', 'scope', 'response_type', 'response_mode']
        .map((k) => [k, to.searchParams.get(k)]),
    ),
    {
      client_id: CLIENT,
      redirect_uri: 'https://yaks.app/login/apple/callback',
      scope: 'name email',
      response_type: 'code',
      response_mode: 'form_post',
    },
  )
  assertEquals(to.searchParams.get('code_challenge'), null)
})

test('Apple signs somebody new up, named by its first return, with a secret the client signed', async () => {
  let s = await setup()
  let email = 'kim@icloud.com'
  let user = JSON.stringify({ name: { firstName: 'Kim', lastName: 'Lee' } })
  let { r } = await s.signIn(
    saidByApple(email),
    (state) => new URLSearchParams({ code: 'C', state, user }).toString(),
    'apple',
  )
  assertEquals(r.status, 303)
  let [person] = await s.people(email)
  assertEquals(await s.whoIs(r), person.entity.eid)
  assertEquals(person.doc, { title: 'Kim Lee' })
  assertEquals((person.signed_in as { via: string }).via, 'apple')
  let [form] = s.exchanged
  assertEquals(form.get('code_verifier'), null)
  assertEquals(form.get('client_id'), CLIENT)
  let secret = claims(form.get('client_secret')!)
  assertEquals([secret.iss, secret.sub, secret.aud], [
    'TEAM',
    CLIENT,
    'https://appleid.apple.com',
  ])
})

test('an address signed up with Google signs in with Apple as the same person', async () => {
  let s = await setup()
  let email = 'ada@example.com'
  let first = await s.signIn(said(email, { name: 'Ada Lewis' }))
  let then = await s.signIn(saidByApple(email), undefined, 'apple')
  let held = await s.people(email)
  assertEquals(held.length, 1)
  assertEquals(await s.whoIs(first.r), held[0].entity.eid)
  assertEquals(await s.whoIs(then.r), held[0].entity.eid)
  assertEquals(held[0].doc, { title: 'Ada Lewis' })
})

test('pressing Cancel at Apple signs nobody in and says so', async () => {
  let s = await setup()
  let { r } = await s.signIn(
    null,
    (state) => `error=user_cancelled_authorize&state=${state}`,
    'apple',
  )
  assertEquals(r.status, 400)
  assertStringIncludes(
    parseHTML(await r.text()).document.body.textContent!,
    "The sign-in with Apple didn't finish",
  )
  assertEquals(await s.whoIs(r), undefined)
})
