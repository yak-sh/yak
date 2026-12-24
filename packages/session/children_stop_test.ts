import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { storage } from '@yaks/sqlite'
import { mem } from '../sqlite/testing.ts'
import { loadVocab } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { processDoc } from '@yaks/process/vocab'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { sessionDoc } from './comp.ts'
import { sessionDerived } from './status.ts'
import { deliverChild, sessionTools } from './children.ts'
import { stopAll } from './stop.ts'
import { topOf } from './working.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  sessionDoc,
  toolsDoc,
  processDoc,
  modelDoc,
])
// A conversation whose helper started a helper of its own, each at work.
let tree = async () => {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({ storage: s, vocab })
  await g.apply([
    // Who stops it: anyone the graph knows.
    { entity: { eid: 'ann' }, hooked: {} },
    { entity: { eid: 'top' }, session: { id: 'top' } },
    {
      entity: { eid: 'mid' },
      session: { id: 'mid' },
      spawned: { parent: 'top' },
    },
    {
      entity: { eid: 'low' },
      session: { id: 'low' },
      spawned: { parent: 'mid' },
    },
    ...['top', 'mid', 'low'].map((session) => ({
      entity: { eid: `${session}:in` },
      entry: { session },
      content: { body: 'Check the draft.' },
    })),
  ], { trusted: true })
  return g
}
let stops = async (g: Awaited<ReturnType<typeof tree>>) =>
  (await g.read('.stop&.entry')).map((b) =>
    String((b.entry as { session: string }).session)
  ).sort()

let all = await tree()
let stoppedAll = await stopAll(all, 'top', 'ann')
test('a stop reaches every helper under the session, however deep, in one write', async () => {
  assertEquals([stoppedAll, await stops(all)], [true, ['low', 'mid', 'top']])
  assertEquals(await stopAll(all, 'top', 'ann'), false)
})

let low = await tree()
await stopAll(low, 'low', 'ann')
test('a helper stopped alone says who stopped it, and the conversation above is told in a notice', async () => {
  assertEquals(await stops(low), ['low'])
  let [told] = await low.read('.notice&.delivery&.entry ?content')
  assertEquals((told.entry as { session: string }).session, 'top')
  assertEquals(told.delivery, { child: 'low', outcome: 'stopped' })
  assertEquals(await topOf(low, 'low'), 'top')
})

// The tool an agent holds, called by the session that started the work.
let stopping = async (g: Awaited<ReturnType<typeof tree>>, session: string) =>
  await sessionTools(g).find((t) => t.name == 'stop')!.run({ session }, {
    session: 'top',
    call: { entity: { eid: 'call' } },
    entries: () => Promise.resolve([]),
  })

let mid = await tree()
let said = await stopping(mid, 'mid')
await deliverChild(mid, 'mid')
test('a session stops what it started and all under it, and its receipt starts no turn', async () => {
  assertEquals(said, '#mid asked to stop, with every helper under it')
  assertEquals(await stops(mid), ['low', 'mid'])
  let [told] = await mid.read('.delivery.child=mid ?notice ?entry')
  assertEquals((told.entry as { session: string }).session, 'top')
  assertEquals(told.notice, { child: 'mid' })
  assertEquals(
    await stopping(mid, 'mid'),
    '#mid was not working, so there was nothing to stop',
  )
})

let run = await tree()
await run.apply([{ entity: { eid: 'low' }, process: { pid: 1 } }], {
  trusted: true,
})
await stopping(run, 'mid')
test('a helper held by a process is asked to stop on its session', async () => {
  assertEquals(await stops(run), ['mid'])
  assertEquals(!!(await run.get(['low'], ['stop']))[0].stop, true)
})

let unstarted = await tree()
let cli = identityEid('provider', ['cli'])
await unstarted.apply([
  { entity: { eid: cli }, provider: { name: 'cli', transport: 'process' } },
  { entity: { eid: 'low:in' }, using: { provider: cli } },
], { trusted: true })
await stopping(unstarted, 'mid')
test('a helper whose process has not started is stopped on its session, so it never starts', async () => {
  // No process will write its ending, so the stop does.
  assertEquals(await stops(unstarted), ['low', 'mid'])
  assertEquals(!!(await unstarted.get(['low'], ['stop']))[0].stop, true)
})
