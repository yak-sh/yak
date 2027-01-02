import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { Unsent, Unsure } from '@yaks/host/senders'
import { Blocked, segments, sender as configured } from '@yaks/phone'
import {
  attests,
  caller,
  heard,
  numbers,
  provider as telnyxProvider,
  telnyx,
} from './mod.ts'

let ANA = '+12695550142'
let OURS = '+12695550100'
let FREE = '+18885550100'

// Telnyx at its HTTP boundary: one profile, one number, and what was posted.
let posted: { path: string; body: Record<string, unknown> }[] = []
let refuse = ''
let telnyxAt = (input: RequestInfo | URL, init?: RequestInit) => {
  let url = new URL(String(input))
  let path = url.pathname.replace('/v2', '') + url.search
  if (path.startsWith('/messaging_profiles?')) {
    return Response.json({ data: [{ id: 'profile-1', name: 'yaks.app' }] })
  }
  if (path == '/messaging_profiles/profile-1/phone_numbers') {
    return Response.json({
      data: [{ phone_number: OURS }, { phone_number: FREE }],
    })
  }
  let body = JSON.parse(String(init?.body ?? '{}'))
  posted.push({ path, body })
  if (refuse) {
    return Response.json({ errors: [{ code: refuse, title: 'No' }] }, {
      status: { 50000: 503, 42900: 429 }[refuse] ?? 400,
    })
  }
  return Response.json({ data: { id: `msg-${posted.length}` } })
}
let fake: typeof fetch = (input, init) => Promise.resolve(telnyxAt(input, init))
let sender = telnyx({ key: 'k', profile: 'yaks.app', fetch: fake })

test("telnyx sends from its profile's number, as RCS with an SMS fallback when given an agent", async () => {
  posted.length = 0
  refuse = ''
  let sms = await sender.send({ to: ANA, text: 'Hi' })
  let rcs = await sender.send({ to: ANA, text: 'Hi', agent: 'agent-1' })
  assertEquals([sms, rcs], [{ id: 'msg-1' }, { id: 'msg-2' }])
  assertEquals(posted[0], {
    path: '/messages',
    body: { from: OURS, to: ANA, text: 'Hi' },
  })
  assertEquals(posted[1].path, '/messages/rcs')
  assertEquals(posted[1].body.agent_id, 'agent-1')
  assertEquals(posted[1].body.sms_fallback, { from: OURS, text: 'Hi' })
  posted.length = 0
  await telnyx({ key: 'k', profile: 'yaks.app', tollFree: true, fetch: fake })
    .send({ to: ANA, text: 'Hi' })
  assertEquals(posted[0].body.from, FREE)
})

test('telnyx sends a long text cut to the ten segments carriers join', async () => {
  posted.length = 0
  refuse = ''
  let text = 'word '.repeat(400), more = 'All of it: https://x.test/1'
  assertEquals(
    [sender.cuts?.({ to: ANA, text }), sender.cuts?.({ to: ANA, text: 'Hi' })],
    [true, false],
  )
  let receipt = await sender.send({ to: ANA, text, more })
  await sender.send({ to: ANA, text, more, agent: 'agent-1' })
  assertEquals(receipt.sent, posted[0].body.text)
  let { sms_fallback } = posted[1].body as { sms_fallback: { text: string } }
  for (let sent of [posted[0].body.text as string, sms_fallback.text]) {
    assertEquals([segments(sent), sent.endsWith(`word...\n\n${more}`)], [
      10,
      true,
    ])
  }
  posted.length = 0
})

test('a sender says the number people text to reach it', async () => {
  let free = telnyx({
    key: 'k',
    profile: 'yaks.app',
    tollFree: true,
    fetch: fake,
  })
  assertEquals(await free.from?.(), FREE)
  assertEquals(await sender.from?.(), OURS)
  let pinned = { via: 'telnyx', key: 'k', profile: 'yaks.app', number: ANA }
  assertEquals(await configured(pinned, telnyxProvider).from?.(), ANA)
})

test('telnyx refuses an unregistered number as Blocked, a 429 as Unsent, a 5xx as Unsure, else an error', async () => {
  for (
    let [code, kind] of [
      ['40010', Blocked],
      ['40300', Blocked],
      ['42900', Unsent],
      ['50000', Unsure],
      ['10002', Error],
    ] as const
  ) {
    refuse = code
    posted.length = 0
    await assertRejects(() => sender.send({ to: ANA, text: 'Hi' }), kind)
    assertEquals(posted.length, 1)
  }
  refuse = ''
})

test('an RCS reply and a tapped suggestion read as texts that came as RCS', () => {
  let rcs = (body: unknown) =>
    heard({
      data: {
        event_type: 'message.received',
        payload: {
          id: 'r1',
          type: 'RCS',
          body,
          from: { phone_number: ANA },
          to: [{ agent_id: 'agent-1' }],
        },
      },
    }).arrival
  assertEquals(rcs({ text: 'Yes' })?.text, 'Yes')
  assertEquals(rcs({ text: 'Yes' })?.to, 'agent-1')
  assertEquals(rcs({ text: 'Yes' })?.rcs, true)
  assertEquals(
    rcs({ suggestion_response: { text: 'Publish it', postback_data: 'p' } })
      ?.text,
    'Publish it',
  )
})

test('a call is attested only where its carrier vouched in full and the signature checked out', () => {
  let rang = (shaken: Record<string, unknown>) =>
    heard({
      data: {
        event_type: 'call.initiated',
        payload: {
          call_control_id: 'v3:c1',
          from: ANA,
          to: OURS,
          direction: 'incoming',
          ...shaken,
        },
      },
    }).ring?.attested ?? false
  let cases: [Record<string, unknown>, boolean][] = [
    [{ shaken_stir_attestation: 'A', shaken_stir_validated: true }, true],
    [{ shaken_stir_attestation: 'a', shaken_stir_validated: true }, true],
    [{ shaken_stir_attestation: 'A', shaken_stir_validated: false }, false],
    [{ shaken_stir_attestation: 'B', shaken_stir_validated: true }, false],
    [{}, false],
  ]
  for (let [shaken, attested] of cases) {
    assertEquals(rang(shaken), attested, JSON.stringify(shaken))
  }
})

test('a trunk call is attested only by a full, verified verdict on the one number asserted', () => {
  let PASSED = 'verstat=TN-Validation-Passed'
  let cases: [string | undefined, string | undefined][] = [
    [`"John Doe" <sip:${ANA}@sip.telnyx.com;${PASSED}>`, ANA],
    [`<sip:${ANA}@sip.telnyx.com;user=phone;${PASSED}>`, ANA],
    [`"John Doe" <sip:${ANA}@sip.telnyx.com;${PASSED}-B>`, undefined],
    [`"John Doe" <sip:${ANA}@sip.telnyx.com;${PASSED}-C>`, undefined],
    [`<sip:${ANA}@sip.telnyx.com;verstat=TN-Validation-Failed>`, undefined],
    [`<sip:${ANA}@sip.telnyx.com;verstat=No-TN-Validation>`, undefined],
    [`<sip:${ANA}@sip.telnyx.com>`, undefined],
    [undefined, undefined],
    // A caller writes their own display name.
    [`"<sip:${ANA}@x;${PASSED}>" <sip:${OURS}@x>`, undefined],
    [`"a\\"<sip:${ANA}@x;${PASSED}>" <sip:${OURS}@x>`, undefined],
    [`"${PASSED}" <sip:${ANA}@x;${PASSED}-C>`, undefined],
    [`<sip:${ANA}@x;${PASSED}-C;${PASSED}>`, undefined],
    [`<sip:${ANA}@x;${PASSED}>, <sip:${OURS}@x>`, undefined],
  ]
  for (let [header, number] of cases) {
    assertEquals(
      attests(header ? { 'p-asserted-identity': header } : {}),
      number,
      header,
    )
  }
})

test('a group text reads everyone else in it, and an answer goes to them all as one MMS', async () => {
  let BO = '+12695550199'
  let said = heard({
    data: {
      event_type: 'message.received',
      payload: {
        id: 'g1',
        type: 'MMS',
        text: 'Mabel, when do we meet?',
        from: { phone_number: ANA },
        to: [{ phone_number: OURS }],
        // Telnyx's sample lists the number it reached in `cc` too.
        cc: [BO, ANA, OURS],
      },
    },
  }).arrival
  assertEquals(said?.group, [BO])
  let alone = heard({
    data: {
      event_type: 'message.received',
      payload: {
        id: 'm2',
        from: { phone_number: ANA },
        to: [{ phone_number: OURS }],
      },
    },
  }).arrival
  assertEquals('group' in alone!, false)
  posted.length = 0
  await sender.send({ to: ANA, text: 'Tuesday', group: [BO] })
  assertEquals(posted[0], {
    path: '/messages/group_mms',
    body: { from: OURS, to: [ANA, BO], text: 'Tuesday' },
  })
})

test('a finalized failure names its code and whether a carrier blocked it', () => {
  let finalized = (code: string) =>
    heard({
      data: {
        event_type: 'message.finalized',
        payload: {
          id: 'm9',
          to: [{ phone_number: ANA, status: 'delivery_failed' }],
          errors: [{ code, title: 'Failed' }],
        },
      },
    }).outcome?.failed
  assertEquals(finalized('40010')?.blocked, true)
  assertEquals(finalized('40002')?.blocked, false)
})

// Telnyx's numbers at its HTTP boundary: two on offer, one held, and every
// call made, method and path.
let calls: string[] = []
let bodies: Record<string, unknown>[] = []
let shop: typeof fetch = (input, init) => {
  let url = new URL(String(input))
  let path = decodeURIComponent(url.pathname.replace('/v2', '') + url.search)
  calls.push(`${init?.method} ${path}`)
  if (init?.body) bodies.push(JSON.parse(String(init.body)))
  let cost = {
    upfront_cost: '1.00000',
    monthly_cost: '1.00000',
    currency: 'USD',
  }
  let at = url.pathname.replace('/v2', '')
  let answer = at == '/available_phone_numbers'
    ? {
      data: [FREE, '+18885550199'].map((phone_number) => ({
        phone_number,
        cost_information: cost,
        features: [{ name: 'sms' }, { name: 'voice' }],
      })),
    }
    : at == '/messaging_profiles'
    ? { data: [{ id: 'profile-1' }] }
    : at == '/number_orders'
    ? { data: { id: 'order-1', status: 'pending' } }
    : at == '/phone_numbers' && init?.method == 'GET'
    ? { data: [{ id: 'number-1', phone_number: FREE, status: 'active' }] }
    : at.startsWith('/messaging_tollfree')
    ? {
      id: 'tfv-1',
      verificationStatus: init?.method == 'POST'
        ? 'In Progress'
        : 'Waiting For Customer',
      reason: init?.method == 'POST' ? null : 'Add an opt-in picture',
      phoneNumbers: [{ phoneNumber: FREE }],
    }
    : {}
  return Promise.resolve(Response.json(answer))
}

test('telnyx numbers find, buy onto the profile, release and verify', async () => {
  let n = numbers({ key: 'k', profile: 'yaks.app', fetch: shop })
  let church = {
    number: FREE,
    business: {
      name: 'Laurel Ridge Church',
      website: 'https://laurelridge.yaks.app',
      address: {
        street: '1 Main St',
        city: 'Sturgis',
        state: 'MI',
        zip: '49091',
      },
      entity: 'non_profit' as const,
      registration: { number: '12-3456789', type: 'EIN', country: 'US' },
    },
    contact: { first: 'Ann', last: 'Lee', email: 'ann@x.org', phone: ANA },
    useCase: 'Religious Services',
    summary: 'Service times and prayer requests to members who opted in.',
    sample: 'Laurel Ridge: Service is at 10am Sunday. Reply STOP to opt out.',
    volume: '1,000',
    optIn: 'Members sign up on a paper card.',
    optInImages: ['https://x.org/card.png'],
    reseller: 'yaks.app',
  }
  assertEquals(await n.find({ tollFree: true, number: FREE }), [{
    number: FREE,
    upfront: 1,
    monthly: 1,
    currency: 'USD',
    sms: true,
    voice: true,
  }])
  assertEquals(await n.buy(FREE), {
    number: FREE,
    order: 'order-1',
    status: 'pending',
  })
  await n.release(FREE)
  assertEquals(await n.verify(church), {
    id: 'tfv-1',
    number: FREE,
    status: 'pending',
    said: 'In Progress',
  })
  assertEquals(await n.verification('tfv-1'), {
    id: 'tfv-1',
    number: FREE,
    status: 'needed',
    said: 'Waiting For Customer',
    reason: 'Add an opt-in picture',
  })
  assertEquals(calls, [
    'GET /available_phone_numbers?filter[country_code]=US&filter[features][]=sms&filter[limit]=5&filter[phone_number_type]=toll_free&filter[phone_number][contains]=8885550100',
    'GET /messaging_profiles?filter[name][eq]=yaks.app',
    'POST /number_orders',
    `GET /phone_numbers?filter[phone_number]=${FREE}`,
    'DELETE /phone_numbers/number-1',
    'POST /messaging_tollfree/verification/requests',
    'GET /messaging_tollfree/verification/requests/tfv-1',
  ])
  assertEquals(bodies[0], {
    phone_numbers: [{ phone_number: FREE }],
    messaging_profile_id: 'profile-1',
  })
  assertEquals(bodies[1], {
    businessName: 'Laurel Ridge Church',
    corporateWebsite: 'https://laurelridge.yaks.app',
    businessAddr1: '1 Main St',
    businessCity: 'Sturgis',
    businessState: 'Michigan',
    businessZip: '49091',
    entityType: 'NON_PROFIT',
    businessRegistrationNumber: '12-3456789',
    businessRegistrationType: 'EIN',
    businessRegistrationCountry: 'US',
    businessContactFirstName: 'Ann',
    businessContactLastName: 'Lee',
    businessContactEmail: 'ann@x.org',
    businessContactPhone: ANA,
    messageVolume: '1,000',
    phoneNumbers: [{ phoneNumber: FREE }],
    useCase: 'Religious Services',
    useCaseSummary:
      'Service times and prayer requests to members who opted in.',
    productionMessageContent:
      'Laurel Ridge: Service is at 10am Sunday. Reply STOP to opt out.',
    optInWorkflow: 'Members sign up on a paper card.',
    optInWorkflowImageURLs: [{ url: 'https://x.org/card.png' }],
    additionalInformation: '',
    isvReseller: 'yaks.app',
  })
})

test('a greeted call is picked up, hears its words and is hung up, each on the webhook before it', async () => {
  let sent: { path: string; body: Record<string, string> }[] = []
  let ended = false
  let calls = caller({
    key: 'k',
    fetch: (input, init) => {
      sent.push({
        path: new URL(String(input)).pathname.replace(
          '/v2/calls/c1/actions/',
          '',
        ),
        body: JSON.parse(String(init?.body)),
      })
      return Promise.resolve(
        ended
          ? Response.json({ errors: [{ code: '90018' }] }, { status: 422 })
          : Response.json({ data: {} }),
      )
    },
  })
  let event = (event_type: string, more: object = {}) =>
    heard({
      data: {
        event_type,
        payload: {
          call_control_id: 'c1',
          client_state: sent[0].body.client_state,
          ...more,
        },
      },
    })
  let words = 'Hello, you have reached Café Ridge.'
  await calls.greet('c1', words)
  assertEquals(event('call.answered'), { greeting: { id: 'c1', words } })
  await calls.say('c1', words)
  assertEquals(sent.map((s) => s.path), ['answer', 'speak'])
  assertEquals(sent[1].body.payload, words)
  assertEquals(event('call.speak.ended', { status: 'completed' }), {
    greeting: { id: 'c1' },
  })
  assertEquals(event('call.speak.ended', { status: 'call_hangup' }), {})
  // Another call's answer, such as one streamed to an Operator, is not greeted.
  assertEquals(event('call.answered', { client_state: undefined }), {})
  // A caller who hung up first is no failure.
  ended = true
  await calls.hangup('c1')
})

test('a number with no route for its calls is put on the application, and one routed elsewhere is left', async () => {
  let held: Record<string, unknown> = {}
  let patched: unknown[] = []
  let n = numbers({
    key: 'k',
    profile: 'yaks.app',
    calls: 'yaks.app calls',
    fetch: (input, init) => {
      let path = new URL(String(input)).pathname
      if (init?.method == 'PATCH') {
        patched.push([path, JSON.parse(String(init.body))])
      }
      return Promise.resolve(Response.json({
        data: path.endsWith('/call_control_applications')
          ? [
            { id: 'app-2', application_name: 'yaks.app calls (old)' },
            { id: 'app-1', application_name: 'yaks.app calls' },
          ]
          : [{ id: 'number-1', phone_number: FREE, ...held }],
      }))
    },
  })
  let voice = { in: true, out: true, seats: [], legacy: null }
  held = { connection_id: 'by-hand' }
  await n.allow!(FREE, voice)
  held = {}
  await n.allow!(FREE, { ...voice, in: false })
  assertEquals(patched, [])
  await n.allow!(FREE, voice)
  assertEquals(patched, [
    ['/v2/phone_numbers/number-1', { connection_id: 'app-1' }],
  ])
})

test('an order Telnyx does not answer is pending until the number is active, and is placed once', async () => {
  let placed = 0
  let answer = () => new Response('', { status: 504 })
  let listed: object[] = []
  let n = numbers({
    key: 'k',
    profile: 'yaks.app',
    fetch: (input) => {
      let path = new URL(String(input)).pathname
      if (path.endsWith('/number_orders')) {
        placed++
        return Promise.resolve(answer())
      }
      return Promise.resolve(Response.json({
        data: path.endsWith('/phone_numbers') ? listed : [{ id: 'profile-1' }],
      }))
    },
  })
  assertEquals(await n.buy(FREE), {
    number: FREE,
    order: '',
    status: 'pending',
  })
  assertEquals(placed, 1)
  assertEquals(await n.ordered!(FREE), false)
  for (let status of ['purchase-pending', 'purchase-failed', 'active']) {
    listed = [{ id: 'number-1', phone_number: FREE, status }]
    assertEquals(await n.ordered!(FREE), status == 'active')
  }
  assertEquals(placed, 1)

  // An order Telnyx turned down bought nothing.
  answer = () => new Response('', { status: 429 })
  await assertRejects(() => n.buy(FREE), Unsent)
  answer = () => Response.json({ data: { id: 'order-1', status: 'failure' } })
  await assertRejects(() => n.buy(FREE), Error, 'could not complete the order')
})

test('a call is held while Telnyx says it is alive', async () => {
  for (let alive of [true, false]) {
    let asked: string[] = []
    let calls = caller({
      key: 'k',
      fetch: (input, init) => {
        asked.push(`${init?.method} ${new URL(String(input)).pathname}`)
        return Promise.resolve(Response.json({ data: { is_alive: alive } }))
      },
    })
    assertEquals(await calls.held('c1'), alive)
    assertEquals(asked, ['GET /v2/calls/c1'])
  }
})
