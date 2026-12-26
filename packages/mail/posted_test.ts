// How often a letter reaches its provider when a handover fails, counted
// through the pool that reschedules it.
import { docs } from '@yaks/doc'
import { effectDoc, effects as registry } from '@yaks/effects'
import { type Comp, graph } from '@yaks/graph'
import { Unsent, Unsure } from '@yaks/host/senders'
import type { Observation } from '@yaks/outside'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { mailbox } from './plugin.ts'
import { posted } from './posted.ts'
import { sending } from './send.ts'
import { club } from './testing.ts'

let vocab = loadVocab([...club.docs, effectDoc])

let taken = () => ({})
let failing = (error: Error) => () => {
  throw error
}
let unconnected = failing(new TypeError('client error (Connect): refused'))
let dropped = failing(new TypeError('connection closed'))
let limited = failing(new Unsent('HTTP 429'))
let down = failing(new Unsure('HTTP 503', 1000))

// A letter handed to a provider that gives each of `answers` in turn, then
// left to the pool for ten minutes: the keys it was asked under, what the
// observer heard, and the letter's outcome.
let delivered = async (once: boolean, answers: (() => object)[]) => {
  let time = clock(Date.parse('2026-09-05T12:00:00.000Z'))
  let keys: (string | undefined)[] = [], heard: (boolean | string)[] = []
  let fx = registry(vocab, {
    write: (b) => g.apply(b, { trusted: true }),
    report: () => {},
    owes: 'declared',
    clock: time,
  })
  fx.handle({
    mail_post: sending({
      now: () => new Date(time.now()).toISOString(),
      sender: {
        ...once ? { once: () => true } : {},
        send: (m) =>
          posted({ service: 'post', name: 'send' }, async () => {
            keys.push(m.key)
            return await (answers[keys.length - 1] ?? taken)()
          }, {
            observe: (e: Observation) =>
              void heard.push(e.kind == 'answered' ? e.kind : e.transient),
          }),
      },
    }),
  })
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [fx, docs(), mailbox({ domain: 'books.example' })],
  })
  await g.apply([
    { entity: { eid: 'ana' }, email: { address: 'ana@example.com' } },
    {
      entity: { eid: 'letter' },
      doc: { title: 'Potluck', body: 'Bring a dish.' },
      mail: { from: 'hello@books.example' },
      deliver: { to: 'ana' },
    },
  ], { trusted: true })
  for (let i = 0; i < 10; i++) {
    await fx.work(g, undefined, { passes: 1 })
    await fx.idle()
    await time.advance(60_000)
  }
  fx.stop()
  let [row] = await g.read(line`.entity.eid=${'letter'}`)
  return {
    sent: keys.length,
    under: new Set(keys).size,
    heard,
    outcome: row.delivered
      ? 'delivered'
      : row.bounced
      ? 'bounced'
      : (row.deliver as Comp).unsure && (row.deliver as Comp).stopped &&
        'unknown',
  }
}

type Case = [
  string,
  boolean,
  (() => object)[],
  Awaited<ReturnType<typeof delivered>>,
]

for (
  let [what, once, answers, want] of [
    ['a letter taken at once goes once', false, [taken], {
      sent: 1,
      under: 1,
      heard: ['answered'],
      outcome: 'delivered',
    }],
    ['a letter that never left goes again', false, [unconnected, limited], {
      sent: 3,
      under: 3,
      heard: [true, true, 'answered'],
      outcome: 'delivered',
    }],
    ['one that may have left is never sent again without a key', false, [
      dropped,
    ], { sent: 1, under: 1, heard: [true], outcome: 'unknown' }],
    ['nor after a 5xx', false, [down], {
      sent: 1,
      under: 1,
      heard: [true],
      outcome: 'unknown',
    }],
    ['a provider that takes a key once is asked under the same key', true, [
      down,
      dropped,
    ], {
      sent: 3,
      under: 1,
      heard: [true, true, 'answered'],
      outcome: 'delivered',
    }],
    [
      'a provider that stays down is asked six times in all',
      true,
      Array(9)
        .fill(down),
      {
        sent: 6,
        under: 1,
        heard: Array(6).fill(true),
        outcome: 'unknown',
      },
    ],
  ] as Case[]
) {
  test(what, async () => equal(await delivered(once, answers), want))
}
