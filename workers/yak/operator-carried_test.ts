// Calls a talking model's own line carries (@yaks/operator/operator-carried):
// its webhook door's refusals.
import { equal, test } from '@yaks/testing'
import { OPENAI } from '@yaks/speech'
import { preparedPlatform as platform } from './testing.ts'
import { stamp } from './directory.ts'
import { endpoints } from './endpoints.ts'
import type { Ticket } from '@yaks/operator/operator-call-words'
import { carriedDoor } from '@yaks/operator/operator-carried'
import { callsHost } from './calls-host.ts'

let KEY = 'a probe key'
let enc = new TextEncoder()
let b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))

// OpenAI's API, keeping what it was asked.
let asked: { path: string; body: string }[] = []
let openai = endpoints(globalThis).open(async (req) => {
  asked.push({ path: new URL(req.url).pathname, body: await req.text() })
  return new Response(null)
})

// The webhook OpenAI rings, signed as Standard Webhooks signs it.
let rung = async (event: object, key = KEY) => {
  let body = JSON.stringify(event), at = String(Math.floor(Date.now() / 1000))
  let mac = await crypto.subtle.sign(
    'HMAC',
    await crypto.subtle.importKey(
      'raw',
      enc.encode(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    ),
    enc.encode(`wh_1.${at}.${body}`),
  )
  return new Request('https://yaks.app/openai/calls', {
    method: 'POST',
    headers: {
      'webhook-id': 'wh_1',
      'webhook-timestamp': at,
      'webhook-signature': `v1,${b64(mac)}`,
    },
    body,
  })
}

let incoming = (from: string, asserted?: string) => ({
  type: 'realtime.call.incoming',
  data: {
    call_id: 'rtc_1',
    sip_headers: [
      { name: 'From', value: `"Caller" <sip:${from}@sip.x>` },
      ...asserted ? [{ name: 'P-Asserted-Identity', value: asserted }] : [],
    ],
  },
})

test('the door takes only a signed webhook, and refuses a call from anyone the platform does not know', async () => {
  let p = platform('carried', {
    PHONE_SENDER: { via: 'telnyx', number: '+18663141594' },
    TELNYX_API_KEY: 'a-key',
    OPENAI_VOICE_KEY: 'k1',
    OPENAI_CALLS_SECRET: `whsec_${btoa(KEY)}`,
    SPEECH_API: openai.url,
  })
  await stamp(p.env, {
    entities: [{ entity: { eid: crypto.randomUUID() }, person: {} }],
  })
  let door = async (req: Request) =>
    (await carriedDoor(req, callsHost(p.env), OPENAI)).status
  asked.length = 0
  equal(await door(await rung(incoming('+12695550199'), 'another key')), 401)
  equal(await door(await rung({ type: 'realtime.call.ended' })), 204)
  equal(asked, [])
  equal(await door(await rung(incoming('+12695550199'))), 204)
  equal(asked, [{
    path: '/v1/realtime/calls/rtc_1/reject',
    body: '{"status_code":486}',
  }])
})

// A call from Ana, the trunk asserting her number as `asserted` (or not at
// all), is picked up attested only on a line whose config says its
// attestation is proven (`attests`). Until it does, a forged verstat vouches
// nobody.
let vouching = (attests?: string) => async () => {
  let ANA = '+12695550143', OTHER = '+12695550144'
  let tickets: Ticket[] = []
  let p = platform(attests ? 'carried-vouched' : 'carried-forged', {
    PHONE_SENDER: { via: 'telnyx', number: '+18663141594' },
    TELNYX_API_KEY: 'a-key',
    OPENAI_VOICE_KEY: 'k1',
    OPENAI_CALLS_SECRET: `whsec_${btoa(KEY)}`,
    ...attests ? { OPENAI_CALLS_ATTESTS: attests } : {},
    SPEECH_API: openai.url,
    BUILDER: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (req: Request) => {
          tickets.push(JSON.parse(req.headers.get('x-yak-call')!))
          return Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
  })
  let ana = crypto.randomUUID(), own = crypto.randomUUID()
  await stamp(p.env, {
    entities: [
      { entity: { eid: ana }, person: {}, phone: { number: ANA } },
      { entity: { eid: own }, space: { slug: 'ana', store: 'ana' } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: ana, space: own, role: 'owner' },
      },
    ],
  })
  let said = (number: string, verstat: string) =>
    `"Ana" <sip:${number}@sip.telnyx.com;verstat=${verstat}>`
  let cases: [string | undefined, true | undefined][] = [
    [said(ANA, 'TN-Validation-Passed'), true],
    [said(ANA, 'TN-Validation-Passed-B'), undefined],
    [said(OTHER, 'TN-Validation-Passed'), undefined],
    [undefined, undefined],
  ]
  for (let [asserted, attested] of cases) {
    tickets.length = 0
    let req = await rung(incoming(ANA, asserted))
    equal((await carriedDoor(req, callsHost(p.env), OPENAI)).status, 204)
    equal(
      tickets.map((t) => [t.from, t.attested]),
      [[ANA, attests ? attested : undefined]],
    )
  }
}

test(
  'a call is picked up as attested only where the trunk vouched for the number calling, on a line whose config says that is proven',
  vouching('true'),
)

test(
  'a forged verstat vouches nobody on a line whose config does not say its attestation is proven',
  vouching(),
)
