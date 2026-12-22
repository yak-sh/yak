// A native run a spawn started tells whoever started it when its turn ends,
// as an outside run's exit does; a harness child is told to its parent by the
// runner instead.

import { line } from '@yaks/query'
import { type Bundle, graph } from '@yaks/graph'
import { signed } from '@yaks/graph/provenance'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { idDoc, idKeywords } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { processDoc } from '@yaks/process/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { equal, test } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { statusComputed } from './state.ts'
import { sessions } from './plugin.ts'
import { finished } from './finished.ts'

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  provenanceDoc,
  docDoc,
  modelDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  processDoc,
  taskDoc,
  edgeDoc,
], [kernelKeywords, idKeywords, edgeKeywords])

// A locus that spawned a native run on a task, the run's turn settled with
// its report, and what that end published.
let ended = async (run: Bundle, ...after: Bundle[]) => {
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions()],
  })
  let s = run.entity.eid
  await g.apply([
    { entity: { eid: 'locus' }, session: { id: 'locus' } },
    { entity: { eid: 'gate' }, task: {}, doc: { title: 'Fix the gate' } },
    ...signed([
      { entity: { eid: 'call' }, call: { args: { task: 'gate' } } },
      run,
      { entity: { eid: 'gate' }, claim: { session: s } },
    ], { via: 'locus' }),
    { entity: { eid: 'in' }, entry: { session: s }, content: { body: 'Go' } },
    { entity: { eid: 'ask' }, entry: { session: s }, ask: { through: 'in' } },
    {
      entity: { eid: 'out' },
      entry: { session: s },
      content: { body: 'Fixed the gate.' },
      output: { source: 'ask' },
    },
  ], { trusted: true })
  await finished(g, s)
  // A checkpoint written after its report tells the same turn no second time.
  await g.apply([{
    entity: { eid: 'after' },
    entry: { session: s },
    content: { body: 'Checkpoint' },
    notice: {},
  }], { trusted: true })
  await finished(g, s)
  for (let row of after) {
    await g.apply([row], { trusted: true })
    await finished(g, s)
  }
  return await g.read(line`.knock *`)
}

test('a native run a spawn started reports its turn on its task and to its starter, once', async () => {
  let [told, ...more] = await ended({
    entity: { eid: 'run' },
    session: { source: 'call' },
    native: {},
  })
  equal(more, [])
  equal(told.comment, { target: 'gate' })
  equal(told.knock, { target: 'locus', outcome: 'open', about: 'gate' })
  equal(
    String((told.doc as { body?: string }).body).endsWith('Fixed the gate.'),
    true,
  )
})

test('a result that lands after a stop or a failure reports it no second time', async () => {
  let run = {
    entity: { eid: 'run' },
    session: { source: 'call' },
    native: {},
  }
  let entry = (eid: string, rest: Record<string, unknown>) => ({
    entity: { eid },
    entry: { session: 'run' },
    ...rest,
  })
  let late = entry('late', {
    result: { call: 'shell' },
    content: { body: 'exit 0' },
  })
  let outcomes = async (...end: Bundle[]) =>
    (await ended(
      run,
      entry('shell', { call: { args: {} } }),
      ...end,
      late,
    )).map((b) => (b.knock as { outcome: string }).outcome)
  equal(await outcomes(entry('stop', { stop: {} })), ['open', 'stopped'])
  equal(
    await outcomes(
      entry('lost', {
        exception: { type: 'Error', value: 'lost' },
        content: { body: 'lost' },
      }),
    ),
    ['open', 'failed'],
  )
})

test('a harness child, or a run no spawn started, publishes nothing', async () => {
  equal(
    await ended({
      entity: { eid: 'run' },
      session: { source: 'call' },
      native: {},
      spawned: { parent: 'locus' },
    }),
    [],
  )
  equal(
    await ended({ entity: { eid: 'run' }, session: {}, native: {} }),
    [],
  )
})
