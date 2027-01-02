// A wake aimed at a persona knocks its operator each time it fires, committed
// and run as `session_woken` is: the session a person opened wearing it, else
// the project, where the knock waits for the next session at work. One aimed
// at a topic knocks the session opened on it, and one aimed at a session
// knocks that session, whose listener says it.

import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { effects } from '@yaks/effects'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { taskDoc } from '@yaks/task'
import { toolsDoc } from '@yaks/tools/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { goalDoc } from '@yaks/goal'
import { topicDoc } from '@yaks/topic/vocab'
import { tick, wakeDoc, wakeOf } from '@yaks/wake'
import { clock, equal, test } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { statusComputed } from './state.ts'
import { running } from './run.ts'
import { awaited } from './woken.ts'
import { planWait } from './plan-wait.ts'
import { listen } from './listen.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  wakeDoc,
  edgeDoc,
  goalDoc,
  topicDoc,
], [kernelKeywords, edgeKeywords])

let MORNING = '0 7 * * * America/Detroit'
let NOTE = 'Morning: plan the day, then write the standup (M-124435).'
let WEIGH = 'Weigh what was filed under the funnel.'
let HOUR = 3_600_000
let BACK = 'The window has reset: start T-4036.'
// 07:00 in Detroit on Nov 7 and 8, 2026 (EST).
let SAT = Date.parse('2026-11-07T12:00:00Z')
let SUN = Date.parse('2026-11-08T12:00:00Z')

// The duty of the goal that is its own topic.
let FUNNEL: Bundle = {
  entity: { eid: 'funnel-wake' },
  wake: {
    every: MORNING,
    at: new Date(SAT).toISOString(),
    target: 'funnel',
    note: WEIGH,
  },
}

// A project, its persona with a morning duty, and the sessions given.
let box = async (...sessions: [string, object][]) => {
  let fx = effects(vocab)
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [fx],
  })
  let { session_woken, session_brief_failed } = running(g, {
    holder: 'w',
    model: () => Promise.reject(new Error('no turn is taken here')),
    tools: [],
  })
  fx.handle({ session_woken, session_brief_failed })
  await g.apply([
    { entity: { eid: 'p' }, project: {} },
    { entity: { eid: 'taskmaster' }, persona: { home: 'p' } },
    {
      entity: { eid: 'standup' },
      wake: {
        every: MORNING,
        at: new Date(SAT).toISOString(),
        target: 'taskmaster',
        note: NOTE,
      },
    },
    {
      entity: { eid: 'p-wake' },
      wake: { every: MORNING, at: new Date(SAT).toISOString(), target: 'p' },
    },
    // A goal that is its own topic.
    {
      entity: { eid: 'funnel' },
      goal: { scope: 'p' },
      topic: { name: 'funnel' },
    },
    ...sessions.map(([eid, more], i) => ({
      entity: { eid },
      session: { id: eid, persona: 'taskmaster', ...more },
      created: {
        at: new Date(SAT - HOUR * (sessions.length - i)).toISOString(),
      },
    })),
  ], { trusted: true })
  return { g, fx }
}

// Fire what is due at `now`, and the knocks standing after it.
let fire = async ({ g, fx }: Awaited<ReturnType<typeof box>>, now: number) => {
  await tick(g, now)
  await fx.idle()
  return (await g.read('.knock ?doc')).map((b) => ({
    target: (b.knock as { target: string }).target,
    body: (b.doc as { body: string }).body,
  }))
}

// A session opened on the funnel's topic by an agent, so no operator.
let on = { topic: 'funnel', operator: false }

let cases: [string, [string, object][], string][] = [
  [
    'its operator',
    [['operator', { operator: true }], ['worker', {}]],
    'operator',
  ],
  ['its project while no operator can hear', [['gone', {
    operator: true,
    ended: true,
  }]], 'p'],
]
for (let [who, sessions, target] of cases) {
  test(`a persona's morning knocks ${who}`, async () => {
    let b = await box(...sessions)
    equal(await fire(b, SAT), [{
      target,
      body: `Fired on Saturday, November 7, 2026. ${NOTE}`,
    }])
  })
}

// The lines that leave a session's last turn refused by its provider, or
// stopped.
let refused = (s: string): Bundle[] => [
  { entity: { eid: `${s}-ask` }, entry: { session: s, seq: 1 }, ask: {} },
  {
    entity: { eid: `${s}-no` },
    entry: { session: s, seq: 2 },
    refusal: { code: 'busy' },
    output: { source: `${s}-ask` },
  },
]
let halted = (s: string): Bundle[] => [
  { entity: { eid: `${s}-stop` }, entry: { session: s, seq: 1 }, stop: {} },
]

let attended: [string, [string, object][], string[], Bundle[]?][] = [
  ['the session opened on its topic', [['head', on]], ['head']],
  [
    'the one whose last turn failed, which the knock opens again',
    [['head', on], ['asked', on]],
    ['head'],
    refused('head'),
  ],
  [
    'the next one past one that was stopped',
    [['head', on], ['asked', on]],
    ['asked'],
    halted('head'),
  ],
  [
    'the one opened first, of two that can hear',
    [['head', on], ['asked', on]],
    ['head'],
  ],
  [
    'the one that has not ended',
    [['answered', { ...on, ended: true }], ['head', on]],
    ['head'],
  ],
]
for (let [who, sessions, heard, lines = []] of attended) {
  test(`a goal's wake knocks ${who}`, async () => {
    let b = await box(...sessions)
    await b.g.apply([FUNNEL, ...lines], { trusted: true })
    let body = `Fired on Saturday, November 7, 2026. ${WEIGH}`
    equal(
      (await fire(b, SAT)).filter((k) => k.body == body),
      heard.map((target) => ({ target, body })),
    )
  })
}

// A wake at something no session attends goes to whoever answers for it.
let nobody: [string, Bundle, [string, object][], string][] = [
  [
    "a task's to its project's operator",
    { entity: { eid: 'it' }, task: {}, filed: { project: 'p' } },
    [['operator', { operator: true }]],
    'operator',
  ],
  [
    "a task's to its project while no operator can hear",
    { entity: { eid: 'it' }, task: {}, filed: { project: 'p' } },
    [['worker', {}]],
    'p',
  ],
  [
    "a task's to the session holding it",
    {
      entity: { eid: 'it' },
      task: {},
      filed: { project: 'p' },
      claim: { session: 'worker' },
    },
    [['operator', { operator: true }], ['worker', {}]],
    'worker',
  ],
  [
    "a goal's to its project",
    { entity: { eid: 'it' }, goal: { scope: 'p' } },
    [['operator', { operator: true }]],
    'operator',
  ],
  [
    'an unfiled one to whoever set it',
    { entity: { eid: 'it' }, task: {} },
    [['setter', {}]],
    'setter',
  ],
  [
    'an unfiled one nobody set, which keeps it',
    { entity: { eid: 'it' }, task: {} },
    [],
    'it',
  ],
  [
    'one at a session that is over, which stays over',
    { entity: { eid: 'it' }, session: { id: 'it', ended: true } },
    [],
    'back',
  ],
]
for (let [whose, row, sessions, target] of nobody) {
  test(`a wake nobody attends goes: ${whose}`, async () => {
    let b = await box(...sessions)
    await b.g.apply([row], { trusted: true })
    let set = sessions.some(([eid]) => eid == 'setter')
    await b.g.apply([{
      entity: { eid: 'back' },
      wake: { at: new Date(SAT).toISOString(), target: 'it', note: BACK },
      ...set ? { $actor: { via: 'setter' } } : {},
    }], { trusted: true })
    let heard = (await fire(b, SAT)).filter((k) => k.body.endsWith(BACK))
    equal(heard.map((k) => k.target), [target])
    let [it] = await b.g.get(['it'], ['session'])
    equal(it.session ? (it.session as { ended?: boolean }).ended : true, true)
    // The knock says why it came here, and whether anyone heard it.
    equal(
      heard[0].body.startsWith('Nobody heard'),
      ['it', 'back'].includes(target),
    )
  })
}

// A wake whose brief has a fresh session doing it, aimed at `target`.
let briefed = async (target: string, ...sessions: [string, object][]) => {
  let b = await box(['operator', { operator: true }], ...sessions)
  await b.g.apply([
    { entity: { eid: 'it' }, task: {}, filed: { project: 'p' } },
    {
      entity: { eid: 'back' },
      wake: {
        at: new Date(SAT).toISOString(),
        target,
        note: BACK,
        brief: 'Check it.',
      },
    },
  ], { trusted: true })
  let heard = (await fire(b, SAT)).filter((k) => k.body.endsWith(BACK))
  return { ...b, heard: heard.map((k) => k.target) }
}

let present: [string, string, [string, object][], string[]][] = [
  ['nobody for a task none attends', 'it', [], []],
  ['the session it is aimed at', 'me', [['me', {}]], ['me']],
  ['nobody for a session that is over', 'me', [['me', { ended: true }]], []],
  ["its persona's operator", 'taskmaster', [], ['operator']],
]
for (let [who, target, sessions, heard] of present) {
  let b = await briefed(target, ...sessions)
  test(`a briefed wake's note reaches ${who}`, () => equal(b.heard, heard))
}

// How a brief's run ended, and who is knocked about it.
let endings: [string, object, object, string[]][] = [
  ['failed knocks the operator', {}, { failed: { reason: 'refused' } }, [
    'operator',
  ]],
  ['completed knocks nobody', {}, { completed: {} }, []],
  [
    'finished after its call failed knocks nobody',
    { error: 'no such tool' },
    { failed: { reason: 'no such tool' } },
    [],
  ],
]
for (let [how, ran, mark, heard] of endings) {
  let b = await briefed('it')
  await b.g.apply([{
    entity: { eid: 'run' },
    session: { id: 'run', operator: false },
    occurrence: { wake: 'back', at: new Date(SAT).toISOString(), ...ran },
  }], { trusted: true })
  test(`a brief whose session ${how}`, async () => {
    await b.g.apply([{ entity: { eid: 'run' }, ...mark }], { trusted: true })
    let told = (await fire(b, SAT)).filter((k) => k.body.endsWith(BACK))
    equal(told.map((k) => k.target), heard)
    equal(told.every((k) => k.body.includes('refused')), true)
  })
}

let untargeted = await box(['me', {}])
await untargeted.g.apply([{
  entity: { eid: 'back' },
  wake: { at: new Date(SAT).toISOString(), brief: 'Check it.' },
  $actor: { via: 'me' },
}], { trusted: true })

test('a failed brief of a wake aimed at nothing knocks whoever set it', async () => {
  await untargeted.g.apply([{
    entity: { eid: 'run' },
    session: { id: 'run', operator: false },
    occurrence: { wake: 'back', at: new Date(SAT).toISOString() },
    failed: { reason: 'refused' },
  }], { trusted: true })
  await untargeted.fx.idle()
  let told = await untargeted.g.read('.knock')
  equal(told.map((b) => (b.knock as { target: string }).target), ['me'])
})

test('a timer with nothing to say owes nobody a knock', async () => {
  let b = await box(['operator', { operator: true }])
  await b.g.apply([
    { entity: { eid: 'it' }, task: {}, filed: { project: 'p' } },
    {
      entity: { eid: 'timer' },
      wake: { at: new Date(SAT).toISOString(), target: 'it' },
    },
  ], { trusted: true })
  equal((await fire(b, SAT)).filter((k) => k.body.includes('attends')), [])
})

// A session's own wake to come back to something later.
let back = (b: Awaited<ReturnType<typeof box>>, target: string) =>
  b.g.apply([{
    entity: { eid: 'back' },
    wake: { at: new Date(SAT).toISOString(), target, note: BACK },
  }], { trusted: true })

let aimed: [string, [string, object][], string][] = [
  ['that session', [['operator', { operator: true }], ['me', {}]], 'me'],
  [
    "its project's operator once that session is over",
    [['operator', { operator: true }], ['me', { ended: true }]],
    'operator',
  ],
]
for (let [who, sessions, target] of aimed) {
  test(`a wake aimed at a session knocks ${who}`, async () => {
    let b = await box(...sessions)
    await back(b, 'me')
    equal((await fire(b, SAT)).filter((k) => k.body == BACK), [{
      target,
      body: BACK,
    }])
  })
}

test('a wake that fires while its session listens is a line the listener says', async () => {
  let b = await box(['operator', { operator: true }], ['me', {}])
  await back(b, 'me')
  let lines: string[] = [], waits = 0
  await listen(b.g, null, 'me', {
    out: (line) => lines.push(line),
    // the listener waits with nothing to say, and the wake fires meanwhile
    every: async () => {
      if (waits++) throw new Error('the fired wake was never said')
      await tick(b.g, SAT)
      await b.fx.idle()
    },
    once: true,
  })
  equal([waits, lines.length, lines[0].endsWith(BACK)], [1, 1, true])
})

test('a wake still to fire names the session it reaches as awaited', async () => {
  let { g } = await box(['head', on], ['asked', on], ['worker', {}])
  await g.apply([FUNNEL], { trusted: true })
  equal([...await awaited(g)], ['head'])
  await g.apply(refused('head'), { trusted: true })
  equal([...await awaited(g)], ['head'])
  await g.apply([{ entity: { eid: 'funnel-wake' }, wake: { at: null } }], {
    trusted: true,
  })
  equal([...await awaited(g)], [])
})

test('a noted wake on a held task awaits its holder, whom it knocks', async () => {
  let b = await box(['operator', { operator: true }], ['me', {}])
  await b.g.apply([
    { entity: { eid: 'it' }, task: {}, claim: { session: 'me' } },
    {
      entity: { eid: 'back' },
      wake: { at: new Date(SAT).toISOString(), target: 'it', note: BACK },
    },
  ], { trusted: true })
  equal((await awaited(b.g, 'me')).has('me'), true)
  equal((await fire(b, SAT)).filter((k) => k.body.endsWith(BACK)), [{
    target: 'me',
    body: 'No session attends T-1, so its wake comes to you.\n\n' + BACK,
  }])
})

test('each morning knocks once, however often the clock ticks', async () => {
  let b = await box(['operator', { operator: true }])
  await fire(b, SAT)
  await fire(b, SAT + 60_000)
  equal((await fire(b, SUN)).length, 2)
  equal((await b.g.get(['standup'], ['wake']))[0].wake, {
    every: MORNING,
    at: '2026-11-09T12:00:00.000Z',
    target: 'taskmaster',
    note: NOTE,
  })
})

let standup = await box(['operator', { operator: true }])
let standupNote =
  "Morning: plan the day, then compose and send Jeff's standup. " +
  'On Tuesdays add the retrospective, meta-analysis and weekly update and plan.'
await standup.g.apply([{
  entity: { eid: 'standup' },
  wake: { at: '2026-11-24T12:00:00Z', note: standupNote },
}], { trusted: true })

test('the standup knock dates each firing in Detroit', async () => {
  // A delayed Tuesday firing arrives at 21:00 Detroit time, Wednesday in UTC.
  let time = clock(Date.parse('2026-11-25T02:00:00Z'))
  equal(await fire(standup, time.now()), [{
    target: 'operator',
    body: `Fired on Tuesday, November 24, 2026. ${standupNote}`,
  }])
  await time.advance(10 * HOUR)
  equal((await fire(standup, time.now())).map((k) => k.body).sort(), [
    `Fired on Tuesday, November 24, 2026. ${standupNote}`,
    `Fired on Wednesday, November 25, 2026. ${standupNote}`,
  ])
  let [source] = await standup.g.get(['standup'], ['wake'])
  equal(wakeOf(source)?.note, standupNote)
})

test('a wake that watches a query knocks only for a change, with what changed', async () => {
  let b = await box(['operator', { operator: true }])
  await b.g.apply([{
    entity: { eid: 'standup' },
    watch: { query: '.goal', seen: {} },
  }], { trusted: true })
  let heard = async (now: number) =>
    (await fire(b, now)).filter((k) => k.target == 'operator')
  let [first] = await heard(SAT)
  equal(first.body.split('\n\n').map((p) => p.split('\n')[0]), [
    `Fired on Saturday, November 7, 2026. ${NOTE}`,
    'What changed (1 new):',
  ])
  equal((await heard(SUN)).length, 1)
})

test('a run its plan limit cut off knocks its operator, not itself, when budget is back', async () => {
  let b = await box(['operator', { operator: true }], ['cut', {}])
  let note = 'S-1 was cut off by its plan limit: resume, rebrief or stop it.'
  await b.g.apply([
    ...halted('cut'),
    planWait('cut', { at: new Date(SAT + HOUR).toISOString(), note }),
  ], { trusted: true })
  equal((await fire(b, SAT)).filter((k) => k.body == note), [])
  equal((await fire(b, SAT + HOUR)).filter((k) => k.body == note), [{
    target: 'operator',
    body: note,
  }])
})

// The compacted transcript is not a status source. Settle one order after
// its check is scheduled; leave a second order and the contact follow-up owed.
let shipment = await box(['ship-operator', { operator: true }])
let shipmentAt = new Date(SAT + HOUR).toISOString()
await shipment.g.apply([
  { entity: { eid: 'standup' }, wake: { at: null } },
  { entity: { eid: 'job-3294195' }, task: {} },
  { entity: { eid: 'job-3294196' }, task: {} },
  ...([
    ['settled-check', 'job-3294195', 'Check job 3294195.'],
    ['open-check', 'job-3294196', 'Check job 3294196.'],
    ['contact', null, 'Ask about the delivered book.'],
    ['refund', null, 'Review the unused refund offer.'],
  ] as const).map(([eid, until_done, note]) => ({
    entity: { eid },
    wake: {
      at: shipmentAt,
      target: 'ship-operator',
      note,
      ...until_done ? { until_done } : {},
    },
  })),
], { trusted: true })
await shipment.g.apply([
  { entity: { eid: 'job-3294195' }, completed: {} },
  {
    entity: { eid: 'compacted-status' },
    entry: { session: 'ship-operator', seq: 1 },
    content: { body: 'Earlier result from the printer.' },
    archived: {},
  },
  {
    entity: { eid: 'shipment-checkpoint' },
    entry: { session: 'ship-operator', seq: 2 },
    checkpoint: { through: 'compacted-status', seq: 1 },
    content: { body: 'Shipment discussion summarized without the status.' },
  },
], { trusted: true })

test('after a checkpoint only the unsettled shipment check and independent follow-ups knock the recipient', async () => {
  let { refused } = await tick(shipment.g, Date.parse(shipmentAt))
  equal(refused, [])
  await shipment.fx.idle()
  let knocks = await shipment.g.read('.knock.target=ship-operator&?doc')
  equal(knocks.map((b) => (b.doc as { body: string }).body).sort(), [
    'Ask about the delivered book.',
    'Check job 3294196.',
    'Review the unused refund offer.',
  ])
  let [retired] = await shipment.g.get(['settled-check'])
  equal(wakeOf(retired)?.at ?? null, null)
  equal(retired.fired, undefined)
})

let recurring = await box(['me', {}])
await back(recurring, 'me')
await recurring.g.apply([{
  entity: { eid: 'clock' },
  doc: { title: 'Scheduler' },
}])
await recurring.g.apply([{
  entity: { eid: 'back' },
  wake: { every: '4h' },
  $actor: { by: 'taskmaster', via: 'me' },
}])

// The background process is an instrument, not a person or persona.
let driver = {
  read: recurring.g.read,
  apply: (bs: Bundle[], opts: Parameters<typeof recurring.g.apply>[1]) =>
    recurring.g.apply(
      bs.map((b) => ({ ...b, $actor: { via: 'clock' } })),
      opts,
    ),
}

test('a recurring session wake knocks at each due instant and attributes the firing to the scheduler', async () => {
  for (let i = 0; i < 3; i++) {
    let now = SAT + i * 4 * HOUR
    let { refused } = await tick(driver, now)
    equal(refused, [])
    await recurring.fx.idle()
    let [row] = await recurring.g.get(['back'])
    let at = new Date(now).toISOString()
    equal(row.fired, { at })
    equal(wakeOf(row)?.at, new Date(now + 4 * HOUR).toISOString())
    equal(row.updated, { at, via: 'clock' })
    let knocks = await recurring.g.read('.knock.target=me ?doc')
    equal(
      knocks.filter((b) => (b.doc as { body: string }).body == BACK).length,
      i + 1,
    )
  }
})
