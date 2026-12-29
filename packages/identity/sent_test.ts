import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { keyed } from '@yaks/key'
import { keyDoc, keyKeywords } from '@yaks/key/vocab'
import { mailDoc } from '@yaks/mail'
import { platformLetters } from '@yaks/mail/platform-letter'
import { sentTo, told } from '@yaks/mail/sent'
import { phoneDoc } from '@yaks/phone'
import { ram } from '@yaks/ram'
import type { Built } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { platformSent } from './sent.ts'
import { codeLetter, shopLetter } from './signin.ts'

let AT = '2026-12-29T12:00:00.000Z'
let EMAIL = 'ada@example.test'
let EARLIER = 'earlier@example.test'
let OTHER = 'bea@example.test'
let NUMBER = '+12695550142'
let vocab = loadVocab([docDoc, kernelDoc, keyDoc, mailDoc, phoneDoc, {
  $defs: {
    person: { component: true, type: 'object' },
    signin_email: { component: true, type: 'object', key: true },
  },
}], [keyKeywords])
let g = graph({ storage: ram(vocab), vocab })
let { letterRows } = platformLetters({
  reply: () => 'hello@example.test',
  apply: (_, rows) => Promise.resolve(g.apply(rows)),
})
let signin = letterRows(
  codeLetter(EMAIL, '123456', 'https://example.test/one'),
  {},
  AT,
)
let shop = letterRows(
  shopLetter(EMAIL, '234567', 'https://example.test/two', 'A Shop'),
  {},
  AT,
)
await g.apply([
  {
    entity: { eid: 'ada' },
    person: {},
    email: { address: EMAIL },
    phone: { number: NUMBER },
  },
  { entity: { eid: 'bea' }, person: {}, email: { address: OTHER } },
  keyed('signin_email', 'ada', EARLIER),
  ...signin,
  ...shop,
  ...letterRows(
    {
      to: EARLIER,
      subject: 'Confirm removal',
      body: 'A removal was requested: https://example.test/confirm?t=private',
    },
    {},
    AT,
  ),
  ...letterRows(
    { to: OTHER, subject: 'Private to Bea', body: 'other account' },
    {},
    AT,
  ),
  {
    entity: { eid: 'start' },
    text: { to: NUMBER, at: '2026-12-29T12:01:00Z' },
    doc: { body: 'You subscribed.' },
  },
], { trusted: true })
let read = (q: Built) => Promise.resolve(g.read(q))

test('platform email and SMS appear together only for the verified recipient, without codes or actionable links', async () => {
  equal(await platformSent(read, vocab, 'ada', [OTHER]), undefined)
  let extra = (await platformSent(read, vocab, 'ada', [NUMBER]))!
  let h = await sentTo(extra.sources, extra.handles, { now: AT })
  equal(h.rows.length, 2)
  let words = told(h)
  for (
    let visible of ['Confirm removal', '[link omitted]', 'You subscribed.']
  ) {
    equal(words.includes(visible), true)
  }
  for (let hidden of ['123456', '234567', 't=private', 'Private to Bea']) {
    equal(words.includes(hidden), false)
  }
})

test('both platform sign-in letter templates are marked on their actual saved envelopes', () => {
  equal(
    [signin[1].mail, shop[1].mail].map((m) =>
      (m as { sign_in?: boolean }).sign_in
    ),
    [true, true],
  )
})
