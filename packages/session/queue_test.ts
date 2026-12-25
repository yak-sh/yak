// The queue for capacity: who goes when room frees, a wait its task stopped
// wanting, and one that waited a day.
import { equal, match, ok, test } from '@yaks/testing'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { modelDoc } from '@yaks/model'
import { taskDoc } from '@yaks/task/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import {
  ASK_AGAIN,
  asking,
  GIVE_WAY,
  queued,
  queueLines,
  STALE,
} from './queue.ts'
import { FRESH } from './waits.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  personaDoc,
  projectDoc,
  taskDoc,
  edgeDoc,
  // @yaks/heal's mark, as the queue reads it.
  {
    $defs: {
      fixer: { component: true, properties: { met: { type: 'boolean' } } },
    },
  },
], [kernelKeywords, edgeKeywords])

let T = Date.parse('2026-12-01T12:00:00Z')
let at = (ms: number) => new Date(T + ms).toISOString()
let full = 'No subscription has verified room.'
let lane = 'strong code'

// A native session on a task of its own, given its words an hour before T.
let work = (
  s: string,
  priority?: number,
  o: { by?: string; session?: Comp; more?: Comp } = {},
): Bundle[] => [
  {
    entity: { eid: s },
    session: { task: `${s}-task`, operator: false, ...o.session },
    native: {},
    ...o.more,
  },
  {
    entity: { eid: `${s}-task` },
    task: {},
    filed: { project: 'p', ...priority == null ? {} : { priority } },
    claim: { session: s },
  },
  {
    entity: { eid: `${s}-words` },
    entry: { session: s, seq: 1 },
    content: { body: 'go' },
    created: { at: at(-3_600_000), by: o.by ?? 'shep' },
  },
]

let store = async (...rows: Bundle[]) => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([
    { entity: { eid: 'p' }, project: {} },
    { entity: { eid: 'jeff' }, person: {} },
    { entity: { eid: 'shep' }, persona: { home: 'p' } },
    ...rows,
  ], { trusted: true })
  let ask = (s: string, now = 0, o: { full?: string; lane?: string } = {}) =>
    asking(g, s, { lane, now: T + now, ...o })
  let one = async (eid: string) => (await g.get([eid]))[0]
  let order = async (now = 0) =>
    (await queued(g, T + now)).map((w) => w.session)
  return { g, ask, one, order }
}

let line = await store(
  ...work('old', 2),
  ...work('new', 2),
  ...work('urgent', 0),
  ...work('person', 3, { by: 'jeff' }),
  ...work('bug', 3, { more: { fixer: { met: true } } }),
  ...work('loose'),
)
test('waiting work is ordered by urgency, and never oldest first', async () => {
  let names = ['old', 'loose', 'new', 'urgent', 'person', 'bug']
  for (let [i, s] of names.entries()) {
    equal(await line.ask(s, i * 1000, { full }), { wait: ASK_AGAIN, why: full })
  }
  equal(await line.order(9000), [
    'bug',
    'person',
    'urgent',
    'new',
    'old',
    'loose',
  ])
  match(await queueLines(line.g, T + 9000), /1\. .*a bug a person met/)
})

let room = await store(...work('low', 3), ...work('high', 1))
test('room that frees goes to the more urgent, in the same lane alone', async () => {
  await room.ask('low', 0, { full })
  await room.ask('high', 1000, { full })
  equal((await room.ask('low', 2000) as { wait: number }).wait, GIVE_WAY)
  equal(await room.ask('high', 3000), undefined)
  equal(await room.order(3000), ['low'])
  equal(await room.ask('low', 4000), undefined)
  equal(await room.order(4000), [])
})

let lanes = await store(...work('low', 3), ...work('high', 1))
test('work waiting for something else holds nobody back', async () => {
  await lanes.ask('high', 0, { full, lane: 'frontier design' })
  equal(await lanes.ask('low', 1000), undefined)
})

let silent = await store(...work('low', 3), ...work('high', 1))
test('a wait nothing asks for any more holds nobody back', async () => {
  await silent.ask('high', 0, { full })
  equal(await silent.ask('low', FRESH), undefined)
})

for (
  let [name, change] of [
    ['done', { entity: { eid: 's-task' }, completed: { at: at(1000) } }],
    ['cancelled', { entity: { eid: 's-task' }, cancelled: { at: at(1000) } }],
    ['taken by another session', {
      entity: { eid: 's-task' },
      claim: { session: 'other', at: at(1000) },
    }],
    ['superseded', {
      ...link('other-task', 'supersedes', 's-task'),
      created: { at: at(1000) },
    }],
  ] as [string, Bundle][]
) {
  let { g, ask, one, order } = await store(
    ...work('s', 1),
    ...work('other', 1),
  )
  test(`a wait whose task is ${name} meanwhile never runs`, async () => {
    await ask('s', 0, { full })
    await g.apply([change], { trusted: true })
    equal(await ask('s', 2000), { over: true })
    equal(await order(2000), [])
    ok((await g.read('.entry.session=s&.stop')).length)
    let claim = (await one('s-task')).claim as Comp | undefined
    ok(claim?.session != 's')
  })
}

let day = await store(...work('s', 1))
test('a wait past a day goes back to its task, unstarted, and its operator is knocked', async () => {
  await day.ask('s', 0, { full })
  equal((await day.ask('s', STALE - 1, { full }))?.over, undefined)
  equal(await day.ask('s', STALE), { over: true })
  let task = await day.one('s-task')
  equal([!!task.claim, !!task.completed, !!task.cancelled], [
    false,
    false,
    false,
  ])
  let [knock] = await day.g.read('.knock&?doc')
  equal((knock.knock as Comp).about, 's-task')
  equal((knock.knock as Comp).target, 'p')
})

let kept = await store(...work('s', 1, { by: 'jeff' }))
test('a wait a person is waiting on is kept however long it takes', async () => {
  await kept.ask('s', 0, { full })
  equal(await kept.ask('s', STALE, { full }), { wait: ASK_AGAIN, why: full })
})

let resumed = await store(...work('s', 1))
test('words given to a wait since it began start its day again', async () => {
  await resumed.ask('s', 0, { full })
  await resumed.g.apply([{
    entity: { eid: 'again' },
    entry: { session: 's', seq: 2 },
    content: { body: 'go on' },
    created: { at: at(STALE), by: 'shep' },
  }], { trusted: true })
  equal(await resumed.ask('s', STALE + 1000, { full }), {
    wait: ASK_AGAIN,
    why: full,
  })
  equal(await resumed.ask('s', 2 * STALE, { full }), { over: true })
})
