import type { Binding } from '@yaks/cloudflare-mail/binding'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, match, ok, test } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { activeSubscribers, captureSignup, unsubscribe, vocab } from './list.ts'
import { type Mail, sweepGuideEmails } from './mail.ts'

let now = Date.UTC(2026, 11, 12)
let waiting = async (count = 1) => {
  let g = graph({ vocab, storage: ram(vocab) })
  for (let i = 0; i < count; i++) {
    await captureSignup(g, {
      email: `reader${i}@example.com`,
      source: 'waitlist-form',
      ip_hash: null,
      user_agent: null,
      utm: null,
    }, now - count + i)
  }
  let sent: Parameters<Binding['send']>[0][] = []
  let mail: Mail = {
    GUIDE_EMAIL_ENABLED: ' Yes ',
    EMAIL: {
      send: (msg) => {
        sent.push(msg)
        return Promise.resolve({})
      },
    },
  }
  return {
    g,
    sent,
    run: (options?: Mail) => sweepGuideEmails(g, { ...mail, ...options }, now),
  }
}

let first = await waiting()
test('overlapping ticks send one guide with the same opt-out in both bodies and headers', async () => {
  let { g, sent, run } = first
  let [to] = await activeSubscribers(g)
  let url = 'https://printbound.net/unsubscribe?token=' + to.unsubscribe_token
  let [a, b] = await Promise.all([run(), run()])
  equal(a + b, 1)
  equal(sent.length, 1)
  match(sent[0], {
    from: 'hello@printbound.net',
    to: to.email,
    replyTo: 'hello@printbound.net',
    headers: {
      'List-Unsubscribe': `<${url}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })
  for (let body of [sent[0].text, sent[0].html]) {
    for (
      let part of [
        url,
        'https://printbound.net/make-a-picture-book-in-chatgpt',
        'from $34.99 softcover, $49.99 hardcover',
        'hold up to 48 pages',
        'adds $0.30 a page',
        'because you joined the launch list',
        'Yak Shaving LLC (DBA PrintBound)',
        'Sturgis, MI 49091',
      ]
    ) ok(body?.includes(part), part)
  }
})

let retry = await waiting()
test('disabled mail and a failed delivery both leave the guide due', async () => {
  let { run, sent } = retry
  equal(await run({ GUIDE_EMAIL_ENABLED: 'off' }), 0)
  equal(await run({ EMAIL: undefined }), 0)
  let reports: unknown[] = []
  let ERRORS = {
    send: (rows: unknown) => Promise.resolve(void reports.push(rows)),
  }
  let EMAIL = {
    send: () => Promise.reject(new Error('offline for reader0@example.com')),
  }
  equal(await within({ ERRORS }, {}, () => run({ EMAIL })), 0)
  ok(reports.length)
  equal(JSON.stringify(reports).includes('reader0@example.com'), false)
  equal(await run({ EMAIL_FROM: 'books@example.com' }), 1)
  equal(await run(), 0)
  equal(sent.length, 1)
  match(sent[0], { from: 'books@example.com', replyTo: 'hello@printbound.net' })
})

let removed = await waiting()
test('an opt-out suppresses the guide and the launch message', async () => {
  let { g, sent, run } = removed
  let [to] = await activeSubscribers(g)
  await unsubscribe(g, to.unsubscribe_token, now)
  equal(await run(), 0)
  equal(sent, [])
  equal(await activeSubscribers(g), [])
})

let burst = await waiting(26)
test('a burst drains 25 oldest signups, then the remaining one', async () => {
  let { sent, run } = burst
  equal(await run(), 25)
  equal(await run(), 1)
  equal(
    sent.map((m) => m.to),
    Array.from({ length: 26 }, (_, i) => `reader${i}@example.com`),
  )
})
