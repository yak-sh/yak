// A topic's name as every door writes it: folded on the way in, so a name
// typed in any case or spacing is the name topic_new would have stored; and a
// topic named in prose as `[[Name]]`, linked.
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { topicDoc } from './vocab.ts'
import { plugins } from './graph.ts'

let vocab = loadVocab([docDoc, topicDoc, {
  $defs: { session: { component: true, type: 'object', kind: true } },
}])
let fresh = () => graph({ storage: ram(vocab), vocab, plugins: plugins() })

type G = ReturnType<typeof fresh>
let names = async (g: G) =>
  (await g.read('.topic')).map((b) => (b.topic as Comp).name)

let stored = async (name: string) => {
  let g = fresh()
  await g.apply([{ entity: { eid: '$q' }, topic: { name } }])
  return await names(g)
}

for (
  let [typed, name] of [
    ['Breads', 'breads'],
    ['  Sourdough   Breads ', 'sourdough breads'],
    ['breads', 'breads'],
  ]
) {
  test(`a name written as ${JSON.stringify(typed)} is stored as ${name}`, async () =>
    equal(await stored(typed), [name]))
}

test('a name typed in another case is the one topic, not a second', async () => {
  let g = fresh()
  await g.apply([{ entity: { eid: '$a' }, topic: { name: 'breads' } }])
  await assertRejects(async () =>
    await g.apply([{ entity: { eid: '$b' }, topic: { name: 'Breads' } }])
  )
  equal(await names(g), ['breads'])
})

// `[[Name]]` in prose: swapped for a link to the topic of that name, with a
// `references` edge from the text's entity, and a small topic made where no
// topic has the name.
let linkable = loadVocab(
  [edgeDoc, kernelDoc, docDoc, topicDoc, {
    $defs: { session: { component: true, type: 'object', kind: true } },
  }],
  [edgeKeywords, kernelKeywords],
)
let wiki = () =>
  graph({
    storage: ram(linkable),
    vocab: linkable,
    plugins: [edges(linkable), ...plugins({ vocab: linkable })],
  })

// What a body names after its write: the stored text with each topic's eid
// shown as its title, and the titles its references edges reach.
let written = async (body: string, before: Bundle[] = []) => {
  let g = wiki()
  if (before.length) await g.apply(before)
  await g.apply([{ entity: { eid: '$d' }, doc: { title: 'note', body } }])
  let [d] = await g.read(line`.doc.title=note`)
  let topics = await g.read('.topic&?doc')
  let title = new Map(
    topics.map((t) => [t.entity.eid, (t.doc as Comp).title as string]),
  )
  let refs = await g.read(line`.references&.edge.from=${d.entity.eid}`)
  return {
    body: ((d.doc as Comp).body as string).replace(
      /[0-9a-f-]{36}/g,
      (eid) => title.get(eid) ?? eid,
    ),
    refs: refs.map((e) => title.get((e.edge as Comp).to as string)).sort(),
    topics: topics.map((t) => (t.topic as Comp).name).sort(),
  }
}

let topic = (name: string): Bundle => ({
  entity: { eid: '$' + name },
  topic: { name },
  doc: { title: name },
})

test('[[Name]] with no topic of that name makes one and links to it', async () =>
  equal(await written('[[Laurel Ridge]] plans Pro'), {
    body: '[Laurel Ridge](Laurel Ridge) plans Pro',
    refs: ['Laurel Ridge'],
    topics: ['laurel ridge'],
  }))

test('[[Name]] in any case finds the topic that has the name', async () =>
  equal(await written('a [[church]] and [[Church]]', [topic('Church')]), {
    body: 'a [church](Church) and [Church](Church)',
    refs: ['Church'],
    topics: ['church'],
  }))

test('[[Name]] in code stays as written', async () =>
  equal(await written('write `[[Name]]` to link'), {
    body: 'write `[[Name]]` to link',
    refs: [],
    topics: [],
  }))

test('a topic the same write makes is the one its prose names', async () => {
  let g = wiki()
  await g.apply([
    topic('Organization'),
    {
      entity: { eid: '$d' },
      doc: { title: 'note', body: 'an [[organization]]' },
    },
  ])
  equal(await names(g), ['organization'])
})

let copied = wiki()

test('[[Name]] in a batch written as it is stays as written', async () => {
  let body = 'See [[old-task-slug]]'
  await copied.apply(
    [{ entity: { eid: '$d' }, doc: { title: 'note', body } }],
    { trusted: true, stamp: false },
  )
  let [d] = await copied.read('.doc.title=note')
  equal([(d.doc as Comp).body, await names(copied)], [body, []])
})
