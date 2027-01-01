// The credit watch over given charges: what it keeps of them, and that it
// warns once a month only where the credit would run out before it ends.
import { equal, match, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { docDoc } from '@yaks/doc'
import { notifyDoc } from '@yaks/notify'
import type { CreditReading } from '@yaks/billing/provider-credits'
import { lookCredits } from './credit-watch.ts'

let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})
let vocab = loadVocab([
  pick(kernelDoc, 'entity'),
  pick(docDoc, 'doc'),
  pick(notifyDoc, 'knock'),
], [kernelKeywords])
let PROJECT = crypto.randomUUID()

// Three days of `spent` dollars each, looked at on each of `days`.
let looked = async (spent: number, ...days: string[]) => {
  let g = graph({ vocab, storage: ram(vocab) })
  await g.apply([{ entity: { eid: PROJECT }, doc: { title: 'Ours' } }])
  let kept: CreditReading[] = []
  let doors = {
    charges: () =>
      Promise.resolve(['01', '02', '03'].map((d) => ({
        day: `2026-12-${d}`,
        service: 'Compute Engine',
        cost: spent,
        credit: spent,
      }))),
    keep: (r: CreditReading) => Promise.resolve(kept.push(r)),
  }
  for (let day of days) await lookCredits(g, doors, Date.parse(day), PROJECT)
  let knocks = await g.read('.knock&.fields=knock,doc')
  return { kept, knocks }
}
let steady = await looked(13, '2026-12-05')
let fast = await looked(500, '2026-12-05', '2026-12-06', '2027-01-01')

test('a day of charges is kept as one reading, and a steady rate warns nobody', () => {
  equal(steady.kept, [{
    provider: 'google-cloud',
    through: '2026-12-03',
    used: 39,
    rate: 13,
    services: [{ name: 'Compute Engine', dollars: 39 }],
  }])
  equal(steady.knocks, [])
})

test('credit that would run out early knocks at the project once a month', () => {
  equal(fast.kept.length, 3)
  equal(fast.knocks.length, 2)
  let { knock, doc } = fast.knocks[0] as unknown as {
    knock: { target: string }
    doc: { body: string }
  }
  equal(knock.target, PROJECT)
  // $23,500 left at $500 a day is 47 days from December 3.
  match(doc.body, /runs out on 2027-01-19, before it ends on 2028-11-17/)
})
