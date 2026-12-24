import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { connector, kernel, signIn } from './probe.ts'
import { cookieValue } from '@yaks/platform/cookie'
import { verify } from '@yaks/identity/token'

let k = await kernel(), owner = await signIn(k), visitor = await signIn(k)
let post = (
  path: string,
  cookie: string,
  fields: Record<string, string>,
  origin = 'https://yaks.app',
) =>
  k.at(k.host, path, {
    method: 'POST',
    headers: {
      cookie,
      origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(fields),
  })
let minted = await (await post('/login/link', owner.cookie, {})).json()
let link = new URL(minted.url)
let path = link.pathname + link.search, t = link.searchParams.get('t')!
let started = await post('/start', '', { say: 'A private prayer list' })
let guest =
  started.headers.getSetCookie().find((s) => s.startsWith('yak_session='))!
    .split(';')[0]
let person = (await verify(cookieValue(guest)!, k.secret))!.person
let seats = (await k.dir.seats(person)).map((s) => s.space.eid)
let phonePerson = crypto.randomUUID()
await k.dir.stamp({
  entities: [{
    entity: { eid: phonePerson },
    person: {},
    phone: { number: '+12025550123' },
  }],
})
let phoneCookie = `yak_session=${await (await import('@yaks/identity/token'))
  .sign({
    person: phonePerson,
    space: null,
    exp: Math.floor(Date.now() / 1000) + 3600,
  }, k.secret)}`
let phoneLink = new URL(
  (await (await post('/login/link', phoneCookie, {})).json()).url,
)

test('a standing-link confirmation identifies a person whose sign-in is a phone number', async () => {
  let r = await k.at(k.host, phoneLink.pathname + phoneLink.search)
  assertEquals(r.status, 200)
  assertStringIncludes(await r.text(), '+12025550123')
})

test('standing-link GETs show the account, and a cross-origin POST cannot sign in', async () => {
  let card = await k.at(k.host, path, {
    headers: {
      cookie: visitor.cookie,
      origin: 'https://elsewhere.yaks.app',
      'sec-fetch-dest': 'image',
    },
  })
  assertEquals(card.status, 200)
  assertStringIncludes(await card.text(), owner.email)
  assertEquals(
    card.headers.getSetCookie().some((s) => s.startsWith('yak_session=')),
    false,
  )
  assertStringIncludes(
    await connector(k, visitor.cookie).tool('about'),
    visitor.email,
  )
  let refused = await post(
    '/login/link',
    visitor.cookie,
    { t },
    'https://elsewhere.yaks.app',
  )
  assertEquals(refused.status, 403)
})

test('a standing-link confirmation signs in without handing over the newcomer space', async () => {
  let card = await k.at(k.host, path, { headers: { cookie: guest } })
  assertEquals(card.status, 200)
  await card.body?.cancel()
  assertEquals((await k.dir.seats(person)).map((s) => s.space.eid), seats)
  let res = await post('/login/link', guest, { t })
  assertEquals(res.status, 303)
  let cookie = res.headers.getSetCookie().find((s) =>
    s.startsWith('yak_session=')
  )!
  assertEquals(
    (await verify(cookieValue(cookie)!, k.secret))?.person,
    owner.person,
  )
  assertEquals((await k.dir.seats(person)).map((s) => s.space.eid), seats)
  assertEquals(
    (await k.dir.seats(owner.person)).some((s) => seats.includes(s.space.eid)),
    false,
  )
})

// Who a form post to the code box signs in, or null for the card again.
let typing = async (address: string, code: string) => {
  let r = await post('/login/code', '', { address, code })
  await r.body?.cancel()
  let cookie = r.headers.getSetCookie().find((s) =>
    s.startsWith('yak_session=')
  )
  return r.status == 303 && cookie
    ? (await verify(cookieValue(cookie)!, k.secret))?.person ?? null
    : null
}

test("a standing link's password signs its account in from the code box, with no code asked for", async () => {
  assertEquals(minted.password.length, 24)
  assertEquals(await typing(owner.email, minted.password), owner.person)
  assertEquals(
    await typing(owner.email, minted.password.replaceAll('-', ' ')),
    owner.person,
  )
})

test('a password opens only its own account, and dies with its link', async () => {
  let other = await (await post('/login/link', visitor.cookie, {})).json()
  assertEquals(await typing(owner.email, other.password), null)
  assertEquals(await typing(visitor.email, minted.password), null)
  assertEquals(await typing(owner.email, '0000-0000-0000-0000-0000'), null)
  assertEquals(await typing(`nobody-${owner.email}`, minted.password), null)
  await (await post('/login/link', visitor.cookie, { revoke: other.id })).body
    ?.cancel()
  assertEquals(await typing(visitor.email, other.password), null)
})
