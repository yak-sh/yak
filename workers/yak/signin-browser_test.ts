import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { test } from '@yaks/testing'
import { kernel, meta, signIn, unique } from './probe.ts'
import {
  letter,
  letters,
  mailed,
} from '../../packages/cloudflare-mail/testing.ts'
import { browserOf } from '@yaks/identity/browser-cookie'
import {
  mac,
  mint,
  NETWORK_MISSES,
  personLine,
  SENDS,
  spend,
  TRIES,
} from '@yaks/identity/signin'
import { held } from '../../packages/identity/testing.ts'
import { contributed } from '@yaks/identity/attribution'
import { link } from '@yaks/edge'
import type { Bundle } from '@yaks/graph'
import { type Id, idOf } from '@yaks/platform/listing'
import type { Ledger } from '@yaks/platform/directory-types'

let a = crypto.randomUUID(), b = crypto.randomUUID()
let secret = 'browser-code-scope', address = 'browser@example.net'
let expires = new Date(Date.now() + 600_000).toISOString()
let scoped = (browser: string, code: string) => ({
  entity: { eid: crypto.randomUUID() },
  signin: { email: address, browser, code, expires, tries: 0 },
})
let digest = await mac(address, '123456', secret)
let tries = await held([scoped(a, digest), scoped(b, 'another-code')])
let crossing = await held([scoped(a, digest)])
let allowance = await held([])
for (let i = 0; i < SENDS; i++) {
  await mint(allowance.at, secret, address, '', { browser: a })
}

test('a browser’s wrong guesses spend only its own tries', async () => {
  for (let i = 0; i < TRIES; i++) {
    assertEquals(
      await spend(tries.at, secret, address, '654321', { browser: b }),
      null,
    )
  }
  assertEquals((await tries.rows(address)).map((r) => r.signin.tries), [
    0,
    TRIES,
  ])
  assert(await spend(tries.at, secret, address, '123456', { browser: a }))
})

test('an address’s wrong guesses count across browsers, and a browser new to them gets one', async () => {
  let [s1, s2, person] = [0, 1, 2].map(() => crypto.randomUUID())
  let at = await held([
    scoped(s1, 'x'),
    scoped(s2, 'y'),
    scoped(person, digest),
  ])
  let guess = (browser: string, code = '654321') =>
    spend(at.at, secret, address, code, { browser })
  for (let i = 0; i < TRIES; i++) assertEquals(await guess(s1), null)
  assertEquals(await guess(s2), null)
  assertEquals(await guess(s2), null)
  let tried = Object.fromEntries(
    (await at.rows(address)).map((r) => [r.signin.browser, r.signin.tries]),
  )
  assertEquals(tried, { [s1]: TRIES, [s2]: 1, [person]: 0 })
  assert(await guess(person, '123456'))
})

test('a network’s wrong guesses count across every address, and spend no other network’s', async () => {
  let stranger = crypto.randomUUID(), person = crypto.randomUUID()
  let sprayed = Array.from(
    { length: NETWORK_MISSES / 2 + 1 },
    (_, i) => `sprayed${i}@example.net`,
  )
  let at = await held([
    ...sprayed.map((to) => ({
      entity: { eid: crypto.randomUUID() },
      signin: { email: to, browser: stranger, code: 'x', expires, tries: 0 },
    })),
    scoped(person, digest),
  ])
  let guess = (to: string, from: string, browser = stranger, code = '654321') =>
    spend(at.at, secret, to, code, { browser, from })
  for (let i = 0; i < NETWORK_MISSES; i++) {
    assertEquals(await guess(sprayed[i >> 1], 'spray'), null)
  }
  // Spent: the next address is not compared at all.
  assertEquals(await guess(sprayed.at(-1)!, 'spray'), null)
  assertEquals(await at.tries(sprayed.at(-1)!), [0])
  // The person's own network still opens their code.
  assert(await guess(address, 'home', person, '123456'))
})

test('typed codes stay with their browser and emailed links open on another', async () => {
  assertEquals(
    await spend(crossing.at, secret, address, '123456', { browser: b }),
    null,
  )
  assertEquals((await crossing.rows(address))[0].signin.tries, 0)
  assert(
    await spend(crossing.at, secret, address, '123456', {
      via: 'link',
      browser: b,
    }),
  )
})

test('one browser exhausting its letters leaves another browser able to ask', async () => {
  assertEquals(
    await mint(allowance.at, secret, address, '', { browser: a }),
    null,
  )
  assert(await mint(allowance.at, secret, address, '', { browser: b }))
})

let k = await kernel(), email = `${unique('protected-inbox')}@example.net`
let post = (path: string, fields: Record<string, string>, cookie = '') =>
  k.at(k.host, path, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...cookie ? { cookie } : {},
    },
    body: new URLSearchParams(fields),
  })
let ask = async (cookie = '') => {
  let r = await post('/login', { address: email }, cookie)
  await r.body?.cancel()
  await k.deliveries()
  return r.headers.getSetCookie().find((c) => c.startsWith('yak_session='))
    ?.split(';')[0] ?? cookie
}
let victim = await ask(), code = await mailed(k, email)
let attacker = await ask()
for (let i = 1; i < SENDS; i++) await ask(attacker)
let right = letters(k, email).map((l) => /\b(\d{6})\b/.exec(l.subject)![1])
let wrong = Array.from(
  { length: right.length + 1 },
  (_, i) => String(i).padStart(6, '0'),
)
  .find((code) => !right.includes(code))!

test('a stranger cannot exhaust the victim’s asks or burn the victim’s mailed code', async () => {
  for (let i = 0; i < TRIES; i++) {
    let r = await post('/login/code', { address: email, code: wrong }, attacker)
    assertEquals(r.status, 400)
    await r.body?.cancel()
  }
  let before = letters(k, email).length
  await ask(victim)
  assertEquals(letters(k, email).length, before + 1)
  let r = await post('/login/code', { address: email, code }, victim)
  assertEquals(r.status, 303)
  await r.body?.cancel()
  assertEquals(
    (await browserOf(
      new Request(`https://${k.host}/`, { headers: { cookie: victim } }),
      k.secret,
    )) != null,
    true,
  )
})

// A shop, a private app beside it, and two domains: one on the shop and one on
// the whole space holding both.
let shop = crypto.randomUUID(), place = crypto.randomUUID()
let slug = unique('press')
let own = `${slug}.example.com`, whole = `all-${slug}.example.com`
await meta(k).apply([
  {
    entity: { eid: place },
    space: { slug, store: slug },
    space_name_public: {},
    doc: { title: 'The Press' },
  },
  {
    entity: { eid: shop },
    app: { space: place, slug: 'books', access: 'public' },
    former: { slug: 'shelf' },
    doc: { title: 'Bound Books' },
  },
  {
    app: { space: place, slug: 'ledger', access: 'private' },
    doc: { title: 'Secret ledger' },
  },
  ...[[own, shop], [whole, place]].map(([name, serves]) => ({
    hostname: { name, serves, stage: 'active', at: new Date().toISOString() },
  })),
])
let card = async (back: string) => {
  let r = await k.at(k.host, `/login?return=${encodeURIComponent(back)}`)
  let { document } = parseHTML(await r.text())
  let main = document.querySelector('main')!
  return {
    title: main.querySelector('h1')!.textContent,
    sold: main.textContent.includes('building credit'),
  }
}
let coded = async (back: string) => {
  let to = `${unique('buyer')}@example.net`
  let r = await post('/login', { address: to, return: back })
  await r.body?.cancel()
  return await letter(k, to, 'code')
}

test('signing in to an app on its own domain names it, on the card and in the letter', async () => {
  let back = `https://${own}/checkout?book=1`
  assertEquals(await card(back), {
    title: 'Sign in to Bound Books',
    sold: false,
  })
  let sent = await coded(back)
  assertEquals([sent.name, sent.subject.slice(7)], [
    'Bound Books',
    'is your Bound Books sign-in code',
  ])
  let link = new URL(/https:\S+\/login\/link\S+/.exec(sent.body)![0])
  let pressed = await k.at(k.host, link.pathname + link.search)
  assertStringIncludes(await pressed.text(), 'Sign in to Bound Books')
})

test('a space’s address or its domain names an open app, never a private one', async () => {
  for (let host of [whole, `${slug}.${k.host}`]) {
    for (
      let [path, name] of [
        ['/books/', 'Bound Books'],
        ['/shelf/', 'Bound Books'],
        ['/ledger/', 'The Press'],
      ]
    ) {
      assertEquals(await card(`https://${host}${path}`), {
        title: `Sign in to ${name}`,
        sold: false,
      })
    }
  }
  assertEquals(
    (await card(`https://${whole}/`)).title,
    'Sign in to The Press',
  )
})

test('a return to no app keeps the platform’s words', async () => {
  for (
    let back of [
      `https://${slug}.${k.host}/`,
      `https://${k.host}/docs`,
      'https://unknown.example/books/',
    ]
  ) {
    assertEquals(await card(back), { title: 'Sign in or sign up', sold: true })
    let sent = await coded(back)
    assertEquals(sent.subject.slice(7), 'is your yaks.app code')
  }
})

// The first person ever to sign in owns the platform (identity.ts `founding`),
// so a founder signs in first and each buyer is somebody else. A typed code is
// held to the browser that asked for it, so it is typed from that browser.
await signIn(k, `${unique('founder')}@${k.host}`)
let checkout = `https://${own}/checkout?book=1`
let buying = async () => {
  let email = `${unique('reader')}@example.net`
  let asked = await post('/login', { address: email, return: checkout })
  let browser =
    asked.headers.getSetCookie().find((c) => c.startsWith('yak_session='))
      ?.split(';')[0] ?? ''
  await asked.body?.cancel()
  let code = await mailed(k, email)
  return {
    email,
    person: async () => {
      let [found] = await meta(k).query(personLine(email)) as {
        entity: { eid: string }
      }[]
      return found.entity.eid
    },
    typed: () =>
      post(
        '/login/code',
        { address: email, code, return: checkout },
        browser,
      ),
  }
}
let reader = await buying(), returning = await buying()
await (await returning.typed()).body?.cancel()
await k.deliveries()

test('an app sign-in sends the buyer back to the app and mints no space', async () => {
  let inn = await reader.typed()
  let { document } = parseHTML(await inn.text())
  let fields = Object.fromEntries(
    [...document.querySelectorAll('form[action="/login/handoff"] input')]
      .map((i) => [i.getAttribute('name')!, i.getAttribute('value')!]),
  )
  let session = inn.headers.getSetCookie()
    .find((c) => c.startsWith('yak_session='))!.split(';')[0]
  let pressed = await post('/login/handoff', fields, session)
  let to = new URL(pressed.headers.get('location')!)
  let landed = await k.at(to.host, to.pathname + to.search)
  assertEquals(new URL(landed.headers.get('location')!, to).href, checkout)
  assertEquals(await k.dir.seats(await reader.person(), 'owner'), [])
})

test('the same address signing in at yaks.app later gets a space', async () => {
  let later = await signIn(k, returning.email)
  assertEquals(later.person, await returning.person())
  assertEquals((await k.dir.seats(later.person, 'owner')).length, 1)
})

test('a return to an app on a yaks.app address mints no space', async () => {
  let email = `${unique('visitor')}@example.net`
  let back = `https://${slug}.${k.host}/books/`
  let asked = await post('/login', { address: email, return: back })
  let browser = asked.headers.getSetCookie()
    .find((c) => c.startsWith('yak_session='))?.split(';')[0] ?? ''
  await asked.body?.cancel()
  let code = await mailed(k, email)
  let inn = await post(
    '/login/code',
    { address: email, code, return: back },
    browser,
  )
  await inn.body?.cancel()
  assertEquals(inn.headers.get('location'), back)
  let [found] = await meta(k).query(personLine(email)) as {
    entity: { eid: string }
  }[]
  assertEquals(await k.dir.seats(found.entity.eid, 'owner'), [])
})

// A sign-in on a browser, over rows the directory holds of it, and what the
// directory says of that browser once `then` has run.
let owned = async (
  rows: (via: string) => Bundle[],
  then: (at: Ledger, via: string) => Promise<unknown> = async () => {},
) => {
  let via = crypto.randomUUID()
  let at = await held([scoped(via, digest), ...rows(via)])
  let arrived = await spend(at.at, secret, address, '123456', {
    browser: via,
    session: {
      eid: crypto.randomUUID(),
      via,
      until: new Date(Date.now() + 600_000).toISOString(),
      agent: 'Browser',
    },
  })
  await then(at.at as unknown as Ledger, via)
  let [row] = await at.graph.get([via])
  let by = (row?.browser as { by?: Id } | undefined)?.by
  return { person: arrived?.person, by: by && idOf(by) }
}
let app = crypto.randomUUID(), somebody = crypto.randomUUID()
let late = await owned(() => [], (at, via) => contributed(at, via, app))
let early = await owned((via) => [
  { entity: { eid: via }, browser: {} },
  { ...link(via, 'worked', app) },
])
let taken = await owned((via) => [
  { entity: { eid: via }, browser: { by: somebody } },
])

test('a browser first registered after its sign-in is the person’s', () => {
  assert(late.person)
  assertEquals(late.by, late.person)
})

test('a browser registered before its sign-in is the person’s', () => {
  assert(early.person)
  assertEquals(early.by, early.person)
})

test('signing in leaves a browser somebody else holds theirs', () => {
  assert(taken.person)
  assertEquals(taken.by, somebody)
})
