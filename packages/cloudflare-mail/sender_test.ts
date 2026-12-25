import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { cloudflare, type Fetch, payload } from './sender.ts'
import { bound } from './binding.ts'
import { senders } from './graph.ts'
import { type Message, Unsent, Unsure } from '@yaks/host/senders'
import type { Observation } from '@yaks/outside'

let m: Message = {
  from: 'hello@books.example',
  to: 'ana@books.example',
  subject: 'Potluck',
  text: 'Bring a dish.',
  html: '<p>Bring a dish.</p>',
}

test('payload: the display name is the local part; a reply carries headers', () => {
  assertEquals(payload(m), {
    from: { address: 'hello@books.example', name: 'hello' },
    to: ['ana@books.example'],
    reply_to: 'hello@books.example',
    subject: 'Potluck',
    text: 'Bring a dish.',
    html: '<p>Bring a dish.</p>',
  })
  assertEquals(payload({ ...m, replyTo: 'a1@x.example' }).headers, {
    'In-Reply-To': '<a1@x.example>',
    References: '<a1@x.example>',
  })
})

test('Cloudflare carries one-click unsubscribe through REST and the binding', async () => {
  let letter = { ...m, unsubscribe: 'https://books.example/leave?t=abc' }
  let seen: unknown
  await bound({
    send: (sent) => {
      seen = sent.headers
      return Promise.resolve({})
    },
  }).send(letter)
  let headers = {
    'List-Unsubscribe': '<https://books.example/leave?t=abc>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
  assertEquals(seen, headers)
  assertEquals(payload(letter).headers, headers)
})

let answers = (body: string, status = 200): [Fetch, string[]] => {
  let seen: string[] = []
  return [
    (url, init) => {
      seen.push(`${init.method} ${url}`)
      seen.push(String(init.body))
      return Promise.resolve(new Response(body, { status }))
    },
    seen,
  ]
}

test('cloudflare: the message id comes back unbracketed', async () => {
  let [call, seen] = answers(
    JSON.stringify({ success: true, result: { message_id: '<a1@x.example>' } }),
  )
  let sender = cloudflare({
    account: 'acct',
    token: 'tok',
    base: 'https://api.test/',
    fetch: call,
  })
  assertEquals(await sender.send(m), { id: 'a1@x.example' })
  assertEquals(
    seen[0],
    'POST https://api.test/accounts/acct/email/sending/send',
  )
  assertEquals(JSON.parse(seen[1]).to, ['ana@books.example'])
})

test('cloudflare: a refusal rejects with what the API said', async () => {
  let [call] = answers('{"success":false,"errors":["no such domain"]}', 403)
  let sender = cloudflare({ account: 'a', token: 't', fetch: call })
  await assertRejects(
    () => sender.send(m),
    Error,
    'send failed (HTTP 403): {"success":false,"errors":["no such domain"]}',
  )
  // and a body that is not JSON at all still reaches the caller
  let [plain] = answers('gateway timeout', 504)
  await assertRejects(
    () => cloudflare({ account: 'a', token: 't', fetch: plain }).send(m),
    Error,
    'HTTP 504',
  )
})

test('cloudflare: a letter that never reached the API rejects as unsent', async () => {
  let failing = (message: string): Fetch => () =>
    Promise.reject(new TypeError(message))
  let send = (call: Fetch) =>
    cloudflare({ account: 'a', token: 't', fetch: call }).send(m)
  let tls = await send(failing(
    'error sending request for url (https://api.cloudflare.com/x): client error (Connect): tls handshake eof',
  )).catch((e) => e)
  assertEquals(tls instanceof Unsent, true)
  assertEquals(tls.retry, { after: 1000 })
  // the API declining to take it yet waits as long as it asks
  let [busy] = answers('{"success":false}', 429)
  let limited: Fetch = (url, init) =>
    busy(url, init).then((r) =>
      new Response(r.body, { status: 429, headers: { 'retry-after': '7' } })
    )
  let later = await send(limited).catch((e) => e)
  assertEquals(later instanceof Unsent, true)
  assertEquals(later.retry, { after: 7000 })
  // a failure after the request may have arrived is a bounce, as before
  let cut = await send(failing('connection closed before message completed'))
    .catch((e) => e)
  assertEquals(cut instanceof Unsent, false)
})

test('a subject-only letter has an empty visible HTML body accepted by the builder schema', async () => {
  let sender = cloudflare({
    account: 'a',
    token: 't',
    fetch: (_url, init) => {
      let body = JSON.parse(String(init?.body))
      // At least one content representation must be nonempty; this is the
      // provider validation that rejected the first real subject-only probe.
      if (!body.text && !body.html) {
        return Promise.resolve(
          Response.json({ success: false }, { status: 400 }),
        )
      }
      assertEquals(body.text, '')
      assertEquals(body.html.replace(/<[^>]*>/g, ''), '')
      assertEquals(body.subject, 'yak mail test')
      return Promise.resolve(
        Response.json({ success: true, result: { message_id: '<empty@x>' } }),
      )
    },
  })
  assertEquals(
    await sender.send({ ...m, subject: 'yak mail test', text: '', html: '' }),
    { id: 'empty@x' },
  )
})

test('the lent sender waits for its account and token, read at every letter', async () => {
  let options: { account?: string; token?: string; fetch?: Fetch } = {}
  let { cloudflare: lent } = senders(null, options)
  assertEquals(
    lent.waiting?.(),
    'waiting for credentials: a cloudflare sender needs `account` and `token`',
  )
  assertEquals((await lent.send(m).catch((e) => e)) instanceof Unsent, true)
  let [call, seen] = answers('{"success":true,"result":{"message_id":"<b>"}}')
  Object.assign(options, { account: 'acct', token: 'tok', fetch: call })
  assertEquals(lent.waiting?.(), undefined)
  assertEquals(await lent.send(m), { id: 'b' })
  assertEquals(seen.length, 2)
})

test("Cloudflare carries a letter's files through REST and the binding", async () => {
  let letter = {
    ...m,
    attachments: [{
      name: 'form.pdf',
      type: 'application/pdf',
      bytes: new Uint8Array([104, 105]),
    }],
  }
  let files = [{
    filename: 'form.pdf',
    type: 'application/pdf',
    disposition: 'attachment',
    content: 'aGk=',
  }]
  assertEquals(payload(letter).attachments, files)
  let seen: unknown
  await bound({
    send: (sent) => {
      seen = sent.attachments
      return Promise.resolve({})
    },
  }).send(letter)
  assertEquals(seen, files)
})

// What `send` rejected as, how often it asked, and what the observer heard.
let failing = async (
  send: (
    asked: () => void,
    observe: (e: Observation) => void,
  ) => Promise<unknown>,
) => {
  let asked = 0, heard: (boolean | string)[] = []
  let error = await send(
    () => void asked++,
    (e) => void heard.push(e.kind == 'answered' ? e.kind : e.transient),
  ).catch((e) => e)
  return [(error as Error).constructor, asked, heard]
}

for (
  let [what, answer, outcome, heard] of [
    ['a 429', () => new Response('', { status: 429 }), Unsent, true],
    ['a 503', () => new Response('', { status: 503 }), Unsure, true],
    [
      'a dropped connection',
      () => {
        throw new TypeError('connection closed')
      },
      Unsure,
      true,
    ],
    ['a 403', () => new Response('{}', { status: 403 }), Error, 'answered'],
  ] as const
) {
  test(`REST: ${what} is one request and ${outcome.name}`, async () => {
    assertEquals(
      await failing((asked, observe) =>
        cloudflare({
          account: 'a',
          token: 't',
          observe,
          fetch: async () => (asked(), await answer()),
        }).send(m)
      ),
      [outcome, 1, [heard]],
    )
  })
}

for (
  let [code, outcome, heard] of [
    ['E_RATE_LIMIT_EXCEEDED', Unsent, true],
    ['E_INTERNAL_SERVER_ERROR', Unsure, true],
    [undefined, Unsure, true],
    ['E_SENDER_NOT_VERIFIED', Error, 'answered'],
  ] as const
) {
  test(`the binding: ${code ?? 'no code'} is one send and ${outcome.name}`, async () => {
    assertEquals(
      await failing((asked, observe) =>
        bound({
          send: () => {
            asked()
            return Promise.reject(Object.assign(new Error('no'), { code }))
          },
        }, { observe }).send(m)
      ),
      [outcome, 1, [heard]],
    )
  })
}
