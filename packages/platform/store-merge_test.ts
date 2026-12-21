import { alive, type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab, metaDoc, pick } from '@yaks/vocab'
import { appsDoc, kernelDoc } from './app-vocab.ts'
import { plan } from './store-merge.ts'

let text = { type: 'string' }
let words = {
  $defs: {
    note: { component: true, type: 'object', properties: { text } },
    tag: { component: true, type: 'object', properties: { name: text } },
  },
}
let vocab = loadVocab([metaDoc, kernelDoc, pick(appsDoc, ['gift']), words])

let A = 'a'.repeat(64), B = 'b'.repeat(64)
let note = (eid: string, t: string, more: Partial<Bundle> = {}): Bundle => ({
  entity: { eid },
  note: { text: t },
  ...more,
})
let upload = (sha: string, bytes: number): Bundle => ({
  entity: { eid: sha },
  blob: { bytes },
})

test('rows the target lacks move under their own eids, counted per component', () => {
  let out = plan(vocab, [])({
    rows: [note('n1', 'one', { tag: { name: 'x' } }), note('n2', 'two')],
  })
  equal(out.moves, { note: 2, tag: 1 })
  equal(out.write.map((b) => b.entity), [{ eid: 'n1' }, { eid: 'n2' }])
  equal(out.refused, [])
  equal(out.skipped, 0)
})

test('a row naming a component the target does not declare is refused whole', () => {
  let out = plan(vocab, [])({
    rows: [note('n1', 'one', { recipe: { serves: 4 } })],
  })
  equal(out.refused, [{ eid: 'n1', why: 'undeclared', words: ['recipe'] }])
  equal(out.moves, {})
})

test('a row naming a property the target does not declare is refused', () => {
  let out = plan(vocab, [])({
    rows: [{ entity: { eid: 'n1' }, note: { text: 'one', colour: 'red' } }],
  })
  equal(out.refused, [
    { eid: 'n1', why: 'undeclared', words: ['note.colour'] },
  ])
})

test('an eid the target holds with different values is refused', () => {
  let out = plan(vocab, [note('n1', 'theirs')])({ rows: [note('n1', 'ours')] })
  equal(out.refused, [{ eid: 'n1', why: 'differs', words: ['note'] }])
  equal(out.write, [])
})

test('an eid the target deleted is refused', () => {
  let held = [{ entity: { eid: 'n1' }, tombstone: {} }]
  let out = plan(vocab, held)({ rows: [note('n1', 'ours')] })
  equal(out.refused, [{ eid: 'n1', why: 'deleted', words: [] }])
})

test('a row the target holds equal is skipped', () => {
  let held = [note('n1', 'one', { tag: { name: 'kept' } })]
  let out = plan(vocab, held)({ rows: [note('n1', 'one')] })
  equal(out.skipped, 1)
  equal(out.write, [])
  equal(out.refused, [])
})

test('a property read back as null is no difference', () => {
  let held = [{ entity: { eid: 'g1' }, gift: { total_cents: 500 } }]
  let out = plan(vocab, held)({
    rows: [{
      entity: { eid: 'g1' },
      gift: { total_cents: 500, invoice: null },
    }],
  })
  equal(out.skipped, 1)
  equal(out.refused, [])
})

test('only the components the target lacks move', () => {
  let out = plan(vocab, [note('n1', 'one')])({
    rows: [note('n1', 'one', { tag: { name: 'x' } })],
  })
  equal(out.write, [{ entity: { eid: 'n1' }, tag: { name: 'x' } }])
  equal(out.moves, { tag: 1 })
})

test('uploads the target lacks are copied, with their bytes', () => {
  let out = plan(vocab, [upload(B, 7)])({
    rows: [{
      entity: { eid: 'use' },
      attachment: { blob: A, mime: 'image/png' },
    }],
    uploads: [upload(A, 4), upload(B, 7)],
  })
  equal(out.uploads, { shas: [A], bytes: 4 })
  equal(out.moves, { attachment: 1, blob: 1 })
  equal(out.skipped, 1)
})

test('monthly gifts, due wakes, the mail address and connections stay', () => {
  let gift = (eid: string, more: Record<string, unknown>): Bundle => ({
    entity: { eid },
    gift: { total_cents: 500, ...more },
  })
  let out = plan(vocab, [])({
    rows: [
      gift('g1', { per: 'month', subscription: 'sub_1' }),
      gift('g2', { per: 'month', subscription: 'sub_1' }),
      gift('g3', {}),
      note('n1', 'one', { wake: { at: '2027-01-01T00:00:00.000Z' } }),
      { entity: { eid: 'w1' }, wake: { at: '2027-02-01T00:00:00.000Z' } },
      { entity: { eid: 'w2' }, wake: { every: '1d' } },
    ],
    mail: 'give@lovedfirst.yaks.app',
    connections: ['stripe'],
  })
  equal(out.stays, {
    gifts: ['sub_1'],
    wakes: ['n1', 'w1'],
    mail: 'give@lovedfirst.yaks.app',
    connections: ['stripe'],
  })
  // Gifts move as rows; a wake does not, and a row that is only a wake has
  // nothing to move.
  equal(out.moves, { gift: 3, note: 1 })
  equal(out.write.some((b) => b.wake), false)
})

// A merge written into a target store, read back as the second plan's `held`.
let merged = {
  rows: [
    note('n1', 'one', { tag: { name: 'x' } }),
    {
      entity: { eid: 'g1' },
      gift: { per: 'month', subscription: 'sub_1', total_cents: 500 },
    },
    { entity: { eid: 'use' }, attachment: { blob: A, mime: 'image/png' } },
  ],
  uploads: [upload(A, 4)],
}
let target = graph({ storage: ram(vocab), vocab })
await target.apply(plan(vocab, [])(merged).write, { trusted: true })
let after = (await target.get(
  [...merged.rows, ...merged.uploads].map((b) => b.entity.eid),
)).filter(alive)

test('planning again after the merge is written moves nothing', () => {
  let again = plan(vocab, after)(merged)
  equal(again.write, [])
  equal(again.moves, {})
  equal(again.refused, [])
  equal(again.uploads, { shas: [], bytes: 0 })
  equal(again.skipped, 4)
  equal(again.stays.gifts, ['sub_1'])
})
