// The custom hostname a person's domain is served by (hostnames.ts): the
// requests made of Cloudflare, and the reading an agent is given back.
//
// The three payloads below are not invented. They were recorded from the live
// account on 2026-09-03 by attaching `probe.example.com` to the yaks.app
// zone, adding the CNAME, and reading the custom hostname back as it came up:
// creation, the minute the record had not propagated, and active. `steps()`
// has to tell those three apart well enough for an agent to say what the
// person is waiting on, so the test holds it to the bytes Cloudflare sends.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  type Custom,
  custom,
  provision,
  reading,
  release,
  stageOf,
  steps,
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

test('the three moments a person waits through read differently', () => {
  assertEquals(state(MADE), [
    'dns:waiting',
    'validation:waiting',
    'certificate:waiting',
  ])
  assertEquals(state(WAITING), [
    'dns:waiting',
    'validation:waiting',
    'certificate:waiting',
  ])
  assertEquals(state(LIVE), [
    'dns:done',
    'validation:done',
    'certificate:done',
  ])
  assertEquals(stageOf(steps(MADE, true)), 'pending')
  assertEquals(stageOf(steps(WAITING, true)), 'pending')
  assertEquals(stageOf(steps(LIVE, true)), 'active')
  assertEquals(stageOf(steps(LIVE)), 'pending')
  // Same stage, different sentence: `pending` twice over is exactly what
  // made an agent guess, so the words have to disagree. Cloudflare's own
  // are handed on, because they are more specific than ours.
  let said = (c: Custom) => steps(c, true)[1].said
  assert(said(MADE) != said(WAITING), said(MADE))
  assertEquals(
    said(WAITING),
    'custom hostname does not CNAME to this zone — it is not added, or ' +
      'not propagated yet',
  )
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
  // A certificate authority that refused says why, and the why is what the
  // person needs — a caa record is theirs to fix.
  let caa = steps({
    ...LIVE,
    ssl: {
      status: 'pending_validation',
      validation_errors: [{ message: 'caa_error: pki.goog' }],
    },
  }, true)
  assertEquals(caa[3].state, 'error')
  assertEquals(caa[3].said, 'caa_error: pki.goog')
  assertEquals(stageOf(caa), 'error')
})

test('a word Cloudflare has not shown us yet is said, not assumed', () => {
  // Never `done` on a guess: an unknown word waits, carrying itself.
  let odd = steps({ ...LIVE, status: 'pending_migration' }, true)
  assertEquals(odd[2].state, 'waiting')
  assertEquals(odd[2].said, 'Cloudflare says pending migration')
  // Every timeout says the same thing, and the list of them grows.
  let out = steps({ ...LIVE, ssl: { status: 'issuance_timed_out' } }, true)
  assertEquals(out[3].state, 'error')
  assertEquals(stageOf(out), 'error')
  // And the two ends of giving up are named with the verb that fixes them.
  for (let status of ['moved', 'deleted', 'blocked']) {
    assertEquals(stageOf(steps({ ...LIVE, status }, true)), 'error')
  }
  assert(/attach/.test(steps({ ...LIVE, status: 'moved' }, true)[2].said))
})

test('the lines an agent reads out say the order of the wait', () => {
  let said = reading(steps(WAITING, true)).split('\n')
  assertEquals(said.length, 4)
  assert(said[1].startsWith('… dns:'), said[1])
  assertEquals(
    reading(steps(LIVE, true)).split('\n').filter((l) => l[0] == '✓')
      .length,
    4,
  )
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

test('a refusal from Cloudflare is answered in its own words', async () => {
  let said = ''
  try {
    await recorded(
      () =>
        Response.json({
          success: false,
          errors: [{ code: 1406, message: 'duplicate custom hostname found.' }],
          result: null,
        }, { status: 409 }),
      () => provision(zone, 'probe.example.com'),
    )
  } catch (e) {
    said = (e as Error).message
  }
  assertEquals(said, 'cloudflare: duplicate custom hostname found.')
})
