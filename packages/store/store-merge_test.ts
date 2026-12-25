import { alive, type Bundle, graph } from '@yaks/graph'
import { mailDoc } from '@yaks/mail'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab, metaDoc, pick } from '@yaks/vocab'
import { appsDoc, kernelDoc } from '@yaks/platform/app-vocab'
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

test('a letter still waiting to be sent is refused, and a settled one moves', () => {
  let mailed = loadVocab([metaDoc, kernelDoc, mailDoc])
  let letter = (eid: string, more: Partial<Bundle> = {}): Bundle => ({
    entity: { eid },
    mail: { from: 'give@yaks.app' },
    deliver: { to: 'ann' },
    ...more,
  })
  let at = '2026-01-02T03:04:05.000Z'
  let rows = [
    letter('waiting'),
    letter('sent', { delivered: { at } }),
    letter('bounced', { bounced: { at, reason: 'no such box' } }),
    letter('draft', { deliver: { to: 'ann', withdrawn: at } }),
  ]
  let out = plan(mailed, [])({ rows })
  equal(out.refused, [{ eid: 'waiting', why: 'unsent', words: ['deliver'] }])
  equal(out.write, rows.slice(1))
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

// The merge itself: two stores in memory and one bucket, each app's uploads
// under its own prefix.
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { bucketObjects } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { provenanceDoc } from '@yaks/provenance'
import { carry } from './store-merge.ts'

let linked = loadVocab([
  metaDoc,
  provenanceDoc,
  kernelDoc,
  pick(appsDoc, ['gift']),
  edgeDoc,
  words,
  { $defs: { cites: { component: true, type: 'object', edge: true } } },
], [edgeKeywords])
let store = () =>
  graph({ storage: ram(linked), vocab: linked, plugins: [edges(linked)] })
let U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let SHA = 'c'.repeat(64)
let made = { at: '2026-01-02T03:04:05.000Z', by: U(9) }

test('a row written again in the target takes back a component it lost', () => {
  let at = (day: string) => ({ at: `2026-12-${day}T00:00:00.000Z` })
  let row = note('n1', 'one', { tag: { name: 'x' }, updated: at('01') })
  let held = [note('n1', 'one', { updated: at('02') })]
  let out = plan(linked, held)({ rows: [row] })
  equal(out.refused, [])
  equal(out.write, [{ entity: { eid: 'n1' }, tag: { name: 'x' } }])
})

test('a merge carries rows, an edge and an upload, and again carries nothing', async () => {
  let from = store(), into = store()
  let { bucket, held } = memoryBucket()
  let objects = bucketObjects(bucket)
  let prefix = { from: 'ada/give/blobs/', into: 'ada/website/blobs/' }
  await objects.put(prefix.from + SHA, new Uint8Array([1, 2, 3, 4]))
  await from.apply([
    {
      entity: { eid: U(1) },
      gift: { fund: U(3), session: 'cs_1', total_cents: 500 },
      created: made,
      updated: made,
    },
    { entity: { eid: U(2) }, note: { text: 'one' }, created: made },
    { entity: { eid: U(3) }, note: { text: 'fund' }, created: made },
    { entity: { eid: U(4) }, edge: { from: U(2), to: U(3) }, cites: {} },
    { entity: { eid: SHA }, blob: { bytes: 4 }, created: made },
    { entity: { eid: U(5) }, attachment: { blob: SHA, mime: 'image/png' } },
  ], { trusted: true, stamp: false })
  await into.apply([{ entity: { eid: U(2) }, note: { text: 'theirs' } }])

  let first = await carry({ from, into, objects, prefix })
  // The target's own row was made at another moment, so its stamp differs too.
  equal(first.refused, [
    { eid: U(2), why: 'differs', words: ['note', 'created'] },
  ])
  equal(first.uploads, { copied: 1, bytes: 4, missing: [] })
  equal(first.moves.gift, 1)
  equal(held.get(prefix.into + SHA), new Uint8Array([1, 2, 3, 4]))
  let [gift] = await into.get([U(1)])
  equal(gift.gift, { fund: U(3), session: 'cs_1', total_cents: 500 })
  equal(gift.created, made)
  equal(gift.updated, made)
  let [link] = await into.read('.cites&*')
  equal(link.entity.eid, (await from.read('.cites&*'))[0].entity.eid)
  equal(link.edge, { from: U(2), to: U(3) })
  equal((await into.get([U(2)]))[0].note, { text: 'theirs' })

  let again = await carry({ from, into, objects, prefix })
  equal(again.moves, {})
  equal(again.uploads, { copied: 0, bytes: 0, missing: [] })
  equal(again.refused, first.refused)
})

test('an upload whose bytes the source lost is named, and its row still moves', async () => {
  let from = store(), into = store()
  let objects = bucketObjects(memoryBucket().bucket)
  await from.apply([{ entity: { eid: SHA }, blob: { bytes: 4 } }])
  let out = await carry({
    from,
    into,
    objects,
    prefix: { from: 'a/', into: 'b/' },
  })
  equal(out.uploads, { copied: 0, bytes: 0, missing: [SHA] })
})

import { survey } from './store-merge.ts'

test('a survey names what the target lacks, and nothing once it is carried', async () => {
  let from = store(), into = store()
  let objects = bucketObjects(memoryBucket().bucket)
  let prefix = { from: 'a/', into: 'b/' }
  await objects.put(prefix.from + SHA, new Uint8Array([1, 2, 3, 4]))
  await from.apply([
    { entity: { eid: U(2) }, note: { text: 'one' }, created: made },
    { entity: { eid: U(3) }, note: { text: 'two' }, created: made },
    { entity: { eid: SHA }, blob: { bytes: 4 }, created: made },
  ], { trusted: true, stamp: false })
  await into.apply([{ entity: { eid: U(2) }, note: { text: 'theirs' } }])

  let before = await survey({ from, into, objects, prefix }, { mail: 'a@b' })
  equal(before.moves, { note: 1, created: 2, blob: 1 })
  equal(before.uploads, { absent: [SHA], bytes: 4 })
  equal(before.stays.mail, 'a@b')
  equal((await into.read('.blob&*')).length, 0)

  await carry({ from, into, objects, prefix })
  let after = await survey({ from, into, objects, prefix })
  equal(after.missing, [])
  equal(after.uploads, { absent: [], bytes: 0 })
  equal(after.refused.map((r) => r.eid), [U(2)])
  equal(after.counts.note, { from: 2, into: 1 })
  equal(after.counts.blob, { from: 1, into: 1 })
})
