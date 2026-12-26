import { equal, test, throws } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Binding } from '@yaks/cloudflare-mail'
import { posts } from './config.ts'
import { FROM } from '@yaks/mail/platform-letter'
import { outgoing, sink, transport } from './mail-host.ts'

// A platform letter as the directory's pool hands it to its sender.
let letter = {
  from: FROM,
  name: 'yaks.app',
  to: 'reader@example.com',
  subject: 'Code or feedback',
  text: 'The letter',
  html: '<p>The letter</p>',
  replyAddress: 'hello@yaks.fyi',
}

test('the app mail transport sinks recipients and keeps threading intact', async () => {
  let sent: Parameters<Binding['send']>[0][] = []
  let binding: Binding = {
    send: (letter) => {
      sent.push(letter)
      return Promise.resolve({ messageId: '<receipt>' })
    },
  }
  for (let MAIL_SINK of [undefined, 'owner@example.com']) {
    let receipt = await outgoing({ MAIL: binding, MAIL_SINK }).send({
      from: 'ada.recipes@yaks.fyi',
      to: 'reader@example.com',
      subject: 'Your recipe',
      text: 'The recipe',
      html: '<p>The recipe</p>',
      replyTo: 'previous',
    })
    assertEquals(receipt, { id: 'receipt' })
    assertEquals(sent.at(-1), {
      from: 'ada.recipes@yaks.fyi',
      to: MAIL_SINK ?? 'reader@example.com',
      subject: MAIL_SINK
        ? '[to: reader@example.com] Your recipe'
        : 'Your recipe',
      text: 'The recipe',
      html: '<p>The recipe</p>',
      headers: { 'In-Reply-To': '<previous>', References: '<previous>' },
    })
  }
})

// The fleet's own mailboxes land in the tasks graph, so a letter to them alone
// is not held back: that is how a bot signs in on staging.
test("the sink keeps a letter only when one recipient is not the fleet's", () => {
  let env = { MAIL_SINK: 'owner@example.com' }
  let held = (to: string | string[], cc?: string) =>
    sink(env, to, 'Code', cc).to == env.MAIL_SINK
  equal(held('pro-check@bot.yak.sh'), false)
  equal(held(['a@bot.yak.sh', 'B@Bot.Yak.Sh']), false)
  equal(held('a@bot.yak.sh', 'reader@example.com'), true)
  equal(held(['a@bot.yak.sh', 'reader@example.com']), true)
  equal(held('reader@example.com'), true)
  equal(sink({}, 'reader@example.com', 'Code').to, 'reader@example.com')
})

// The sink and a local run's printing are the transport's, so the
// directory's pool obeys them for every platform letter.
test('platform letters sink every recipient, including feedback copies', async () => {
  let sent: Record<string, unknown>[] = []
  let original = globalThis.fetch
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)))
    return Promise.resolve(Response.json({ success: true }))
  }) as typeof fetch
  try {
    for (let MAIL_SINK of [undefined, 'owner@example.com']) {
      let { sender } = await transport({
        MAIL_SINK,
        MAIL_TOKEN: 'test',
        CF_ACCOUNT: 'test',
        MAIL_API: 'https://mail.example',
      }, posts.platform)
      for (let to of ['reader@example.com', 'task@example.com']) {
        await sender!.send({ ...letter, to })
        assertEquals(sent.at(-1)?.to, [MAIL_SINK ?? to])
        assertEquals(
          sent.at(-1)?.subject,
          MAIL_SINK ? `[to: ${to}] Code or feedback` : 'Code or feedback',
        )
        assertEquals(sent.at(-1)?.reply_to, 'hello@yaks.fyi')
      }
    }
  } finally {
    globalThis.fetch = original
  }
})

test('a local run prints each letter, sunk as a deploy would sink it', async () => {
  let said: string[] = []
  let print = console.log
  console.log = (line: string) => void said.push(line)
  try {
    for (let MAIL_SINK of [undefined, 'owner@example.com']) {
      let { sender } = await transport({ MAIL_DEV: '1', MAIL_SINK })
      await sender!.send(letter)
    }
  } finally {
    console.log = print
  }
  let printed = (to: string, subject = letter.subject) => ({
    to,
    subject,
    body: letter.text,
    replyTo: letter.replyAddress,
    from: FROM,
    name: letter.name,
  })
  equal(said.map((l) => JSON.parse(l.replace(/^yak-mail /, ''))), [
    printed('reader@example.com'),
    printed('owner@example.com', '[to: reader@example.com] Code or feedback'),
  ])
})

// The binding names a refusal by its code: a rate limit never let the letter
// leave, so the sending effect may try it again; any other refusal may have
// sent it, and bounces.
test('a rate-limited app letter is unsent, any other refusal is not', async () => {
  let refusing = (code: string): Binding => ({
    send: () => Promise.reject(Object.assign(new Error(code), { code })),
  })
  let letter = {
    from: 'ada.recipes@yaks.fyi',
    to: 'reader@example.com',
    subject: 'Your recipe',
    text: 'The recipe',
    html: '<p>The recipe</p>',
  }
  let named = (code: string) =>
    outgoing({ MAIL: refusing(code) }).send(letter).then(
      () => '',
      (e: Error) => e.name,
    )
  assertEquals(await named('E_RATE_LIMIT_EXCEEDED'), 'Unsent')
  assertEquals(await named('E_DELIVERY_FAILED'), 'Error')
})

let message = {
  from: 'ada@yaks.app',
  name: 'Assistant',
  to: 'clerk@example.com',
  cc: 'ada@example.com',
  subject: 'A meeting',
  text: 'Thursday?',
  html: '<p>Thursday?</p>',
  replyTo: 'prior@example.com',
}

test('the host Resend capability sends app and Operator mail through the staging sink', async () => {
  let requests: Record<string, unknown>[] = []
  let sender = outgoing({
    MAIL_VIA: 'resend',
    RESEND_TOKEN: 'sending-only',
    MAIL_SINK: 'sink@example.com',
    MAIL: {
      send: () => {
        throw new Error('Cloudflare must not send')
      },
    } satisfies Binding,
    MAIL_FETCH: (_url, init) => {
      requests.push(JSON.parse(String(init.body)))
      return Promise.resolve(Response.json({ id: 'provider-id' }))
    },
  })
  await sender.send(message)
  equal(requests.length, 1)
  equal(requests[0].from, 'Assistant <ada@yaks.app>')
  equal(requests[0].to, ['sink@example.com'])
  equal(requests[0].cc, undefined)
  equal(requests[0].subject, '[to: clerk@example.com] A meeting')
  equal(requests[0].headers, {
    'In-Reply-To': '<prior@example.com>',
    References: '<prior@example.com>',
  })
})

test('an unconfigured selected sender never falls back to the host binding', async () => {
  let sender = outgoing({
    MAIL_VIA: 'resend',
    MAIL: {
      send: () => {
        throw new Error('Cloudflare must not send')
      },
    } satisfies Binding,
  })
  await throws(() => sender.send(message), 'a resend sender needs `token`')
})
