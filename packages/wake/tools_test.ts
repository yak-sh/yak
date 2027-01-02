// `wake_new` over a graph small enough to read: a cadence, an instant or both
// make one wake aimed at the target, and a time nobody can read is refused.
import { equal, test, throws } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { wakeDoc } from './comp.ts'
import { cancel } from './held.ts'
import { wakes } from './plugin.ts'
import { runs } from './tools.ts'

let vocab = loadVocab([wakeDoc, {
  $defs: {
    goal: { component: true, type: 'object' },
    person: { component: true, type: 'object' },
  },
}])
let NOW = Date.parse('2026-11-07T09:17:00Z')
let MORNING = '0 7 * * * America/Detroit'

// The wake a call writes, or what it was refused with.
let made = async (args: Record<string, unknown>) => {
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [wakes({ now: () => NOW })],
  })
  await g.apply([
    { entity: { eid: 'funnel' }, goal: {} },
    { entity: { eid: 'job' }, goal: {} },
  ])
  try {
    let call = { entity: { eid: 'c1' }, call: { args } }
    let [b] = await g.apply(
      await runs({}, { now: () => NOW }).wake_new!(call, g) as Bundle[],
    )
    return b.wake
  } catch (e) {
    if (e instanceof CallError) return e.message.split(':')[0]
    throw e
  }
}

let cases: [string, Record<string, unknown>, unknown][] = [
  ['work is stored separately from the recipient', {
    until_done: 'job',
    at: '10m',
  }, {
    target: 'funnel',
    until_done: 'job',
    at: '2026-11-07T09:27:00.000Z',
    note: 'weigh',
  }],
  ['a cadence starts at its next instant', { every: MORNING, note: 'weigh' }, {
    target: 'funnel',
    every: MORNING,
    at: '2026-11-07T12:00:00.000Z',
    note: 'weigh',
  }],
  ['an instant fires once', { at: '2026-11-08T09:00Z' }, {
    target: 'funnel',
    at: '2026-11-08T09:00:00.000Z',
    note: 'weigh',
  }],
  ['a cadence keeps the first instant it is given', {
    every: '1d',
    at: '2026-11-08T09:00Z',
  }, {
    target: 'funnel',
    every: '1d',
    at: '2026-11-08T09:00:00.000Z',
    note: 'weigh',
  }],
  ['no time is refused', { note: 'weigh' }, 'a wake needs a time'],
  [
    'an unreadable cadence is refused',
    { every: 'sometimes' },
    'sometimes is no cadence',
  ],
  ['a delay counts from now', { at: '10m' }, {
    target: 'funnel',
    at: '2026-11-07T09:27:00.000Z',
    note: 'weigh',
  }],
  ['an unreadable instant is refused', { at: 'soon' }, 'soon is no instant'],
]
for (let [name, args, wake] of cases) {
  test(`wake_new: ${name}`, async () => {
    equal(await made({ target: 'funnel', note: 'weigh', ...args }), wake)
  })
}

// An agent may cancel a standing duty, a wake it set, or a person's wake.
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [wakes()],
})
let tools = runs({}, { now: () => NOW })
let as = (by: string, via: string, args: Record<string, unknown> = {}) => ({
  entity: { eid: crypto.randomUUID() },
  call: { args },
  $actor: { by, via },
})
await g.apply([
  { entity: { eid: 'funnel' }, goal: {} },
  { entity: { eid: 'ada' }, person: {} },
  { entity: { eid: 'bea' }, person: {} },
  { entity: { eid: 'duty' }, wake: { every: '4h' } },
])
let set = async (by: string, via: string, at: string) =>
  (await g.apply(
    await tools.wake_new!(
      as(by, via, { target: 'funnel', at, note: 'weigh' }),
      g,
    ),
  ))[0].entity
let own = await set('shep', 'shep-session', '2h')
let person = await set('bea', 'bea-session', '1h')
let ask = (wake: string) =>
  tools.wake_cancel!(as('shep', 'shep-session', { wake }), g)

for (
  let [name, eid] of [['its session’s wake', own.eid], [
    'a person’s wake',
    person.eid,
  ], ['a standing duty', 'duty']]
) {
  test(`wake_cancel deletes ${name}`, async () => {
    await g.apply(await ask(eid))
    equal((await g.get([eid], ['wake']))[0]?.wake, undefined)
  })
}

test('wake_cancel refuses an existing entity without a wake', async () => {
  await throws(() => ask('funnel'), 'there is no wake funnel to cancel')
})

let later = await set('ada', 'ada-session', '2h')
let sooner = await set('ada', 'ada-session', '1h')
test('person-scoped hosts still list and cancel only the person’s own wakes', async () => {
  equal(await cancel(g, 'bea', later.eid), undefined)
  let listed = await tools.wake_list!(as('ada', 'ada-session'), g)
  equal(listed.map((b) => b.entity.eid), [
    sooner.eid,
    later.eid,
  ])
  equal((await cancel(g, 'ada', later.eid))?.entity.eid, later.eid)
})
