import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import type { Bundle } from '@yaks/graph'
import { isData, legible, refsIn } from './legible.ts'

let vocab = loadVocab({
  $defs: {
    comment: {
      component: true,
      properties: { target: { type: 'string', ref: 'entity' } },
    },
    web: { component: true, properties: { key: { type: 'string' } } },
  },
})
let eid = '7e75052a-a208-43a6-adc1-62083a212147'
let other = '0e513227-de00-4000-8000-000000000001'
let read = legible(vocab)

test("a reference reads as a handle, and another system's uuid stays whole", () => {
  let row = { entity: { eid }, comment: { target: other }, web: { key: other } }
  equal(
    read([row]),
    `---\nid: "#7e75052aa2"\ncomment: {target: "#0e513227de"}\nweb: {key: ${
      JSON.stringify(other)
    }}`,
  )
  equal(refsIn(vocab, [row]), [other])
})

test('bookkeeping is said only when the call names it', () => {
  let row: Bundle = {
    entity: { eid, archetype: other },
    $actor: { by: other },
    web: { key: 'a' },
  }
  equal(read([row]), '---\nid: "#7e75052aa2"\nweb: {key: a}')
  let all = legible(vocab, { wants: () => true })([row])
  equal([all.includes('archetype:'), all.includes('$actor:')], [true, true])
})

test('strings YAML would read as something else are quoted', () => {
  let web = { a: 'true', b: '@yaks/mail', c: 'x: y', d: '12', e: 'plain words' }
  equal(
    read([{ entity: { eid: 'w' }, web }]),
    '---\nid: w\nweb: {a: "true", b: "@yaks/mail", c: "x: y", d: "12", e: plain words}',
  )
})

test('each query of a batch is read under its number', () => {
  let batch = {
    entity: { eid: '$said' },
    output: {
      source: 'c',
      value: [[{ entity: { eid: 'w' } }], [], { count: 2 }],
    },
  }
  equal(
    read([batch]),
    '# Query 1\n---\nid: w\n# Query 2\nNo rows.\n# Query 3\n{"count":2}',
  )
})

test('a value with words is said as its words, and is not rows', () => {
  let said = {
    entity: { eid: '$said' },
    content: { body: 'Spent $2.' },
    output: { source: 'c', value: { dollars: 2 } },
  }
  equal([read([said]), isData(said)], ['Spent $2.', false])
})

test('words are lines, and are not data', () => {
  let said = {
    entity: { eid: '$said' },
    content: { body: 'Done.' },
    output: {},
  }
  equal([read([said]), isData(said)], ['Done.', false])
})
