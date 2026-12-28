// The cookie's life (session.ts): how long a session lasts, and the renewal
// that makes it slide. `SESSION` is ninety days of NOT signing in — an answer
// to a request whose cookie is past half its life carries a fresh one, so
// activity keeps a session for as long as it goes on and only silence ends it
// (T-35380).
//
// Driven directly rather than through workerd: the renewal is one function
// every answer leaves through (index.ts), and what it does with a cookie is
// the whole of it.
import { aim, type Domain } from '@yaks/platform/routes'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import { COOKIE } from '@yaks/platform/cookie'
import { CUT, seal, sealedOld } from '@yaks/platform/seal'
import { sign, verify } from '@yaks/identity/token'
import { GRANT as VISIT } from '@yaks/platform/routes'
import { granted, granting } from '@yaks/release/app-worker-grant'
import { GRANT, tokenOf } from '@yaks/identity/grants'
import {
  browsing,
  lapsed,
  minted,
  sessionAt,
  signedOut,
  slid,
  whoIs,
} from './session.ts'
import { browserOf, SESSION } from '@yaks/identity/browser-cookie'
import { domainOf } from '@yaks/platform/routes'
import { vouched } from '@yaks/platform/caller'
import { paged } from './page-token.ts'
import { paging } from '@yaks/serving/page-token'
import { instrumentEid } from '@yaks/platform/instrument'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { platform, signedInAs } from './testing.ts'
import { browsers, endAll } from './browser-sessions.ts'
import { gateOf } from './gate.ts'
import { gateway } from '@yaks/serving/gateway'

let SECRET = 'a-probe-secret'
let { env: ENV } = platform(SECRET, { APEX: 'yaks.app' })
let directory = meta(ENV)
let keepPeople = (...eids: string[]) =>
  directory.apply(eids.map((eid) => ({ entity: { eid }, person: {} })), KERNEL)
await keepPeople(
  '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000012',
)
let DAY = 24 * 60 * 60

test('session cookie domains follow the configured hostname trust', () => {
  let req = (host: string) =>
    new Request(`http://${host}/login`, {
      headers: { 'x-yak-host': 'jeff.yaks.app' },
    })
  assertEquals(domainOf(req('localhost'), ENV), '')
  assertEquals(
    domainOf(req('localhost'), { ...ENV, LOCAL_DEV: '1' }),
    'yaks.app',
  )
  assertEquals(
    domainOf(req('yak.workers.dev'), { ...ENV, LOCAL_DEV: '1' }),
    '',
  )
  assertEquals(domainOf(req('customer.example'), ENV), '')
  assertEquals(domainOf(req('yaks.app'), ENV), 'yaks.app')
  let aimed = aim(new Request('https://yak.sh/'), 'yak.sh', {
    space: { slug: 'jeff' },
    app: { slug: 'site' },
  } as Pick<Domain, 'space' | 'app'>, ENV)
  assertEquals(domainOf(aimed, ENV), '')
})

// The cookie a browser sends `days` into a ninety-day session.
let aged = async (
  days: number,
  person = '00000000-0000-4000-8000-000000000011',
) => {
  await keepPeople(person)
  return `${COOKIE}=${await sign(
    {
      person,
      space: null,
      exp: Math.floor(Date.now() / 1000) + SESSION - days * DAY,
    },
    SECRET,
  )}`
}

let asked = (cookie: string) =>
  new Request('https://jeff.yaks.app/recipes/api/query', {
    headers: { cookie },
  })

let value = (set: string) => set.slice(set.indexOf('=') + 1, set.indexOf(';'))
let cookieSet = (response: Response) =>
  response.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}=`)) ??
    null

// The gateway applies renewal after any route answers.
let through = (cookie: string) =>
  gateway(
    new Request('https://yaks.app/', { headers: { cookie } }),
    gateOf(ENV),
    () => Promise.resolve(new Response('ok')),
  )

test('the gateway renews a session past half its life and leaves a young one alone', async () => {
  // Day 46, a day past the half way mark: another ninety days, same person.
  let day46 = await aged(46)
  let renewed = await through(day46)
  let set = cookieSet(renewed) ?? ''
  assertMatch(set, new RegExp(`^${COOKIE}=`))
  assertStringIncludes(set, `Max-Age=${SESSION}`)
  assertStringIncludes(set, 'Domain=yaks.app')
  assert(value(set) != value(day46))
  let claims = await verify(value(set), SECRET)
  assertEquals(claims?.person, '00000000-0000-4000-8000-000000000011')
  assert((claims?.exp ?? 0) - Date.now() / 1000 > SESSION - DAY)
  assertEquals(await renewed.text(), 'ok')

  // Day 30, two thirds of the session still to run: no renewal.
  let young = await through(await aged(30))
  assertEquals(cookieSet(young), null)
  assertEquals(await young.text(), 'ok')
})

// The youngest cookie the old code could have minted; the case is gone once it
// has died (T-37927 deletes it).
let last = CUT + SESSION

test(
  'a cookie sealed before 2c05d0f6 is re-minted on sight, however young',
  async () => {
    let old = await sealedOld(
      {
        person: '00000000-0000-4000-8000-000000000011',
        space: null,
        exp: last,
      },
      SECRET,
    )
    let r = await slid(asked(`${COOKIE}=${old}`), ENV, new Response('ok'))
    let fresh = await verify(value(r.headers.get('set-cookie') ?? ''), SECRET)
    assertEquals(fresh?.person, '00000000-0000-4000-8000-000000000011')
    assertEquals(fresh?.legacy, undefined)
  },
  { skip: Date.now() >= last * 1000 },
)

test('a session ninety days idle renews nothing', async () => {
  // Day 91: the token fails its own expiry, so there is nobody to renew for
  // (identity.ts `asking` reads the same `verify`) and the browser is signed
  // out.
  let r = await through(await aged(91))
  assertEquals(cookieSet(r), null)
  assertEquals(await r.text(), 'ok')
})

test('a renewal never speaks over an answer that sets the cookie itself', async () => {
  // Signing in and the handoff each mint their own (identity.ts `landed`,
  // `handoff`), and a socket has no body to copy.
  let own = `${COOKIE}=their.own; Path=/`
  let signedIn = new Response(null, {
    status: 303,
    headers: { 'set-cookie': own },
  })
  let r = await slid(asked(await aged(46)), ENV, signedIn)
  assertEquals(r.headers.get('set-cookie'), own)
  let socket = new Response(null, { status: 101 })
  assertEquals(await slid(asked(await aged(46)), ENV, socket), socket)
})

test('a token minted for anything else is no session, and renews into none', async () => {
  // The two a stranger can hold (T-37873): the grant an app's worker is handed
  // for every signed-in visitor, and a CLI grant with its prefix taken off.
  // Each names a person and an expiry, and neither is a cookie.
  let exp = Math.floor(Date.now() / 1000) + DAY
  let visit = await granting(SECRET, 'eve/trap', {
    person: '00000000-0000-4000-8000-000000000011',
    role: 'owner',
  })
  let cli = (await tokenOf(
    {
      id: 'a1',
      person: '00000000-0000-4000-8000-000000000011',
      space: null,
      exp,
    },
    SECRET,
  )).slice(GRANT.length)
  for (let t of [visit, cli]) {
    let req = asked(`${COOKIE}=${t}`)
    assertEquals(
      await whoIs(req, ENV, () => Promise.resolve('owner')),
      { person: null, role: null },
    )
    let r = await slid(req, ENV, new Response('ok'))
    assertEquals(r.headers.get('set-cookie'), null)
  }
})

test('a cookie a stranger wrote, and no cookie at all, renew nothing', async () => {
  let forged = await sign(
    {
      person: '00000000-0000-4000-8000-000000000011',
      space: null,
      exp: Math.floor(Date.now() / 1000) + DAY,
    },
    'another-secret',
  )
  let r = await slid(asked(`${COOKIE}=${forged}`), ENV, new Response('ok'))
  assertEquals(r.headers.get('set-cookie'), null)
  let bare = await slid(
    new Request('https://jeff.yaks.app/'),
    ENV,
    new Response('ok'),
  )
  assertEquals(bare.headers.get('set-cookie'), null)
})

let firstBrowser = await browsing(
  asked('theme=dark'),
  ENV,
  async (req) =>
    Response.json(await whoIs(req, ENV, () => Promise.resolve('owner'))),
)
let browserWho = await firstBrowser.json()
let browserToken = value(firstBrowser.headers.get('set-cookie')!)
test('a browser keeps its instrument when it signs in, without claiming a person before it does', async () => {
  let who = browserWho, token = browserToken
  assertEquals(who.person, null)
  assertEquals(who.role, null)
  assert(who.via)
  assertEquals(vouched(who), { 'x-yak-via': who.via })
  let browser = asked(`${COOKIE}=${token}`)
  let set = await minted(
    browser,
    ENV,
    SECRET,
    '00000000-0000-4000-8000-000000000011',
  )
  let claims = await verify(value(set), SECRET)
  assertEquals([claims?.person, claims?.via], [
    '00000000-0000-4000-8000-000000000011',
    who.via,
  ])
  assertEquals(
    (await whoIs(
      asked(`${COOKIE}=${value(set)}`),
      ENV,
      () => Promise.resolve('owner'),
    )).role,
    'owner',
  )
})

test('a browser seal carries an instrument without authenticating a person', async () => {
  assertEquals(await verify(browserToken, SECRET), null)
  assertEquals(
    (await browserOf(asked(`${COOKIE}=${browserToken}`), SECRET))?.via,
    browserWho.via,
  )
})

test('a returning anonymous browser keeps its cookie without renewal', async () => {
  let browser = asked(`${COOKIE}=${browserToken}`)
  let again = await browsing(
    browser,
    ENV,
    () => Promise.resolve(new Response('ok')),
  )
  assertEquals(again.headers.get('set-cookie'), null)
})

// A render's sign-in, served through the door: who it says, the cookie the
// answer sets, and the person its page token says.
let rendering = async (person: string) => {
  let lent = await sign({
    person,
    space: 'garden',
    exp: Math.floor(Date.now() / 1000) + 120,
    render: true,
  }, SECRET)
  let req = asked(`${COOKIE}=${lent}`)
  let served = await browsing(req, ENV, async (req) =>
    Response.json(
      await whoIs(req, ENV, () => Promise.resolve('owner'), 'garden'),
    ))
  let who = await served.json()
  let store = 'garden/flowers'
  let token = await paging(SECRET, store, crypto.randomUUID(), {
    person: who.person,
    exp: who.until,
    via: who.via,
    session: who.session,
    render: who.render,
  })
  return {
    req,
    person: who.person,
    set: served.headers.get('set-cookie'),
    paged: (await paged(token, ENV, store))?.person,
  }
}

test('a sign-in lent to one render serves its person and never becomes a session', async () => {
  let person = '00000000-0000-4000-8000-000000000012'
  let { req, ...seen } = await rendering(person)
  assertEquals(seen, { person, set: null, paged: person })
  let renewed = await slid(req, ENV, new Response('ok'))
  assertEquals(renewed.headers.get('set-cookie'), null)
  assertEquals(await browsers(ENV, person), [])
})

test('a render lent after its person signed out everywhere still serves them', async () => {
  let person = crypto.randomUUID()
  await keepPeople(person)
  await endAll(ENV, person)
  let { req: _, ...seen } = await rendering(person)
  assertEquals(seen, { person, set: null, paged: person })
})

let oldSession = await sign({
  person: '00000000-0000-4000-8000-000000000011',
  space: 'garden',
  exp: Math.floor(Date.now() / 1000) + SESSION,
}, SECRET)
let sessionBrowser = await browsing(
  asked(`${COOKIE}=${oldSession}`),
  ENV,
  async (req) =>
    Response.json(
      await whoIs(req, ENV, () => Promise.resolve('editor'), 'garden'),
    ),
)
let sessionWho = await sessionBrowser.json()
let sessionClaims = await verify(
  value(sessionBrowser.headers.get('set-cookie')!),
  SECRET,
)
test('an existing session gains a browser instrument and keeps its person and standing', async () => {
  let old = oldSession, who = sessionWho, claims = sessionClaims
  assertEquals([who.person, who.role], [
    '00000000-0000-4000-8000-000000000011',
    'editor',
  ])
  assert(who.via)
  assertEquals([claims?.person, claims?.space, instrumentEid(claims!.via!)], [
    '00000000-0000-4000-8000-000000000011',
    'garden',
    who.via,
  ])
  let scoped = asked(`${COOKIE}=${old}`)
  for (let space of [null, 'another-space']) {
    assertEquals(
      (await whoIs(scoped, ENV, () => {
        throw new Error('a session outside its space must not ask for a seat')
      }, space)).person,
      null,
    )
  }
  assertEquals(
    (await verify(old, SECRET))?.person,
    '00000000-0000-4000-8000-000000000011',
  )
  let req = asked(`${COOKIE}=${old}`)
  assertEquals((await browserOf(req, SECRET))?.via, who.via)
  assertEquals(
    (await whoIs(req, ENV, () => Promise.resolve('editor'), 'garden')).via,
    who.via,
  )
})

for (let [index, remember] of [true, true, false].entries()) {
  test(`an existing session ${remember ? 'remembers' : 'withholds'} its browser cookie on visit ${index + 1}`, async () => {
    let req = asked(`${COOKIE}=${oldSession}`), who = sessionWho
    let again = await browsing(req, ENV, async (req) => {
      let caller = await whoIs(
        req,
        ENV,
        () => Promise.resolve('editor'),
        'garden',
      )
      assertEquals([caller.person, caller.role, caller.via], [
        '00000000-0000-4000-8000-000000000011',
        'editor',
        who.via,
      ])
      return Response.json(caller)
    }, remember)
    let set = again.headers.get('set-cookie')
    if (remember) {
      assert(set)
      assertEquals(
        instrumentEid((await verify(value(set), SECRET))!.via!),
        who.via,
      )
    } else assertEquals(set, null)
    await again.body?.cancel()
  })
}

test('signing in keeps an existing session instrument and a different session has its own', async () => {
  let req = asked(`${COOKIE}=${oldSession}`), who = sessionWho
  let replacement = await minted(
    req,
    ENV,
    SECRET,
    '00000000-0000-4000-8000-000000000011',
    'garden',
  )
  assertEquals(
    instrumentEid((await verify(value(replacement), SECRET))!.via!),
    who.via,
  )
  // A minute apart from the fixture's expiry: one second could equal it when
  // the test starts a second after the fixture, minting the same token.
  let other = await sign({
    person: '00000000-0000-4000-8000-000000000011',
    space: 'garden',
    exp: Math.floor(Date.now() / 1000) + SESSION - 60,
  }, SECRET)
  let another = await browserOf(asked(`${COOKIE}=${other}`), SECRET)
  assert(another && another.via != who.via)
})

test('forged and expired browser instruments never become a writer', async () => {
  let exp = Math.floor(Date.now() / 1000) + SESSION
  for (
    let token of [
      await seal('browser', { via: 'forged', exp }, 'another-secret'),
      await seal('browser', { via: 'expired', exp: 1 }, SECRET),
      await seal('visit', { via: 'wrong-use', exp }, SECRET),
    ]
  ) {
    let req = asked(`${COOKIE}=${token}`)
    req.headers.set('x-via', 'claimed')
    req.headers.set('x-yak-via', 'claimed')
    assertEquals(await browserOf(req, SECRET), null)
    await browsing(req, ENV, async (req) => {
      let browser = await browserOf(req, SECRET)
      assert(browser)
      assert(
        !['forged', 'expired', 'wrong-use', 'claimed'].includes(browser.via),
      )
      return new Response('ok')
    })
  }
})

test('a page and worker visit preserve a browser instrument without turning it into a person', async () => {
  let who = {
    person: null,
    role: null,
    via: '00000000-0000-4000-8000-000000000001',
  }
  let token = await granting(SECRET, 'eve/game', who)
  let req = new Request('https://eve.yaks.app/game/api/apply', {
    headers: { [VISIT]: token },
  })
  assertEquals(await granted(req, SECRET, 'eve/game'), who)
  assertEquals(await granted(req, SECRET, 'eve/other'), null)
  let exp = Math.floor(Date.now() / 1000) + SESSION
  let page = await paging(SECRET, 'eve/game', 'game', {
    person: null,
    exp,
    via: who.via,
  })
  assertEquals(await paged(page, ENV, 'eve/game'), {
    person: null,
    exp,
    via: who.via,
  })
  assertEquals(await paged(page, ENV, 'eve/other'), null)
  let old = await paging(SECRET, 'eve/game', 'game', {
    person: '00000000-0000-4000-8000-000000000011',
    exp,
  })
  let oldPage = await paged(old, ENV, 'eve/game')
  assertEquals([oldPage?.person, oldPage?.exp], [
    '00000000-0000-4000-8000-000000000011',
    exp,
  ])
  assert(oldPage?.via)
  assertEquals((await paged(old, ENV, 'eve/game'))?.via, oldPage.via)
  let visit = await granting(SECRET, 'eve/game', {
    person: '00000000-0000-4000-8000-000000000011',
    role: 'owner',
  })
  let back = new Request(req, { headers: { [VISIT]: visit } })
  let oldVisit = await granted(back, SECRET, 'eve/game')
  assertEquals([oldVisit?.person, oldVisit?.role], [
    '00000000-0000-4000-8000-000000000011',
    'owner',
  ])
  assert(oldVisit?.via)
  assertEquals((await granted(back, SECRET, 'eve/game'))?.via, oldVisit.via)
})

test('explicit logout starts a fresh guest instrument while sign-in preserves that instrument', async () => {
  let { signedOut } = await import('./session.ts')
  let signed = await minted(
    asked(`${COOKIE}=${browserToken}`),
    ENV,
    SECRET,
    '00000000-0000-4000-8000-000000000011',
  )
  let before = await browserOf(asked(`${COOKIE}=${value(signed)}`), SECRET)
  let out = await signedOut(asked(`${COOKIE}=${value(signed)}`), ENV, SECRET)
  let guest = await browserOf(asked(`${COOKIE}=${value(out)}`), SECRET)
  assert(before?.via !== guest?.via)
  let next = await minted(
    asked(`${COOKIE}=${value(out)}`),
    ENV,
    SECRET,
    '00000000-0000-4000-8000-000000000012',
  )
  let claims = await verify(value(next), SECRET)
  assertEquals(claims?.via, guest?.via)
  assertEquals(claims?.person, '00000000-0000-4000-8000-000000000012')
  assertEquals(
    (await whoIs(
      asked(`${COOKIE}=${value(signed)}`),
      ENV,
      () => Promise.resolve('owner'),
    )).person,
    null,
  )
})

let credential = async (person = crypto.randomUUID()) => {
  await keepPeople(person)
  let set = await minted(asked(''), ENV, SECRET, person)
  let req = asked(`${COOKIE}=${value(set)}`)
  return { person, req, claims: (await sessionAt(req, ENV))! }
}
let copies = await credential()
let independent = await credential(copies.person)
let pageCopy = await paging(SECRET, 'copies/app', 'app', {
  person: copies.person,
  exp: copies.claims.exp,
  via: copies.claims.via,
  session: copies.claims.session,
})
test('sign-out ends copied cookies and page tokens while another browser keeps working', async () => {
  assertEquals(
    (await paged(pageCopy, ENV, 'copies/app'))?.person,
    copies.person,
  )
  await signedOut(copies.req, ENV, SECRET)
  assertEquals(await sessionAt(copies.req, ENV), null)
  assertEquals(await paged(pageCopy, ENV, 'copies/app'), null)
  assertEquals((await sessionAt(independent.req, ENV))?.person, copies.person)
  assertEquals((await browsers(ENV, copies.person)).length, 1)
  let r = await browsing(
    copies.req,
    ENV,
    async (req) =>
      Response.json(await whoIs(req, ENV, () => Promise.resolve('owner'))),
  )
  assertEquals((await r.json()).person, null)
})

let oldCopy = asked(await aged(46, crypto.randomUUID()))
let oldFresh = await slid(oldCopy, ENV, new Response('ok'))
let renewedCopy = asked(
  `${COOKIE}=${value(oldFresh.headers.get('set-cookie')!)}`,
)
test('renewing a rowless cookie preserves it and ending it also ends the old copy', async () => {
  assert(await sessionAt(oldCopy, ENV))
  assert(await sessionAt(renewedCopy, ENV))
  await signedOut(renewedCopy, ENV, SECRET)
  assertEquals(await sessionAt(oldCopy, ENV), null)
  assertEquals(await sessionAt(renewedCopy, ENV), null)
  let res = await slid(oldCopy, ENV, new Response('ok'))
  assertEquals(res.headers.get('set-cookie'), null)
})

let allOne = await credential(), allTwo = await credential(allOne.person)
let rowless = asked(await aged(1, allOne.person))
test('ending every browser ends each copy, and a missing row never authenticates a new cookie', async () => {
  assert(await sessionAt(rowless, ENV))
  await endAll(ENV, allOne.person)
  assertEquals(await sessionAt(allOne.req, ENV), null)
  assertEquals(await sessionAt(allTwo.req, ENV), null)
  assertEquals(await sessionAt(rowless, ENV), null)
  let missing = await sign(
    { ...allOne.claims, session: crypto.randomUUID() },
    SECRET,
  )
  assertEquals(await sessionAt(asked(`${COOKIE}=${missing}`), ENV), null)
})

let erasing = await credential()
test('account erasure withdraws browser sessions with the other credentials', async () => {
  let { unheld } = await import('./identity.ts')
  await unheld(ENV, erasing.person)
  assertEquals(await sessionAt(erasing.req, ENV), null)
})

test('a session signed out is lost, and says why', async () => {
  let person = crypto.randomUUID()
  await keepPeople(person)
  let cookie = await signedInAs(ENV, person)
  let req = () => new Request('https://yaks.app/', { headers: { cookie } })
  assertEquals(await lapsed(req(), ENV), null)
  await signedOut(req(), ENV, SECRET)
  assertEquals(await lapsed(req(), ENV), { person, why: 'it was signed out' })
})
