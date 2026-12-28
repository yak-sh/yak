// The sign-in code's decisions, at the seam: signin.ts talks to the meta
// store as a graph (meta.ts), so a stub Meta holds the rows and records the
// bundles. What is proved here is what a workerd test cannot reach without
// waiting ten minutes or forging a server-stamped property: a code dies of old
// age, a code dies of too many guesses, a code minted for one address never
// opens another, and an address gets three letters an hour — a window no test
// can sit through, and a count nobody buys back by burning a code.
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertFalse,
  assertMatch,
  assertRejects,
} from '@std/assert'
import {
  called,
  canon,
  codeLetter,
  LIFE,
  mac,
  mayText,
  mint,
  NETWORK_SENDS,
  personOf,
  SENDS,
  spend,
  texted,
  TRIES,
  VISITS,
  WINDOW,
} from '@yaks/identity/signin'
import { visitor } from '@yaks/workerd/rate'
import { chose, nameOf } from './names.ts'
import type { Bundle } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { held as holding } from '../../packages/identity/testing.ts'
import type { Meta } from '@yaks/store/meta'

let n = 0
let row = (
  email: string,
  code: string,
  expires: string,
  tries = 0,
) => ({ entity: { eid: `e${++n}` }, signin: { email, code, expires, tries } })

let door = (rows: unknown[]) => {
  let wrote: Bundle[] = []
  let at: Meta = {
    query: () => Promise.resolve(rows as Bundle[]),
    apply: (bundles) => {
      wrote.push(...bundles)
      // What a mint gets back: the eid the store gave the `$who` the bundle
      // asked for, riding the applied bundle as `$alias` (D-23827).
      return Promise.resolve(
        bundles.map((b) =>
          b.entity.eid == '$who'
            ? { ...b, entity: { eid: 'p1' }, $alias: '$who' }
            : b
        ),
      )
    },
  }
  return { at, wrote }
}

let soon = () => new Date(Date.now() + 60_000).toISOString()
let past = () => new Date(Date.now() - 1).toISOString()

// The rows behind the sign-in rules, read as `ME`'s unless another is named.
let held = async (rows: Bundle[]) => {
  let d = await holding(rows)
  return {
    ...d,
    rows: (address = ME) => d.rows(address),
    tries: () => d.tries(ME),
  }
}

let SECRET = 'a probe secret'
let ME = 'me@yaks.app'
// The mac of the code most tests send, made once: the first one imports the
// secret's key (@yaks/secrets/signed `secretKey`), which every sign-in after reuses.
let CODE = await mac(ME, '123456', SECRET)

// A bundle that buries the entity: a tombstone.
let forgotten = (wrote: Bundle[]) => wrote.some((b) => b.tombstone)

test('the live code opens, and is spent', async () => {
  assertEquals(
    CODE,
    '4b16a8c088351316c93cd7b715ff2bb70e1e34901046eab1b9c6d8d19a952e02',
  )
  let d = await held([row(ME, CODE, soon())])
  let eid = (await spend(d.at, SECRET, ME, '123456'))?.person
  // Buried in the write that took the guess, which signs its person in: one
  // trip, and they are called the front of their address.
  assertEquals(d.trips(), 1)
  assertEquals(await d.rows(), [])
  assertEquals(
    await d.graph.read(line`.entity.eid=${eid!}&?person&?email&?doc`),
    [{
      entity: { eid: eid! },
      person: {},
      email: { address: ME },
      doc: { title: 'me' },
    }],
  )
})

// Who a right code signs in (T-148969), decided in the write that spends it:
// whoever wears the address, named if nobody has; else somebody new, even on
// a newcomer's browser.
let signsIn = async (rows: Bundle[], newcomer?: string) => {
  let d = await held([row(ME, CODE, soon()), ...rows])
  let eid = (await spend(d.at, SECRET, ME, '123456', { newcomer }))?.person
  let [who] = await d.graph.read(
    line`.entity.eid=${eid!}&?doc&?email&?newcomer`,
  )
  return {
    eid,
    title: (who?.doc as { title?: string } | undefined)?.title,
    email: (who?.email as { address?: string } | undefined)?.address,
    trips: d.trips(),
  }
}
let at = { at: '2026-11-07T12:00:00Z' }

test('a right code signs in whoever wears the address, named once', async () => {
  let named = { ...person('Dana'), email: { address: ME } }
  assertEquals(await signsIn([named], 'n1'), {
    eid: 'p1',
    title: 'Dana',
    email: ME,
    trips: 1,
  })
  let unnamed = { ...person(), email: { address: ME } }
  assertEquals((await signsIn([unnamed])).title, 'me')
})

test("a newcomer's browser takes an address new here, and only a newcomer's", async () => {
  let newcomer = { entity: { eid: 'n1' }, person: {}, newcomer: at }
  assertEquals(await signsIn([newcomer], 'n1'), {
    eid: 'n1',
    title: 'me',
    email: ME,
    trips: 1,
  })
  // Somebody with an address of their own is no newcomer: the address gets a
  // person of its own.
  for (
    let address of [
      { email: { address: 'you@yaks.app' } },
      { phone: { number: '+12695550142' } },
    ]
  ) {
    let minted = await signsIn([{ ...newcomer, ...address }], 'n1')
    assert(minted.eid && minted.eid != 'n1')
    assertEquals(minted.email, ME)
  }
})

// The write that signs somebody in stamps them as signed in and says whether
// it was their first time, the funnel's sign-up (T-149011): somebody new, or
// invited and never in, is; whoever got in before is not, and keeps their
// first sign-in's time.
test('a right code says whether it is their first sign-in, in its one trip', async () => {
  let arrive = async (rows: Bundle[], via?: 'link') => {
    let d = await held([row(ME, CODE, soon()), ...rows])
    let arrived = await spend(d.at, SECRET, ME, '123456', { via })
    let [who] = await d.graph.read(
      line`.entity.eid=${arrived!.person}&?signed_in`,
    )
    let { at, ...signed } = who?.signed_in as Record<string, string>
    assert(at)
    return { first: arrived?.first, signed, trips: d.trips(), at }
  }
  let fresh = await arrive([])
  assertEquals(fresh, {
    first: true,
    signed: { via: 'code', first: fresh.at },
    trips: 1,
    at: fresh.at,
  })
  let invited = { ...person(), email: { address: ME } }
  assertEquals((await arrive([invited])).first, true)
  let back = {
    ...invited,
    signed_in: { at: past(), via: 'code', first: '2026-01-01T00:00:00.000Z' },
  }
  let again = await arrive([back], 'link')
  assertEquals(again, {
    first: false,
    signed: { via: 'link', first: '2026-01-01T00:00:00.000Z' },
    trips: 1,
    at: again.at,
  })
})

test('a wrong guess costs a try, not the code', async () => {
  let d = await held([row(ME, CODE, soon())])
  assertFalse(await spend(d.at, SECRET, ME, '654321'))
  assertEquals(d.trips(), 1)
  assertEquals(await d.tries(), [1])
})

test('the last guess burns the code, and leaves its record', async () => {
  let d = await held([row(ME, CODE, soon(), TRIES - 1)])
  assertFalse(await spend(d.at, SECRET, ME, '654321'))
  // The row stays: it is one of the three letters this hour, and burning a
  // code is not how anyone buys a fourth.
  assertEquals(await d.tries(), [TRIES])
  // And it opens nothing now, right digits or not.
  assertFalse(await spend(d.at, SECRET, ME, '123456'))
  assertEquals(await d.tries(), [TRIES])
})

test('an expired code opens nothing, right digits or not', async () => {
  let d = await held([row(ME, CODE, past())])
  assertFalse(await spend(d.at, SECRET, ME, '123456'))
  assertEquals(await d.tries(), [0])
})

// Several codes can stand for one address at once, because the store keeps a
// mac and never the digits: a second ask cannot re-send the first letter's
// code, so the first letter is left working for whoever it reaches late.
test('every standing code opens, and one guess costs them all', async () => {
  let standing = [
    await mac(ME, '111111', SECRET),
    await mac(ME, '222222', SECRET),
  ]
  let both = () => standing.map((code) => row(ME, code, soon()))
  for (let code of ['111111', '222222']) {
    let d = await held(both())
    assert(await spend(d.at, SECRET, ME, code), code)
    assertEquals(await d.rows(), [])
  }
  let d = await held(both())
  assertFalse(await spend(d.at, SECRET, ME, '333333'))
  assertEquals(await d.tries(), [1, 1])
})

// The ceiling. A row outlives its code as the record that a letter went out,
// and `expires` minus LIFE is when that was.
let record = (ago: number) => ({
  entity: { eid: `e${++n}` },
  signin: {
    email: ME,
    code: 'x'.repeat(64),
    expires: new Date(Date.now() - ago + LIFE).toISOString(),
    tries: TRIES,
  },
})

test('three letters an hour to one address, and no more', async () => {
  let under = await held([record(0), record(60_000)])
  assert(await mint(under.at, SECRET, ME))
  assertEquals(under.trips(), 1)
  assertEquals((await under.rows()).length, SENDS)

  let full = await held(Array.from({ length: SENDS }, () => record(60_000)))
  assertEquals(await mint(full.at, SECRET, ME), null)
  assertEquals((await full.rows()).length, SENDS)
  // Asked at once, they still get one letter between them.
  let last = await held([record(0), record(60_000)])
  let codes = await Promise.all(
    Array.from({ length: 5 }, () => mint(last.at, SECRET, ME)),
  )
  assertEquals(codes.filter(Boolean).length, 1)
})

test('the window passes and the address may ask again', async () => {
  let old = Array.from({ length: SENDS }, () => record(WINDOW + 60_000))
  let d = await held(old)
  assert(await mint(d.at, SECRET, ME))
  // Swept in the same write, since nothing else ever sweeps them.
  assertEquals(d.trips(), 1)
  assertEquals((await d.rows()).length, 1)
})

test('signing in clears the count', async () => {
  let d = await held([
    ...Array.from({ length: SENDS - 1 }, () => record(60_000)),
    row(ME, CODE, soon()),
  ])
  assert(await spend(d.at, SECRET, ME, '123456'))
  assertEquals(await d.rows(), [])
})

test('forty guesses at once still get five, and the code dies', async () => {
  let d = await held([row(ME, CODE, soon())])
  let wrong = Array.from({ length: 40 }, (_, i) => String(i).padStart(6, '9'))
  let opened = await Promise.all(wrong.map((c) => spend(d.at, SECRET, ME, c)))
  assertEquals(opened.filter(Boolean), [])
  assertEquals(await d.tries(), [TRIES])
  assertFalse(await spend(d.at, SECRET, ME, '123456'))
})

test('a code belongs to its address', async () => {
  // The address is inside the mac, so the row's own email cannot be edited
  // into someone else's sign-in.
  let d = await held([row('you@yaks.app', CODE, soon())])
  assertFalse(await spend(d.at, SECRET, 'you@yaks.app', '123456'))
  assertFalse(await spend(d.at, SECRET, ME, '123456'))
})

test('no code at all is no sign-in', async () => {
  let d = await held([])
  assertFalse(await spend(d.at, SECRET, ME, '123456'))
  assertEquals(d.trips(), 1)
})

test('only the platform guesses at a code', async () => {
  let d = await held([row(ME, CODE, soon())])
  await assertRejects(
    async () =>
      await d.graph.apply([{
        entity: { eid: '$guess' },
        $guess: { email: ME, code: CODE },
      }]),
    Refused,
  )
  assertEquals(await d.tries(), [0])
})

// What a person is called. An address is never it: the platform's own older
// rows are titled with one (T-32627), so such a title reads as no name — the
// next sign-in asks, and an app's store is written the front of the address
// meanwhile (T-32654).
test('a name, never an address', () => {
  assertEquals(nameOf('Dana', ME), 'Dana')
  assertEquals(nameOf(null, ME), 'me')
  assertEquals(nameOf('', 'Dana@Example.com'), 'dana')
  assertEquals(nameOf(ME, ME), 'me')
  assertEquals(chose(ME), null)
  assertEquals(chose('Dana'), 'Dana')
})

let person = (title?: string) => ({
  entity: { eid: 'p1' },
  person: {},
  ...(title ? { doc: { title } } : {}),
})

let titles = (wrote: Bundle[]) =>
  wrote.map((b) => (b.doc as { title?: string } | undefined)?.title)
    .filter(Boolean)

test('a person nobody has named keeps no title', async () => {
  let d = door([])
  await personOf(d.at, ME)
  assertEquals(titles(d.wrote), [])
})

test('an invitation names someone unnamed, and only them', async () => {
  let fresh = door([])
  await personOf(fresh.at, ME, 'Dana')
  assertEquals(titles(fresh.wrote), ['Dana'])
  // A row wearing the old address-as-title has no name yet, so it takes one.
  let old = door([person(ME)])
  await personOf(old.at, ME, 'Dana')
  assertEquals(titles(old.wrote), ['Dana'])
  // A name they chose is theirs; nobody else's invitation moves it.
  let named = door([person('Dana')])
  await personOf(named.at, ME, 'Someone else')
  assertEquals(named.wrote.length, 0)
})

// A local part may hold `|`, `&`, `=` and `~`, as mail allows; an address is
// one value, never query text that reads someone else's row.
let VICTIM = {
  ...person('Pastor'),
  email: { address: 'pastor@church.example' },
}
let crafted = [
  'x|.entity.eid=p1|y@evil.example',
  'x|.email.address~=pastor|y@evil.example',
  'x|.person|y@evil.example',
  'x&.person|y@evil.example',
]

test('an address that reads as a query signs in nobody else', async () => {
  for (let address of crafted) {
    let d = await held([
      row(address, await mac(address, '123456', SECRET), soon()),
      VICTIM,
    ])
    let eid = (await spend(d.at, SECRET, address, '123456', {}))?.person
    assert(eid && eid != 'p1', address)
    let [who] = await d.graph.read(line`.entity.eid=${eid}&?email`)
    assertEquals((who?.email as { address?: string })?.address, canon(address))
    assertEquals(await personOf(d.at, address), eid, address)
    assert(await personOf(d.at, 'pastor@church.example') == 'p1')
  }
})

// A number is an address too (T-136826): kept in E.164 form under
// `signin{phone}`, and a person found or minted by `phone{number}`.
let NUMBER = '+12695550142'

test('an address is an email or a US mobile number, however it is typed', () => {
  assertEquals(canon(' Me@Yaks.App '), ME)
  assertEquals(canon('(269) 555-0142'), NUMBER)
  assertEquals(canon('269.555.0142'), NUMBER)
  assertEquals(
    ['me@yaks.app', NUMBER, '+447700900123', '555-0142'].map(texted),
    [false, true, false, false],
  )
  // Canada, the Caribbean, premium-rate and toll-free share +1 but are no US
  // mobile number.
  assertEquals(
    ['(416) 555-0142', '(876) 555-0142', '(900) 555-0142', '(888) 555-0142']
      .map(canon).map(texted),
    [false, false, false, false],
  )
  assertEquals([called(ME), called(NUMBER)], ['me', undefined])
})

// What the store was asked, and what a stub answering only those lines holds.
let asking = (rows: (line: string) => unknown[]) => {
  let asked: string[] = []
  let wrote: Bundle[] = []
  let at: Meta = {
    query: (line) => {
      asked.push(line)
      return Promise.resolve(rows(line) as Bundle[])
    },
    apply: (bundles) => {
      wrote.push(...bundles)
      return Promise.resolve(
        bundles.map((b) =>
          b.entity.eid == '$who'
            ? { ...b, entity: { eid: 'p1' }, $alias: '$who' }
            : b
        ),
      )
    },
  }
  return { at, asked, wrote }
}

test('a code for a number is kept under the number, with who asked', async () => {
  let d = await held([])
  let code = await mint(d.at, SECRET, '269-555-0142', 'v1')
  let [{ signin }] = await d.rows(NUMBER)
  assertEquals([signin.phone, signin.email, signin.from], [
    NUMBER,
    undefined,
    'v1',
  ])
  assertEquals(signin.code, await mac(NUMBER, code!, SECRET))
  // A letter keeps its visitor too: letters are counted per visitor.
  await mint(d.at, SECRET, ME, 'v1')
  assertEquals((await d.rows())[0].signin.from, 'v1')
})

test('a number signs in with its code, and a person wears the number', async () => {
  let code = await mac(NUMBER, '123456', SECRET)
  let d = await held([{
    entity: { eid: 'e1' },
    signin: { phone: NUMBER, code, expires: soon(), tries: 0 },
  }])
  let eid = (await spend(d.at, SECRET, '(269) 555-0142', '123456'))?.person
  let [wearing] = await d.graph.read(line`.person&.phone.number=${NUMBER}`)
  assertEquals(wearing?.entity.eid, eid)
  let fresh = asking(() => [])
  assertEquals(await personOf(fresh.at, NUMBER), 'p1')
  assertEquals(fresh.asked, [
    `.person&.phone.number=${NUMBER}&?doc&?person_name&?signed_in`,
  ])
  assertEquals(fresh.wrote, [{
    entity: { eid: '$who' },
    person: {},
    phone: { number: NUMBER },
  }])
})

// Who asks is kept as a mac, so a row names nobody, and the same visitor is
// the same mac.
let visit = (from: string, ago: number, phone = NUMBER) => ({
  entity: { eid: `e${++n}` },
  signin: {
    ...phone ? { phone } : { email: ME },
    from,
    code: 'x'.repeat(64),
    expires: new Date(Date.now() - ago + LIFE).toISOString(),
    tries: 0,
  },
})

test('five texted codes an hour from one visitor, and no more', async () => {
  let me = await visitor(SECRET, '203.0.113.9')
  assertMatch(me, /^[0-9a-f]{64}$/)
  assertEquals(await visitor(SECRET, '203.0.113.9'), me)
  assertEquals(await visitor(SECRET, ''), '')
  // An IPv6 subscriber can hold a whole /48, so it is one visitor.
  let six = await visitor(SECRET, '2001:db8:0:1::7')
  assertEquals(await visitor(SECRET, '2001:DB8:0:ff:abcd::9'), six)
  assertFalse(await visitor(SECRET, '2001:db8:1::7') == six)
  let under = asking(() =>
    Array.from({ length: VISITS - 1 }, () => visit(me, 60_000))
  )
  assert(await mayText(under.at, me))
  assertEquals(under.asked, [`.signin.from=${me}`])
  let full = asking(() =>
    Array.from({ length: VISITS }, () => visit(me, 60_000))
  )
  assertFalse(await mayText(full.at, me))
  // The hour passes, and what fell out of it is swept.
  let old = asking(() =>
    Array.from({ length: VISITS }, () => visit(me, WINDOW + 60_000))
  )
  assert(await mayText(old.at, me))
  assert(forgotten(old.wrote))
  // A request from inside is never counted.
  assert(await mayText(asking(() => []).at, ''))
})

test('a visitor gets NETWORK_SENDS codes nobody spent an hour, at any address', async () => {
  let me = await visitor(SECRET, '203.0.113.9')
  let d = await held(
    Array.from({ length: NETWORK_SENDS - 1 }, () => visit(me, 60_000, '')),
  )
  assert(await mint(d.at, SECRET, 'one@example.net', me))
  assertEquals(await mint(d.at, SECRET, 'two@example.net', me), null)
  // Letters leave the texts' own count alone, and other visitors' counts.
  assert(await mayText(d.at, me))
  assert(await mint(d.at, SECRET, 'two@example.net', 'another'))
})

// The code is what a person opens the letter for, so it leads the letter,
// which is the Operator's and answers to the sign-up address, whose reply
// signs them up (@yaks/operator/operator-letters). Only the greeting knows who is back.
test('a code letter leads with the code, and the Operator invites a reply', () => {
  let link = 'https://yaks.app/login/link?t=x'
  let fresh = codeLetter('dana@example.com', '123456', link)
  let back = codeLetter('dana@example.com', '123456', link, 'back')
  for (let l of [fresh, back]) {
    assertEquals(
      [l.subject, l.name, l.replyTo],
      ['123456 is your yaks.app code', 'yaks.app Operator', 'signup@yaks.app'],
    )
    assertMatch(
      l.body,
      /sign-in code is 123456\. Enter this code only on yaks\.app\.\n\nOr sign in with one click: https:\/\/yaks\.app\/login\/link\?t=x\n\nOr just reply to this email/,
    )
  }
  assertMatch(fresh.body, /^Hi, I'm your Operator.*\n[^]*set up your space/)
  assertMatch(
    back.body,
    /^Hi, it's your Operator at yaks\.app\. Welcome back\./,
  )
})
