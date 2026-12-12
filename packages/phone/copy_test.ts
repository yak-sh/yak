// The owner's copy of texts: what goes out and what comes back reaches him as
// letters, one thread per conversation.

import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { effects as registry } from '@yaks/effects'
import { docDoc, docs } from '@yaks/doc'
import { loadVocab } from '@yaks/vocab'
import { mailDoc } from '@yaks/mail'
import { arrivalEid, consentEid, kept, phoneDoc } from './mod.ts'
import { effects } from './effects.ts'
import { copyEid } from './copy.ts'

let NEAL = '+12695550142', JEFF = '+12695550199', OURS = '+12695550100'
let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
fx.handle(effects(null, {
  sender: { via: 'stash' },
  copy: ['jeff@yak.sh'],
  copyFrom: 'texts@bot.example',
}))
let g = graph({ storage: ram(vocab), vocab, plugins: [fx, docs()] })
let get = async (eid: string) => (await g.get([eid]))[0] as Bundle | undefined
let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

let person = (eid: string, title: string, number: string): Bundle[] => [
  { entity: { eid }, doc: { title }, phone: { number } },
  {
    entity: { eid: consentEid(eid) },
    sms_consent: { person: eid, consent: 'Text me.', at: '2026-12-01T00:00Z' },
  },
]
let out = (eid: string, to: string, body: string): Bundle => ({
  entity: { eid },
  doc: { body },
  text: { from: OURS },
  deliver: { to },
})
let back = (id: string, from: string, text: string, at: string) =>
  kept({ id, from, to: OURS, text, at, rcs: false, media: [] }, [])

await g.apply([
  ...person('neal', 'Neal', NEAL),
  ...person('jeff', 'Jeff', JEFF),
  { entity: { eid: 'jeff' }, email: { address: 'jeff@yak.sh' } },
], { trusted: true })
await g.apply([out('to-neal', 'neal', 'Your proofs are ready.')], {
  trusted: true,
})
await g.apply(back('n1', NEAL, 'Looks great!', '2999-01-01T00:00:00Z'), {
  trusted: true,
})
await g.apply([
  out('to-jeff', 'jeff', 'Deployed.'),
  ...back('j1', JEFF, 'Thanks.', '2999-01-01T00:00:01Z'),
], { trusted: true })

test('a text sent to somebody is copied to the owner once delivered', async () => {
  let copy = await get(copyEid('to-neal'))
  equal(comp(copy, 'deliver').to, 'jeff')
  equal(comp(copy, 'mail').from, 'texts@bot.example')
  equal(comp(copy, 'doc').title, `Texts with Neal (${NEAL})`)
  equal(
    comp(copy, 'doc').body,
    `${OURS} texted Neal (${NEAL}) (to-neal):\n\nYour proofs are ready.`,
  )
})

test('their answer is copied in the same thread', async () => {
  let copy = await get(copyEid(arrivalEid('n1')))
  equal(comp(copy, 'doc').title, `Texts with Neal (${NEAL})`)
  equal(comp(copy, 'mail').reply_to, copyEid('to-neal'))
  equal(String(comp(copy, 'doc').body).endsWith('Looks great!'), true)
})

test('texts with the owner himself are not copied', async () => {
  equal(await get(copyEid('to-jeff')), undefined)
  equal(await get(copyEid(arrivalEid('j1'))), undefined)
})
