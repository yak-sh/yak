// An app's store loses the description rows an earlier deploy wrote, reading
// past the view that derives them, and keeps its own rows and lens package.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { graph, identityEid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { DESCRIBED } from '@yaks/platform/listing'
import { whole } from '@yaks/query'
import { packageEid } from '@yaks/lens'
import { ram } from '@yaks/ram'
import { loadVocab, metaDoc, type VocabDoc } from '@yaks/vocab'
import { codeDoc } from '../../packages/code/vocab.ts'
import { plugins as describes } from '@yaks/code/graph'
import { docs as lensDocs } from '../../packages/lens/vocab.ts'
import { describedRule } from './described-move.ts'

let entity = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
  },
}
let app: VocabDoc = {
  label: '@t/trip',
  $defs: {
    outing: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: { day: { type: 'string' } },
    },
  },
}
let vocab = loadVocab(
  [entity, edgeDoc, docDoc, codeDoc, metaDoc, ...lensDocs, app],
  [edgeKeywords],
)
// The store as an earlier deploy left it, described in rows, and as it is
// served now, deriving its description when read.
let storage = ram(vocab)
let g = graph({ vocab, storage, plugins: [edges(vocab), ...describes()] })
let rows = await Promise.all(
  DESCRIBED.filter((c) => c != '_vocab').map((c) => g.read(whole(`.${c}&*`))),
)
await g.apply([
  ...rows.flat(),
  { entity: { eid: derivedEid('_vocab') }, _vocab: { hash: 'old' } },
], { trusted: true })
let own = packageEid('@t/lens')
await g.apply([
  { entity: { eid: 'mine' }, doc: { title: 'Lisbon' }, outing: { day: 'mon' } },
  { entity: { eid: own }, _namespace: { name: '@t/lens' } },
  {
    entity: { eid: identityEid('_lens', [own, '1']) },
    _lens: { package: own, step: 1 },
  },
], { trusted: true })

let held = async () => (await g.read(describedRule.find, { native: true }))
let sweep = async () => {
  let patch = (await held()).flatMap((row) => describedRule.move(row))
  if (patch.length) await g.apply(patch, { trusted: true })
  return patch.length
}

test('the description rows go, and the person’s rows and the lens package stay', async () => {
  let before = await held()
  assertEquals(before.length > 20, true)
  assertEquals(before.some((b) => b.entity.eid == own), false)
  assertEquals(await sweep(), before.length)
  assertEquals(await held(), [])
  assertEquals((await g.get([own], undefined, { native: true })).length, 1)
  assertEquals(
    (await g.read('.doc', { native: true })).map((b) => b.entity.eid),
    ['mine'],
  )
  assertEquals((await g.read('._comp.name=outing')).length, 1)
})
