// Work that quotes the graph's person cites the words where they said them.
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { edgeDoc } from '@yaks/edge'
import { kernelDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { memoryDoc } from './comp.ts'
import { citing } from './effects.ts'

let vocab = loadVocab([kernelDoc, provenanceDoc, docDoc, edgeDoc, memoryDoc, {
  $defs: {
    person: { component: true, kind: true, type: 'object' },
    task: { component: true, kind: true, type: 'object' },
    entry: { component: true, type: 'object' },
    content: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string' } },
    },
    commit: {
      component: true,
      type: 'object',
      properties: { message: { type: 'string' } },
    },
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
let write = (day: number, by: string, ...rows: Bundle[]) =>
  g.apply(rows.map((b) => ({ ...b, $actor: { by } })), {
    trusted: true,
    now: `2026-01-0${day}T00:00:00.000Z`,
  })
let entry = (eid: string, body: string): Bundle => ({
  entity: { eid },
  entry: {},
  content: { body },
})
let task = (eid: string, body: string): Bundle => ({
  entity: { eid },
  task: {},
  doc: { title: eid, body },
})

await g.apply([
  { entity: { eid: 'ada' }, person: {}, doc: { title: 'Ada Lovelace' } },
  { entity: { eid: 'bot' }, doc: { title: 'a script' } },
], { trusted: true })
await write(
  1,
  'ada',
  entry('dot', 'also, "Saved" state should still be a green dot'),
)
await write(1, 'ada', entry('label', 'something went wrong'))
await write(2, 'bot', entry('echo', 'state should still be a green dot'))
await write(
  5,
  'bot',
  task('quotes', 'Ada: "also, “Saved” state should still\nbe a green dot".'),
  task('unnamed', 'It said "state should still be a green dot".'),
  task('error', 'Ada saw "something went wrong" here.'),
  {
    entity: { eid: 'sha' },
    commit: { message: 'Green\n\nAda:\n\n> should still be a green dot' },
  },
  {
    entity: { eid: 'note' },
    comment: { target: 'error' },
    doc: { body: 'Ada, again: "state should still be a green dot"' },
  },
)

let links = async (eid: string) => {
  let [row] = await g.get([eid])
  return (await citing(g, row, 'ada')).map((b) => {
    let { from, to } = b.edge as Comp
    return [from, to]
  })
}

test('a task and a commit cite the words they quote, whole or in part', async () => {
  equal(await links('quotes'), [['quotes', 'dot']])
  equal(await links('sha'), [['sha', 'dot']])
})

test('a comment cites for the task it is on', async () => {
  equal(await links('note'), [['error', 'dot']])
})

test('a quote of nobody named, or a stale short label, cites nothing', async () => {
  equal(await links('unnamed'), [])
  equal(await links('error'), [])
})

test('a link already there is not written again', async () => {
  let [row] = await g.get(['sha'])
  await write(6, 'bot', ...await citing(g, row, 'ada'))
  equal(await links('sha'), [])
})
