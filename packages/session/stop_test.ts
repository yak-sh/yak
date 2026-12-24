// A stop by any name (./stop.ts): what it takes, whose it may be, and what it
// ends that no step in flight says is working.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model/vocab'
import { processDoc } from '@yaks/process/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { storage } from '@yaks/sqlite'
import { taskDoc } from '@yaks/task'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { mem } from '../sqlite/testing.ts'
import { sessionDoc } from './comp.ts'
import { entryStatus } from './reach.ts'
import { sessionDerived } from './status.ts'
import { stopOn, stopSaid } from './stop.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  edgeDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
  processDoc,
  modelDoc,
], [kernelKeywords, edgeKeywords])

let input = (session: string, more: object = {}): Bundle => ({
  entity: { eid: `${session}:in` },
  entry: { session },
  content: { body: 'Check the draft.' },
  ...more,
})

// A task with a run on it, which started a helper; both at work.
let store = async (...more: Bundle[]) => {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  await g.apply([
    { entity: { eid: 'ann' }, hooked: {} },
    { entity: { eid: 'job' }, task: {} },
    { entity: { eid: 'run' }, session: { id: 'run', task: 'job' } },
    {
      entity: { eid: 'helper' },
      session: { id: 'helper' },
      spawned: { parent: 'run' },
    },
    input('run'),
    input('helper'),
    ...more,
  ], { trusted: true })
  return g
}
let stops = async (g: Awaited<ReturnType<typeof store>>) =>
  (await g.read('.stop&.entry')).map((b) => String((b.entry as Comp).session))
    .sort()

let byTask = await store()
let stopped = await stopOn(byTask, 'job', { by: 'ann' })
test('a task stops the session on it, with every helper under it', async () => {
  assertEquals(stopped, { session: 'run', stopped: true })
  assertEquals(await stops(byTask), ['helper', 'run'])
  assertEquals(await stopOn(byTask, 'job', { by: 'ann' }), {
    session: 'run',
    stopped: false,
  })
})

let kept = await store()
test('a session the host says is not the caller’s is not stopped', async () => {
  let none = () => false
  assertEquals(await stopOn(kept, 'job', { by: 'ann' }, none), undefined)
  assertEquals(await stopOn(kept, 'run', { by: 'ann' }, none), undefined)
  await assertRejects(() => stopSaid(kept, 'nobody', { by: 'ann' }))
  assertEquals(await stops(kept), [])
})

// Settled with its task still open: parked, so a dependency finishing would
// start it again.
let parked = await store(
  { entity: { eid: 'parked' }, session: { id: 'parked' } },
  input('parked'),
  {
    entity: { eid: 'parked:out' },
    entry: { session: 'parked' },
    content: { body: 'Waiting on the other task.' },
    output: { source: 'parked:in' },
  },
  { entity: { eid: 'later' }, task: {}, claim: { session: 'parked' } },
)
let before = await entryStatus(parked, 'parked')
let unparked = await stopOn(parked, 'later', { by: 'ann' })
test('a run parked on its task is stopped, so nothing resumes it', async () => {
  assertEquals(before, 'settled')
  assertEquals(unparked, { session: 'parked', stopped: true })
  assertEquals(await entryStatus(parked, 'parked'), 'stopped')
})

let cli = identityEid('provider', ['cli'])
let unstarted = await store(
  { entity: { eid: cli }, provider: { name: 'cli', transport: 'process' } },
  { entity: { eid: 'cold' }, session: { id: 'cold' } },
  input('cold', { using: { provider: cli } }),
)
await stopOn(unstarted, 'cold', { by: 'ann' })
test('a run stopped before its process starts reads as stopped', async () => {
  assertEquals(!!(await unstarted.get(['cold'], ['stop']))[0].stop, true)
  assertEquals(await entryStatus(unstarted, 'cold'), 'stopped')
})

let doc = { title: 'Check the draft' }
let named = await store(
  { entity: { eid: 'run' }, doc },
  { entity: { eid: 'other' }, task: {}, doc },
)
let byTitle = await stopOn(named, doc.title, { by: 'ann' })
test('a title a session shares with a task names the session', () => {
  assertEquals(byTitle, { session: 'run', stopped: true })
})

let finished = await store(
  {
    entity: { eid: 'done' },
    session: { id: 'done', ended: true },
    spawned: { parent: 'run' },
  },
  input('done'),
  {
    entity: { eid: 'done:out' },
    entry: { session: 'done' },
    content: { body: 'The draft is fine.' },
    output: { source: 'done:in' },
  },
)
await stopOn(finished, 'run', { by: 'ann' })
test('a helper that ended before the stop is left as it ended', async () => {
  assertEquals(await stops(finished), ['helper', 'run'])
})
