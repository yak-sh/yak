// The custom hostname a person's domain is served by (hostnames.ts): the
// requests made of Cloudflare, and the reading a host is given back.
//
// The three payloads below are not invented. They were recorded from the live
// account on 2026-09-03 by attaching `probe.example.com` to the yaks.app
// zone, adding the CNAME, and reading the custom hostname back as it came up:
// creation, the minute the record had not propagated, and active. `steps()`
// has to tell what has arrived from what is still waited on, so the test holds
// it to the bytes Cloudflare sends.
import { test } from '@yaks/testing'
import {
  assertEquals,
  assertObjectMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  type Custom,
  custom,
  prepared,
  provision,
  release,
  revive,
  stageOf,
  steps,
  stuck,
  validatedBy,
} from './hostnames.ts'

let zone = { zone: 'zone', token: 'a-token' }
let AT = 'https://api.cloudflare.com/client/v4/zones/zone/custom_hostnames'

// Just made: Cloudflare has not looked for the record yet.
let MADE: Custom = {
  id: '32b2c24d-e60a-4f29-bc24-5dc32ad8ecfe',
  hostname: 'probe.example.com',
  status: 'pending',
  ssl: { status: 'initializing' },
  ownership_verification: {
    type: 'txt',
    name: '_cf-custom-hostname.probe.example.com',
    value: '955d9acb-87bd-428f-a52f-f8e15a61d841',
  },
}

// It looked, and the record is not there — the state an agent has to be able
// to name, because it is the only one the person can do something about.
let WAITING: Custom = {
  ...MADE,
  ssl: { status: 'pending_validation' },
  verification_errors: ['custom hostname does not CNAME to this zone.'],
}

let LIVE: Custom = {
  id: MADE.id,
  hostname: MADE.hostname,
  status: 'active',
  ssl: { status: 'active' },
}

let state = (c: Custom) =>
  steps(c, true).filter((s) => s.step != 'ownership').map((s) =>
    `${s.step}:${s.state}`
  )

test('nothing reads as done until Cloudflare says so', () => {
  let waits = ['dns:waiting', 'validation:waiting', 'certificate:waiting']
  assertEquals(state(MADE), waits)
  assertEquals(state(WAITING), waits)
  assertEquals(state(LIVE), [
    'dns:done',
    'validation:done',
    'certificate:done',
  ])
  assertEquals(stageOf(steps(MADE, true)), 'pending')
  assertEquals(stageOf(steps(WAITING, true)), 'pending')
  assertEquals(stageOf(steps(LIVE, true)), 'active')
  assertEquals(stageOf(steps(LIVE)), 'pending')
  // No hostname at Cloudflare at all is a wait too, not an error.
  assertEquals(stageOf(steps(null, true)), 'pending')
})

test('the certificate step is read apart from the hostname', () => {
  // The hostname is accepted and the certificate is still coming: the one
  // moment where "your CNAME hasn't propagated" would be a lie.
  assertEquals(
    state({ ...LIVE, ssl: { status: 'pending_issuance' } }),
    ['dns:done', 'validation:done', 'certificate:waiting'],
  )
  assertEquals(
    stageOf(steps({ ...LIVE, ssl: { status: 'pending_issuance' } }, true)),
    'pending',
  )
})

test('a word Cloudflare has not shown us yet is never read as done', () => {
  let odd = steps({ ...LIVE, status: 'pending_migration' }, true)
  assertEquals(odd[2].state, 'waiting')
  // Every timeout says the same thing, and the list of them grows.
  let out = steps({ ...LIVE, ssl: { status: 'issuance_timed_out' } }, true)
  assertEquals(out[3].state, 'error')
  assertEquals(stageOf(out), 'error')
  for (let status of ['moved', 'deleted', 'blocked']) {
    assertEquals(stageOf(steps({ ...LIVE, status }, true)), 'error')
  }
})

// A domain whose own CAA record refuses the certificate.
let CAA: Custom = {
  ...LIVE,
  ssl: {
    status: 'pending_validation',
    validation_errors: [{ message: 'caa_error: pki.goog' }],
  },
}

test('a certificate whose authority got no answer about the name waits', () => {
  let looked = (message: string, status = 'pending_validation'): Custom => ({
    ...LIVE,
    ssl: { status, validation_errors: [{ message }] },
  })
  for (
    let message of [
      'SERVFAIL looking up CAA for ada.com',
      'Certificate authority encountered a SERVFAIL during DNS lookup, ' +
      'please check your DNS reachability.',
      'DNS problem: server failure at resolver looking up CAA for ada.com',
      'dns problem: looking up caa for ada.com: dnssec: bogus',
    ]
  ) {
    assertEquals(stageOf(steps(looked(message), true)), 'pending')
    assertEquals(stuck(looked(message)), undefined)
  }
  // No such name is an answer.
  let none = 'DNS problem: NXDOMAIN looking up A for ada.com'
  assertStringIncludes(stuck(looked(none))!, none)
  // Cloudflare's retries have run out, so that one is told.
  let late = looked('SERVFAIL looking up CAA', 'validation_timed_out')
  assertStringIncludes(stuck(late)!, 'validation_timed_out')
})

test('what Cloudflare is stuck on is told in its own words', () => {
  assertEquals(stageOf(steps(CAA, true)), 'error')
  assertStringIncludes(stuck(CAA)!, 'caa_error: pki.goog')
  assertStringIncludes(stuck({ ...LIVE, status: 'blocked' })!, 'blocked')
  // It stays blocked whether or not the record is there.
  assertStringIncludes(stuck({ ...WAITING, status: 'blocked' })!, 'blocked')
  assertStringIncludes(
    stuck({ ...LIVE, ssl: { status: 'issuance_timed_out' } })!,
    'issuance_timed_out',
  )
  // Nothing is stuck while it comes along, nor once it was dropped: that one
  // is set up again.
  let fine = [
    MADE,
    WAITING,
    LIVE,
    { ...LIVE, status: 'moved' },
    { ...LIVE, status: 'deleted' },
  ]
  for (let c of fine) assertEquals(stuck(c), undefined)
})

test('a live hostname stays live while its certificate is replaced', () => {
  let stage = (c: Partial<Custom>) =>
    stageOf(steps({ ...LIVE, ...c }, true, true))
  // Refused, the next one is for the tracker to hear of (`stuck`), and the one
  // it serves with still stands.
  for (
    let ssl of [
      { status: 'pending_validation' },
      { status: 'pending_deployment' },
      { status: 'validation_timed_out' },
      CAA.ssl,
    ]
  ) assertEquals(stage({ ssl }), 'active')
  // That ends when the certificate runs out, or when Cloudflare stops serving
  // the hostname.
  assertEquals(stage({ ssl: { status: 'expired' } }), 'error')
  assertEquals(stage({ status: 'moved' }), 'error')
  assertEquals(stage({ status: 'pending' }), 'pending')
})

test('a record that has not arrived is a wait, whatever comes of it', () => {
  // Cloudflare's sentences for a name that does not point here yet (its error
  // codes page), beside a certificate refused because of it.
  for (
    let said of [
      'Custom hostname does not CNAME to this zone.',
      'None of the A or AAAA records are owned by this account and the ' +
      'pre-generated ownership validation token was not found.',
      'This account and the pre-generated ownership validation token was not ' +
      'found.',
    ]
  ) {
    let c = { ...WAITING, ssl: CAA.ssl, verification_errors: [said] }
    assertEquals(stageOf(steps(c, true)), 'pending')
    assertEquals(stuck(c), undefined)
  }
  // One the platform has to fix is not a wait.
  let ours = {
    ...WAITING,
    verification_errors: ['Zone does not have a fallback origin set.'],
  }
  assertEquals(steps(ours)[1].state, 'error')
  assertStringIncludes(stuck(ours)!, 'fallback origin')
})

// ── The account API, against the exchange the live zone answered ───────────

type Call = { method: string; url: string; auth: string; body: string }

let recorded = async (
  reply: (r: Request) => Response,
  run: () => Promise<unknown>,
) => {
  let calls: Call[] = []
  let was = globalThis.fetch
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    let r = new Request(input as string, init)
    calls.push({
      method: r.method,
      url: r.url,
      auth: r.headers.get('authorization') ?? '',
      body: await r.text(),
    })
    return reply(r)
  }) as typeof fetch
  try {
    return { out: await run(), calls }
  } finally {
    globalThis.fetch = was
  }
}

let ok = (result: unknown) =>
  Response.json({ success: true, errors: [], messages: [], result })

test('provisioning asks for the hostname and nothing else', async () => {
  let { out, calls } = await recorded(
    () => ok(MADE),
    () => provision(zone, 'probe.example.com'),
  )
  assertEquals(calls.length, 1)
  assertEquals(calls[0].method, 'POST')
  assertEquals(calls[0].url, AT)
  assertEquals(calls[0].auth, 'Bearer a-token')
  // HTTP validation: once the CNAME points here Cloudflare answers the
  // challenge itself, so there is no second record for the person to add.
  assertEquals(JSON.parse(calls[0].body), {
    hostname: 'probe.example.com',
    ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
  })
  assertEquals((out as Custom).id, MADE.id)
})

test('a hostname is looked up by name, never by a stored id', async () => {
  let { out, calls } = await recorded(
    () => ok([LIVE]),
    () => custom(zone, 'probe.example.com'),
  )
  assertEquals(calls[0].method, 'GET')
  assertEquals(calls[0].url, `${AT}?hostname=probe.example.com`)
  assertEquals((out as Custom).status, 'active')
  // Cloudflare's filter is a prefix match, so the name has to agree exactly:
  // asking about `ample.com` may not answer about `example.com`.
  let { out: none } = await recorded(
    () => ok([LIVE]),
    () => custom(zone, 'bloom.com'),
  )
  assertEquals(none, null)
})

test('detaching gives the hostname back, and says if there was none', async () => {
  let { out, calls } = await recorded(
    (r) => r.method == 'DELETE' ? ok({ id: MADE.id }) : ok([LIVE]),
    () => release(zone, 'probe.example.com'),
  )
  assertEquals(out, true)
  assertEquals(calls.map((c) => c.method), ['GET', 'DELETE'])
  assertEquals(calls[1].url, `${AT}/${MADE.id}`)
  // Nothing there is a detach with nothing left to do, not a failure — which
  // is what lets a half-finished detach be finished by asking again.
  let { out: gone, calls: asked } = await recorded(
    () => ok([]),
    () => release(zone, 'probe.example.com'),
  )
  assertEquals(gone, false)
  assertEquals(asked.map((c) => c.method), ['GET'])
})

test('a call Cloudflare refuses fails in its words, with no status of its own', async () => {
  let why = await assertRejects(
    () =>
      recorded(
        () => refusing('duplicate custom hostname found.'),
        () => provision(zone, 'probe.example.com'),
      ),
    Error,
    'cloudflare: duplicate custom hostname found.',
  )
  // A status under 500 would read as a refusal of the person who asked.
  assertEquals('status' in why, false)
})

// ── A hostname Cloudflare dropped ──────────────────────────────────────────

let refusing = (message: string) =>
  Response.json(
    { success: false, errors: [{ message }], result: null },
    { status: 409 },
  )

test('a hostname Cloudflare no longer has is asked for anew', async () => {
  let { out, calls } = await recorded(
    () => ok(MADE),
    () => revive(zone, MADE.hostname, null),
  )
  assertEquals(calls.map((c) => c.method), ['POST'])
  assertEquals(out, MADE)
})

test('one it says moved or deleted starts over, and is not released', async () => {
  for (let status of ['moved', 'deleted']) {
    let { out, calls } = await recorded(
      () => ok(MADE),
      () => revive(zone, MADE.hostname, { ...MADE, status }),
    )
    assertEquals(calls.map((c) => [c.method, c.url]), [
      ['PATCH', `${AT}/${MADE.id}`],
    ])
    // Cloudflare asks for the method and type the hostname was made with.
    assertObjectMatch(JSON.parse(calls[0].body), {
      ssl: { method: 'http', type: 'dv' },
    })
    assertEquals(out, MADE)
  }
})

test('a hostname that serves or still waits is left alone', async () => {
  for (let found of [LIVE, MADE, WAITING, { ...LIVE, status: 'blocked' }]) {
    let { out, calls } = await recorded(
      () => ok(null),
      () => revive(zone, MADE.hostname, found),
    )
    assertEquals(calls, [])
    assertEquals(out, found)
  }
})

test('two people looking at once share the hostname one of them was given', async () => {
  let { out } = await recorded(
    (r) => r.method == 'POST' ? refusing('taken') : ok([MADE]),
    () => revive(zone, MADE.hostname, null),
  )
  assertEquals(out, MADE)
  // With nobody given it, the refusal is thrown in Cloudflare's words.
  await assertRejects(
    () =>
      recorded(
        (r) => r.method == 'POST' ? refusing('not allowed') : ok([]),
        () => revive(zone, MADE.hostname, null),
      ),
    Error,
    'cloudflare: not allowed',
  )
})

test('a certificate changes how it is validated only while it is not issued', async () => {
  let asks = async (ssl: Custom['ssl'], method: 'http' | 'txt') =>
    (await recorded(
      () => ok(MADE),
      () => validatedBy(zone, { ...MADE, ssl }, method),
    )).calls.map((c) => JSON.parse(c.body).ssl.method)
  let waiting = { status: 'pending_validation', method: 'http' }
  assertEquals(await asks(waiting, 'txt'), ['txt'])
  assertEquals(await asks(waiting, 'http'), [])
  assertEquals(await asks({ status: 'active', method: 'txt' }, 'http'), [])
  // Its tokens ran out before the records were added, so it starts over.
  assertEquals(
    await asks({ status: 'validation_timed_out', method: 'txt' }, 'txt'),
    ['txt'],
  )
})

test('a hostname is asked for by the method its certificate needs', async () => {
  for (let method of ['http', 'txt'] as const) {
    for (
      let ask of [
        () => provision(zone, MADE.hostname, method),
        () => revive(zone, MADE.hostname, null, method),
      ]
    ) {
      let { calls } = await recorded(() => ok(MADE), ask)
      assertEquals(
        calls.map((c) => [c.method, JSON.parse(c.body).ssl.method]),
        [['POST', method]],
      )
    }
  }
})

test('a validation change Cloudflare fails is sent again, and a hostname asked for is not', async () => {
  // What it answered on 2026-12-25 for a hostname just made.
  let down = () =>
    Response.json({
      success: false,
      errors: [{ code: 1500, message: 'Internal Server Error' }],
      result: null,
    }, { status: 500 })
  let pauses: number[] = []
  let patient = {
    ...zone,
    wait: (ms: number) => {
      pauses.push(ms)
      return Promise.resolve()
    },
  }
  let waiting = {
    ...MADE,
    ssl: { status: 'pending_validation', method: 'http' },
  }
  let n = 0
  let { out, calls } = await recorded(
    () => n++ ? ok(MADE) : down(),
    () => validatedBy(patient, waiting, 'txt'),
  )
  assertEquals(out, MADE)
  assertEquals(calls.map((c) => c.method), ['PATCH', 'PATCH'])
  assertEquals(calls[0].body, calls[1].body)
  assertEquals(pauses.length, 1)
  let tries = 0
  await assertRejects(
    () =>
      recorded(() => {
        tries++
        return down()
      }, () => validatedBy(patient, waiting, 'txt')),
    Error,
    'cloudflare: Internal Server Error',
  )
  assertEquals(tries, 3)
  let posts = 0
  await assertRejects(() =>
    recorded(() => {
      posts++
      return down()
    }, () => provision(patient, MADE.hostname))
  )
  assertEquals(posts, 1)
})

test('a hostname accepted while its name points elsewhere is not live', () => {
  let c = { ...LIVE, ssl: { status: 'active', method: 'txt' } }
  assertEquals(prepared(c), true)
  assertEquals(stageOf(steps(c, true, false, true)), 'pending')
  assertEquals(stageOf(steps(c, true)), 'active')
})

test('a dropped hostname starts over by the method it had', async () => {
  for (let method of ['http', 'txt']) {
    let { calls } = await recorded(
      () => ok(MADE),
      () =>
        revive(zone, MADE.hostname, {
          ...MADE,
          status: 'moved',
          ssl: { status: 'active', method },
        }),
    )
    assertEquals(calls.map((c) => JSON.parse(c.body).ssl.method), [method])
  }
})
