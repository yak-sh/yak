import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { Unsent, Unsure } from '@yaks/host/senders'
import { Blocked, Denied } from '@yaks/phone'
import { called, connected, numbers, TEXTING, voipms } from './mod.ts'
import { client, unsigned } from './request.ts'

// An account whose API answers every call with `said`, keeping what it was
// asked.
let account = (said: () => Response) => {
  let asked: URLSearchParams[] = []
  let line = voipms({
    user: 'jeff@example.com',
    key: 'pw',
    fetch: (url) => {
      asked.push(new URL(String(url)).searchParams)
      return Promise.resolve(said())
    },
  })
  return { line, asked }
}
let answering = (body: object) => () => Response.json(body)
let DIDS = {
  status: 'success',
  sms: 1,
  mms: 2,
  dids: [
    { did: '2695550199', sms_enabled: '0' },
    { did: '2695550100', sms_enabled: '1' },
  ],
}

test('a text goes from the first number that texts, as SMS up to 160 characters and MMS past it', async () => {
  let { line, asked } = account(answering(DIDS))
  assertEquals(await line.send({ to: '+12695550142', text: 'Hi' }), { id: '1' })
  assertEquals(await line.send({ to: '+12695550142', text: 'x'.repeat(161) }), {
    id: '2',
  })
  assertEquals(
    asked.map((q) => [q.get('method'), q.get('did')]),
    [['getDIDsInfo', null], ['sendSMS', '2695550100'], [
      'sendMMS',
      '2695550100',
    ]],
  )
})

test("voip.ms's refusals are told apart: a limit is Blocked, a key it refuses Denied, a 429 Unsent, a 5xx Unsure", async () => {
  for (
    let [said, error] of [
      [answering({ status: 'limit_reached' }), Blocked],
      [answering({ status: 'ip_not_enabled' }), Denied],
      [answering({ status: 'invalid_credentials' }), Denied],
      [() => new Response('', { status: 429 }), Unsent],
      [() => new Response('', { status: 503 }), Unsure],
      [answering({ status: 'sms_failed', message: 'no' }), Error],
    ] as const
  ) {
    let { line } = account(said)
    await assertRejects(
      () => line.send({ to: '+12695550142', text: 'Hi', from: '+12695550100' }),
      error,
    )
  }
})

test('a read voip.ms answers 200 with no status is asked once more, then Unsent; a text it may have taken is not', async () => {
  for (let body of ['', '<html>maintenance</html>', '{}']) {
    let asked: string[] = []
    let line = voipms({
      user: 'u',
      key: 'k',
      number: '+12695550100',
      fetch: (url) => {
        asked.push(new URL(String(url)).searchParams.get('method')!)
        return Promise.resolve(new Response(body, { status: 200 }))
      },
    })
    await assertRejects(
      () => line.lines(),
      Unsent,
      'answered getDIDsInfo with no status',
    )
    let sent = await line.send({ to: '+12695550142', text: 'Hi' })
      .then(() => null, (e) => e)
    assertEquals(
      [sent instanceof Unsure, /sendSMS with no status/.test(sent.message)],
      [true, true],
    )
    assertEquals(asked, [
      'getDIDsInfo',
      'getDIDsInfo',
      'sendSMS',
      'getSMS',
      'getSMS',
    ])
  }
})

test('a number whose sub-account voip.ms will not make is given back', async () => {
  let asked: string[] = []
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let method = new URL(String(url)).searchParams.get('method')!
      asked.push(method)
      return Promise.resolve(Response.json(
        method == 'createSubAccount'
          ? { status: 'invalid_callerid' }
          : { status: 'success', accounts: [] },
      ))
    },
  })
  await assertRejects(() => shop.buy('+12695550100'), Error, 'invalid_callerid')
  assertEquals(asked, [
    'getDIDsInfo',
    'orderDID',
    'createSubAccount',
    'cancelDID',
    'getSubAccounts',
  ])
})

test('a slow sub-account reply leaves the confirmed DID held for voice upkeep', async () => {
  let time = clock()
  let asked: string[] = []
  let held = false
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url, init) => {
      let method = new URL(String(url)).searchParams.get('method')!
      let signal = init!.signal!
      asked.push(method)
      let ok = (body: object = {}) =>
        Response.json({ status: 'success', ...body })
      if (method == 'orderDID') {
        return new Promise((answer) =>
          time.after(14_000, () => {
            held = true
            answer(ok())
          })
        )
      }
      if (method == 'createSubAccount') {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start: (body) => {
                signal.addEventListener(
                  'abort',
                  () => body.error(signal.reason),
                )
              },
            }),
          ),
        )
      }
      if (method == 'cancelDID') held = false
      return Promise.resolve(ok())
    },
  }, time)
  let answer = shop.buy('+12695550100')
  await time.advance(14_000)
  assertEquals(held, true)
  await time.advance(14_000)
  assertEquals((await answer).status, 'held')
  assertEquals(held, true)
  assertEquals(asked, [
    'getDIDsInfo',
    'orderDID',
    'createSubAccount',
  ])
  assertEquals(time.pending(), 0)
})

test('a stalled purchase cleanup answers with the carrier state unconfirmed', async () => {
  let time = clock()
  let asked: string[] = []
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url, init) => {
      let method = new URL(String(url)).searchParams.get('method')!
      asked.push(method)
      if (method == 'getDIDsInfo' || method == 'orderDID') {
        return Promise.resolve(Response.json({ status: 'success' }))
      }
      if (method == 'createSubAccount') {
        return Promise.resolve(Response.json({ status: 'invalid_callerid' }))
      }
      let signal = init!.signal!
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason))
      )
    },
  }, time)
  let answer = assertRejects(
    () => shop.buy('+12695550100'),
    Error,
    'Cleanup of +12695550100 could not be confirmed',
  )
  await time.advance(10_000)
  let error = await answer
  assertEquals(asked, [
    'getDIDsInfo',
    'orderDID',
    'createSubAccount',
    'cancelDID',
  ])
  assertEquals(time.pending(), 0)
  assertEquals((error.cause as AggregateError).errors.length, 2)
})

test('an unanswered order waits for the DID to appear without ordering it again', async () => {
  let placed = 0
  let held = false
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let method = new URL(String(url)).searchParams.get('method')!
      if (method == 'orderDID') {
        placed++
        return Promise.resolve(new Response('', { status: 522 }))
      }
      return Promise.resolve(Response.json({
        status: 'success',
        dids: held ? [{ did: '2695550100', routing: 'sys:hangup' }] : [],
      }))
    },
  })
  let number = '+12695550100'
  assertEquals((await shop.buy(number)).status, 'pending')
  assertEquals(await shop.ordered!(number), false)
  held = true
  assertEquals(await shop.ordered!(number), true)
  assertEquals(placed, 1)
})

test('buying a number already held on the sub-account made for it completes it, quoted at its month alone', async () => {
  let asked: string[] = []
  let said: Record<string, object> = {
    searchDIDsUSA: { dids: [] },
    getDIDsInfo: {
      dids: [{
        did: '2695550100',
        description: 'BATTLE CRK, MI',
        routing: 'account:100_y2695550100',
      }],
    },
    getDIDsUSA: {
      dids: [{
        did: '2695550199',
        perminute_setup: '0.40',
        perminute_monthly: '1.10',
      }],
    },
  }
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let method = new URL(String(url)).searchParams.get('method')!
      asked.push(method)
      return Promise.resolve(
        Response.json({ status: 'success', ...said[method] }),
      )
    },
  })
  let [offer] = await shop.find({ number: '+12695550100' })
  assertEquals([offer.upfront, offer.monthly, offer.place], [
    0,
    1.1,
    'BATTLE CRK, MI',
  ])
  assertEquals((await shop.buy('+12695550100')).status, 'held')
  assertEquals(asked.includes('orderDID'), false)
})

let FOUND = {
  status: 'success',
  dids: [{ did: '2692015487', state: 'MI', ratecenter: 'X', sms: 1 }],
}

// A shop whose search hangs until aborted the first `slow` times it is asked,
// and after that answers `after` ms later.
let slowShop = (slow: number, after = 0) => {
  let time = clock()
  let asked = 0
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (_url, init) => {
      if (asked++ >= slow) {
        return new Promise((answer) =>
          time.after(after, () => answer(Response.json(FOUND)))
        )
      }
      let signal = init!.signal!
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start: (body) =>
              signal.addEventListener('abort', () => body.error(signal.reason)),
          }),
        ),
      )
    },
  }, time)
  return { shop, time, asked: () => asked }
}

test('a search voip.ms answers late is waited for, and one it never answers is Unsent without a second asking', async () => {
  let late = slowShop(0, 12_000)
  let found = late.shop.find({ area: '269' })
  await late.time.advance(12_000)
  assertEquals((await found).map((o) => o.number), ['+12692015487'])

  let never = slowShop(1)
  let refused = assertRejects(
    () => never.shop.find({ area: '269' }),
    Unsent,
    'voip.ms did not answer searchDIDsUSA in time',
  )
  await never.time.advance(16_000)
  await refused
  assertEquals(never.asked(), 1)
  assertEquals(never.time.pending(), 0)
})

test('a search voip.ms fails quickly is asked once more in the time left', async () => {
  let time = clock()
  let asked = 0
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: () =>
      Promise.resolve(
        asked++ ? Response.json(FOUND) : new Response('', { status: 503 }),
      ),
  }, time)
  assertEquals(
    (await shop.find({ area: '269' })).map((o) => o.number),
    ['+12692015487'],
  )
  assertEquals(asked, 2)
})

// Time on the test's clock, a second at a time, so what each step starts
// is due by the next.
let pass = async (time: ReturnType<typeof clock>, ms: number) => {
  for (let at = 0; at < ms; at += 1_000) await time.advance(1_000)
}

// An account whose API never answers, on a clock the test holds.
let silent = (ms?: number) => {
  let time = clock()
  let asked: string[] = []
  let line = voipms(
    {
      user: 'u',
      key: 'k',
      number: '+12695550100',
      fetch: (url, init) => {
        asked.push(new URL(String(url)).searchParams.get('method')!)
        let signal = init!.signal!
        return new Promise((_, no) =>
          signal.addEventListener('abort', () => no(signal.reason))
        )
      },
    },
    time,
    ms == null ? undefined : { by: time.now() + ms },
  )
  return { line, time, asked }
}

test('a one-shot carrier attempt ends at its deadline without another request', async () => {
  let { line, time, asked } = silent(50)
  let denied = assertRejects(() => line.lines(), Unsent, 'did not answer')
  await time.advance(50)
  await denied
  await assertRejects(() => line.lines(), Unsent, 'did not answer')
  assertEquals(asked, ['getDIDsInfo'])
  assertEquals(time.pending(), 0)
})

test('a method voip.ms is slow to answer is Unsent, but a text it may have taken is not', async () => {
  let reading = silent()
  let read = assertRejects(() => reading.line.lines(), Unsent)
  await reading.time.advance(16_000)
  await read

  let sending = silent()
  let sent = sending.line.send({ to: '+12695550142', text: 'Hi' })
    .then(() => null, (e) => e)
  await pass(sending.time, 60_000)
  let error = await sent
  assertEquals(
    [error instanceof Unsent, error instanceof Unsure, error.message],
    [false, true, 'voip.ms did not answer sendSMS in time'],
  )
  assertEquals(sending.asked.filter((m) => m == 'sendSMS').length, 1)
})

// voip.ms takes the text and answers late; its sent texts say whether the
// text went, and only those since it was asked count. It lists sent SMS and
// MMS alike under `sms`.
let late = (
  listed: (since: string) => Record<string, string>[],
  text = 'Join',
) => {
  let time = clock(Date.parse('2026-11-26T23:12:02Z'))
  let asked: string[] = []
  let at = (ms: number) =>
    new Date(time.now() + ms).toISOString().slice(0, 19).replace('T', ' ')
  let line = voipms({
    user: 'u',
    key: 'k',
    number: '+12695550100',
    fetch: (url, init) => {
      let q = new URL(String(url)).searchParams
      asked.push(q.get('method')!)
      if (/^get(SMS|MMS)$/.test(q.get('method')!)) {
        let sms = listed(at(0))
        return Promise.resolve(Response.json(
          sms.length ? { status: 'success', sms } : { status: 'no_sms' },
        ))
      }
      let signal = init!.signal!
      return new Promise((_, no) =>
        signal.addEventListener('abort', () => no(signal.reason))
      )
    },
  }, time)
  let sent = line.send({ to: '+12695550142', text })
    .then((r) => r, (e: Error) => e.message)
  let since = new Date(time.now()).toISOString()
  let again = () => line.went!({ to: '+12695550142', text }, since)
  return { sent, again, time, asked, at }
}

test('a text voip.ms answers late is delivered when it lists it as sent, looked for again while it lags, and never asked again', async () => {
  let row = (id: string, date: string, message = 'Join') => ({
    id,
    date,
    type: '0',
    did: '2695550100',
    contact: '2695550142',
    message,
  })
  let listed = late((
    now,
  ) => [row('9001', now), row('9000', '2026-11-26 09:00:00')])
  await pass(listed.time, 60_000)
  assertEquals(await listed.sent, { id: '9001' })
  assertEquals(listed.asked, ['sendSMS', 'getSMS'])

  let older = late(() => [row('9000', '2026-11-26 09:00:00')])
  await pass(older.time, 60_000)
  assertEquals(await older.sent, 'voip.ms did not answer sendSMS in time')
  assertEquals(older.asked, ['sendSMS', 'getSMS'])
  assertEquals(await older.again(), null)

  let later = 0
  let second = late((now) => later++ ? [row('9002', now)] : [])
  await pass(second.time, 60_000)
  assertEquals(await second.sent, 'voip.ms did not answer sendSMS in time')
  assertEquals(await second.again(), { id: '9002' })
  assertEquals(second.asked, ['sendSMS', 'getSMS', 'getSMS'])

  let long = 'x'.repeat(161)
  let mms = late((now) => [row('9003', now, long)], long)
  await pass(mms.time, 60_000)
  assertEquals(await mms.sent, { id: '9003' })
  assertEquals(mms.asked, ['sendMMS', 'getMMS'])
})

test('an account lists every text it sent since a time, SMS and MMS, and none as none', async () => {
  let { line, asked } = account(answering({
    status: 'success',
    sms: [
      { id: 7, date: '2026-11-26 09:00:01', message: 'Hi' },
      { id: 6, date: '2026-11-26 08:59:59', message: 'Early' },
    ],
  }))
  assertEquals(await line.sent('2026-11-26T09:00:00Z'), [
    { id: '7', at: '2026-11-26T09:00:01.000Z' },
  ])
  assertEquals([asked[0].get('all_messages'), asked[0].get('did')], ['1', null])
  let none = account(answering({ status: 'no_sms' }))
  assertEquals(await none.line.sent('2026-11-26T09:00:00Z'), [])
})

test("pointing a number's texts where they already go asks voip.ms nothing more", async () => {
  let asked: string[] = []
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let method = new URL(String(url)).searchParams.get('method')!
      asked.push(method)
      return Promise.resolve(Response.json({
        status: 'success',
        dids: [{
          did: '2695550100',
          sms_enabled: '1',
          sms_url_callback_enabled: '1',
          sms_url_callback: 'https://host/voipms/t',
        }],
      }))
    },
  })
  await shop.point!('+12695550100', 'https://host/voipms/t')
  await shop.point!('+12695550100', 'https://host/voipms/other')
  assertEquals(asked, ['getDIDsInfo', 'getDIDsInfo', 'setSMS'])
})

test('a spent budget stops outbound calls and leaves the sign-in and inbound route in place', async () => {
  let sub = {
    id: '7',
    account: '100_y2695550100',
    username: 'y2695550100',
    password: 'sip-pw',
    enable_ip_restriction: '0',
    ip_restriction: '',
  }
  let did = { did: '2695550100', routing: 'account:100_y2695550100' }
  let set: Record<string, string>[] = []
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let q = Object.fromEntries(new URL(String(url)).searchParams)
      let method = q.method
      if (method == 'setSubAccount') {
        set.push(q)
        Object.assign(sub, q)
      }
      if (method == 'setDIDRouting') did.routing = q.routing
      return Promise.resolve(Response.json({
        status: 'success',
        accounts: [sub],
        dids: [did],
      }))
    },
  })
  let ways = () => ({
    in: did.routing == 'account:100_y2695550100',
    out: sub.enable_ip_restriction == '0',
  })
  for (
    let want of [
      { in: true, out: false },
      { in: true, out: true },
      { in: true, out: true },
    ]
  ) {
    await shop.allow!('+12695550100', {
      ...want,
      seats: ['first'],
      legacy: 'first',
    })
    assertEquals(ways(), want)
  }
  assertEquals(set.map((q) => [q.id, q.password]), [['7', 'sip-pw'], [
    '7',
    'sip-pw',
  ]])
})

test('a trashed line stops calls out first, asking again on its own, then hangs up its calls in', async () => {
  let sub = {
    id: '7',
    account: '100_y2695550100',
    username: 'y2695550100',
    password: 'sip-pw',
    enable_ip_restriction: '0',
    ip_restriction: '',
  }
  let did = { did: '2695550100', routing: 'account:100_y2695550100' }
  let asked: string[] = []
  let refusals = 0
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let q = Object.fromEntries(new URL(String(url)).searchParams)
      asked.push(q.method)
      if (q.method == 'setSubAccount' && refusals-- > 0) {
        return Promise.resolve(Response.json({ status: 'busy' }))
      }
      if (q.method == 'setSubAccount') Object.assign(sub, q)
      if (q.method == 'setDIDRouting') did.routing = q.routing
      return Promise.resolve(Response.json({
        status: 'success',
        accounts: [sub],
        dids: [did],
      }))
    },
  })
  let shut = { in: false, out: false, seats: ['first'], legacy: 'first' }
  let writes = () => asked.filter((m) => m.startsWith('set'))

  refusals = 1
  await shop.allow!('+12695550100', shut)
  assertEquals(writes(), ['setSubAccount', 'setSubAccount', 'setDIDRouting'])
  assertEquals([sub.enable_ip_restriction, sub.password], ['1', 'sip-pw'])
  assertEquals(did.routing, 'sys:hangup')

  // Refused both times, calls in are still hung up.
  Object.assign(sub, { enable_ip_restriction: '0', ip_restriction: '' })
  did.routing = 'account:100_y2695550100'
  asked = []
  refusals = 2
  await assertRejects(() => shop.allow!('+12695550100', shut), AggregateError)
  assertEquals(writes(), ['setSubAccount', 'setSubAccount', 'setDIDRouting'])
  assertEquals(did.routing, 'sys:hangup')
})

test('a late duplicate SIP account leaves the earlier sign-in in place', async () => {
  let first = {
    id: '1',
    account: '100_y2695550100',
    username: 'y2695550100',
    password: 'first-password',
  }
  let duplicate = { ...first, id: '2', password: 'late-password' }
  let accounts = [duplicate, first]
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let q = new URL(String(url)).searchParams
      if (q.get('method') == 'delSubAccount') {
        accounts = accounts.filter((a) => a.id != q.get('id'))
      }
      return Promise.resolve(Response.json({
        status: 'success',
        accounts,
        servers: [{ server_hostname: 'sip.example' }],
        dids: [{ did: '2695550100', routing: 'account:100_y2695550100' }],
      }))
    },
  })
  let login = await shop.login!('+12695550100', 'first', {
    in: true,
    out: true,
    seats: ['first'],
    legacy: 'first',
  })
  assertEquals(login.password, first.password)
  assertEquals(accounts, [first])
})

test('permanent return cancels a DID even when SIP cleanup has to wait', async () => {
  let held = true
  let slow = true
  let shop = numbers({
    user: 'u',
    key: 'k',
    fetch: (url) => {
      let method = new URL(String(url)).searchParams.get('method')
      if (method == 'cancelDID') {
        let status = held ? 'success' : 'invalid_did'
        held = false
        return Promise.resolve(Response.json({ status }))
      }
      if (method == 'getSubAccounts' && slow) {
        return Promise.resolve(new Response('', { status: 522 }))
      }
      return Promise.resolve(Response.json({ status: 'success' }))
    },
  })
  let number = '+12695550100'
  await shop.release(number)
  assertEquals(held, false)
  await assertRejects(() => shop.cleanup!(number), Unsent)
  slow = false
  await shop.cleanup!(number)
})

test('a read voip.ms is slow to answer is asked once more, and a text is never sent twice', async () => {
  let time = clock()
  let asked: string[] = []
  let line = voipms({
    user: 'u',
    key: 'k',
    number: '+12695550100',
    fetch: (url) => {
      asked.push(new URL(String(url)).searchParams.get('method')!)
      return Promise.resolve(new Response('', { status: 503 }))
    },
  }, time)
  await assertRejects(() => line.lines(), Unsent, '503 to getDIDsInfo')
  await assertRejects(
    () => line.send({ to: '+12695550142', text: 'Hi' }),
    Unsure,
  )
  assertEquals(asked, [
    'getDIDsInfo',
    'getDIDsInfo',
    'sendSMS',
    'getSMS',
    'getSMS',
  ])
  assertEquals(time.pending(), 0)
})

test("a person's own account asks voip.ms for only its integration's methods, and holds no way to cancel or route a number", async () => {
  let asked: string[] = []
  let fetch = (url: string | URL | Request) => {
    asked.push(new URL(String(url)).searchParams.get('method')!)
    return Promise.resolve(Response.json(DIDS))
  }
  let own = (methods?: string[]) =>
    connected({ via: 'voipms', user: 'u', key: 'k', methods, fetch })
  let line = own(['getDIDsInfo', 'setSMS'])
  assertEquals(Object.keys(line).sort(), [
    'from',
    'lines',
    'media',
    'point',
    'send',
    'sent',
    'went',
  ])
  await line.point('+12695550100', 'https://yaks.app/voipms/t')
  await assertRejects(
    () => line.send({ to: '+12695550142', text: 'Hi', from: '+12695550100' }),
    Error,
    'cannot ask for sendSMS',
  )
  await assertRejects(() => own().lines(), Error, 'cannot ask for getDIDsInfo')
  assertEquals(asked, ['getDIDsInfo', 'setSMS'])
})

test('a client made from a method list sends voip.ms no other', async () => {
  let sent = 0
  let call = client({
    user: 'u',
    key: 'k',
    methods: TEXTING,
    fetch: () => (sent++, Promise.resolve(Response.json(DIDS))),
  })
  for (let m of ['cancelDID', 'setDIDRouting', 'delSubAccount', 'orderDID']) {
    await assertRejects(() => call(m, { did: '2695550100' }), Error, m)
  }
  assertEquals(sent, 0)
})

test("a callback's text brings the pictures voip.ms holds for its id, and a text without any brings none", async () => {
  let text = (id: string) =>
    new URLSearchParams(`id=${id}&from=2695550142&to=2695550100&message=`)
  let held: Record<string, object> = {
    listed: { status: 'success', media: ['https://voip.ms/media.php?map=a'] },
    numbered: { status: 'success', media: { 1: '/media.php?map=b', 2: '' } },
    words: { status: 'invalid_mms' },
  }
  let { line, asked } = account(() =>
    Response.json(held[asked.at(-1)!.get('id')!])
  )
  let urls = async (id: string, by = line) =>
    (await called(text(id), by))?.media.map((m) => [m.url, m.type])
  assertEquals(await urls('listed'), [['https://voip.ms/media.php?map=a', '']])
  assertEquals(await urls('numbered'), [[
    'https://voip.ms/media.php?map=b',
    '',
  ]])
  assertEquals(await urls('words'), [])
  assertEquals(
    asked.map((q) => [q.get('method'), q.get('id'), q.get('media_as_array')]),
    ['listed', 'numbered', 'words'].map((id) => ['getMediaMMS', id, '1']),
  )
  assertEquals((await called(text('listed')))?.media, [])
})

test('a carrier failure is observed with the status it answered', async () => {
  let heard: unknown[] = []
  let line = voipms({
    user: 'u',
    key: 'pw',
    fetch: () => Promise.resolve(new Response('down', { status: 502 })),
    observe: (event) => void heard.push('status' in event && event.status),
  })
  await assertRejects(() => line.lines(), Unsent)
  assertEquals(heard, [502, 502])
})

test('a request that fails to send reaches the observer and the caller without the API password', async () => {
  let heard: unknown[] = []
  let call = client(
    {
      user: 'jeff@example.com',
      key: 'secret-key',
      fetch: (url) =>
        Promise.reject(
          new TypeError(
            `error sending request for url (${url}): client error (Connect)`,
          ),
        ),
      observe: (event) => void heard.push(event),
    },
    clock(),
    Infinity,
    true,
  )
  let error = await assertRejects(() => call('sendSMS', { message: 'hi' }))
  assertEquals(heard.length > 0, true)
  for (
    let said of [...heard, error].map((x) => Deno.inspect(x, { depth: 20 }))
  ) {
    assertEquals(said.includes('secret-key'), false, said)
    assertEquals(said.includes('jeff%40example.com'), false, said)
  }
})

test('a thrown value naming no voip.ms query is given back as it was', () => {
  let reason = new DOMException('late', 'TimeoutError')
  assertEquals(
    unsigned(reason, new URL('https://voip.ms/api/v1/rest.php?api_password=k')),
    reason,
  )
})
