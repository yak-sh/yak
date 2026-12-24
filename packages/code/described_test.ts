// A graph describes the vocabulary it is served with, as that vocabulary
// changes over one store.

import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { type Comp, graph, identityEid } from '@yaks/graph'
import { derivedEid, mint } from '@yaks/graph/identity'
import { gitDoc } from '@yaks/git'
import { fileDoc } from '@yaks/file/vocab'
import { ram } from '@yaks/ram'
import {
  labelled,
  loadVocab,
  metaDoc,
  type PropSchema,
  type VocabDoc,
} from '@yaks/vocab'
import { codeDoc } from './vocab.ts'
import { plugins } from './graph.ts'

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
let base = [entity, edgeDoc, fileDoc, gitDoc, docDoc, codeDoc, metaDoc]

let note = (properties: Record<string, PropSchema>, before = ['doc']) => ({
  component: true,
  type: 'object',
  kind: true,
  before,
  properties,
})
let p = (props: Record<string, PropSchema>, before?: string[]): VocabDoc => ({
  label: '@t/p',
  description: 'Notes.',
  $defs: { note: note(props, before) },
})
let q: VocabDoc = {
  label: '@t/q',
  $defs: {
    note: {
      component: true,
      extends: true,
      properties: { c: { type: 'boolean' } },
    },
    note_tidy: { effect: true, created: ['note'], description: 'tidy a note' },
  },
}

// One store, each graph over it served with its own vocabulary, as a server
// restarted over new code is.
let store = (held: VocabDoc[] = []) => {
  let storage = ram(loadVocab([...base, ...held], [edgeKeywords]))
  return (docs: VocabDoc[]) => {
    let vocab = loadVocab([...base, ...docs], [edgeKeywords])
    return graph({ storage, vocab, plugins: [edges(vocab), ...plugins()] })
  }
}

test('a graph describes what it is served with, and stops describing what it is not', async () => {
  let serve = store()
  let g = serve([p({ a: { type: 'string' }, b: { type: 'number' } }), q])
  let titles = async (q: string) =>
    (await g.read(whole(`${q} ?doc`))).map((b) =>
      (b.doc as Comp).title as string
    )
  let eids = async (q: string) =>
    (await g.read(whole(q))).map((b) => b.entity.eid)
  let note = identityEid('_comp', ['note'])
  let kind = identityEid('_kind', ['note'])
  let befores = async () => (await eids(`._before .edge.from=${kind}`)).length
  // The fixtures' own documents are namespaces by their `$id`, unlabelled.
  let labels = async () => (await titles('._namespace')).filter(Boolean)

  assertEquals(await labels(), ['@t/p', '@t/q'])
  let [pkg] = await g.read('._namespace.name=@t/p ?doc')
  assertEquals((pkg.doc as Comp).body, 'Notes.')
  assertEquals(await titles('._comp.namespace._namespace.name=@t/p'), ['note'])
  assertEquals((await titles('._prop.comp._comp.name=note')).sort(), [
    'note.a',
    'note.b',
    'note.c',
  ])
  assertEquals(await titles('._prop.namespace._namespace.name=@t/q'), [
    'note.c',
  ])
  assertEquals(await titles('._effect.namespace._namespace.name=@t/q'), [
    'note_tidy',
  ])
  assertEquals(await titles('._kind.namespace._namespace.name=@t/p'), ['note'])
  assertEquals(await befores(), 1)
  assertEquals((await eids(`.refs=${note}`)).length, 4)
  assertEquals(await eids(`.entity.eid=${note}`), [note])
  assertEquals(await eids(`.entity.eid=${note}&.note`), [])
  assertEquals(((await g.get([note], ['_comp']))[0]._comp as Comp).name, 'note')
  // Nothing of it is stored.
  assertEquals(await g.read('._comp', { native: true }), [])

  // A property, a `before` and a package no longer served are gone.
  g = serve([p({ a: { type: 'string' } }, [])])
  assertEquals(await titles('._prop.comp._comp.name=note'), ['note.a'])
  assertEquals(await labels(), ['@t/p'])
  assertEquals(await titles('._effect.name=note_tidy'), [])
  assertEquals(await befores(), 0)
  g = serve([])
  assertEquals(await titles('._comp.name=note'), [])
  assertEquals(await titles('._kind.name=note'), [])
})

test('a description reads past stored copies, and keeps a namespace the graph names', async () => {
  let g = store()([p({ a: { type: 'string' } })])
  let note = identityEid('_comp', ['note'])
  let own = labelled(derivedEid).namespace('@t/own')
  let fresh = await g.read('._comp.name=note ?doc')
  await g.apply([
    {
      entity: { eid: identityEid('_comp', ['gone']) },
      _comp: { name: 'gone' },
    },
    { entity: { eid: note }, doc: { title: 'stale' } },
    { entity: { eid: own }, _namespace: { name: '@t/own' } },
  ], { trusted: true })
  assertEquals(await g.read('._comp.name=gone'), [])
  assertEquals(await g.read('._comp.name=note ?doc'), fresh)
  assertEquals((await g.read('._namespace.name=@t/own')).length, 1)
})

test('a query requiring a component no description wears is left to storage', async () => {
  let docs = [p({ about: { type: 'string', ref: 'entity' } })]
  let g = store(docs)(docs)
  let note = identityEid('_comp', ['note'])
  let viewed = async (q: string) => !!await g.view(whole(q))
  assertEquals(await viewed(`.entity.eid=${note}`), true)
  assertEquals(await viewed(`.note.about=${note}`), false)
  assertEquals(await viewed(`?note&.entity.eid=${note}`), true)
  await g.apply([{ entity: { eid: mint() }, note: { about: note } }])
  assertEquals((await g.read(whole(`.note.about=${note}`))).length, 1)
})

test('a renamed word keeps its row', async () => {
  let ids = { comp: mint(), prop: mint() }
  let named = (comp: string, prop: string): VocabDoc => ({
    label: '@t/p',
    $defs: {
      [comp]: {
        $id: `urn:uuid:${ids.comp}`,
        component: true,
        properties: { [prop]: { $id: `urn:uuid:${ids.prop}`, type: 'string' } },
      },
    },
  })
  let serve = store()
  let labels = async (doc: VocabDoc) => {
    let g = serve([doc])
    let [c] = await g.get([ids.comp], ['_comp'])
    let [p] = await g.get([ids.prop], ['_prop'])
    let prop = p._prop as Comp
    return [(c._comp as Comp).name, prop.name, prop.comp]
  }
  assertEquals(await labels(named('jar', 'label')), ['jar', 'label', ids.comp])
  assertEquals(await labels(named('pot', 'name')), ['pot', 'name', ids.comp])
})
