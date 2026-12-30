// A project wearing `helper` has its operator's routine taken by a helper: a
// knock no person wrote starts one session with everything waiting, one at a
// time, and only a person's words, a hand-up and what another session wrote to
// it by name reach the operator, committed and run as the rule
// (./routine.ts) and `session_help` are.

import { line } from '@yaks/query'
import { type Bundle, type Comp, graph, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { effectDoc, effects, type Event } from '@yaks/effects'
import { work as mailWork } from '@yaks/mail/work'
import { idDoc } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { processDoc } from '@yaks/process/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { topicDoc } from '@yaks/topic/vocab'
import { equal, test, throws } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { statusComputed } from './state.ts'
import { sessions } from './plugin.ts'
import { help, LIMIT, MOST, QUIET, ROOM } from './help.ts'
import { hear } from './listen.ts'
import { reported, targets, watch } from './watch.ts'
import { runs } from './tools.ts'
import { overDoor } from './testing.ts'
import { LEASE } from './operating.ts'
import { OUTRANKED, WAITS } from './waits.ts'

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  provenanceDoc,
  docDoc,
  mailDoc,
  modelDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  processDoc,
  taskDoc,
  edgeDoc,
  topicDoc,
], [kernelKeywords, edgeKeywords])

let CLAUDE = identityEid('provider', ['claude'])
let SONNET = identityEid('model', ['sonnet'])
let HELPER = { persona: 'taskmaster', provider: CLAUDE, model: SONNET }

type Row = Record<string, Record<string, unknown>>

// A project whose operator has a helper, the persona both wear, Jeff, the
// session Jeff opened and a task. `knock` leaves one at the project (or `to`)
// and runs what the commit owes; `handUp` is `session_handup` called through a
// session, written as its door writes it; `ahead` moves the helper's clock.
let office = async (helper: object | null = HELPER) => {
  let fx = effects(vocab)
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions(), fx],
  })
  let ahead = 0
  fx.handle({
    session_help: (e) =>
      help(g, e.entity.eid, { now: () => Date.now() + ahead }),
  })
  let write = async (bundles: Bundle[]) => {
    await g.apply(bundles, { trusted: true })
    await fx.idle()
  }
  await write([
    { entity: { eid: 'p' }, project: {}, doc: { title: 'Task Graph' } },
    { entity: { eid: 'p' }, ...helper ? { helper } : {} },
    // The operator is listening, so it holds the project's lock.
    {
      entity: { eid: 'p' },
      operating: {
        session: 'operator',
        until: new Date(Date.now() + LEASE).toISOString(),
      },
    },
    { entity: { eid: 'taskmaster' }, persona: { home: 'p' } },
    { entity: { eid: CLAUDE }, provider: { name: 'claude' } },
    { entity: { eid: SONNET }, model: { name: 'sonnet' } },
    {
      entity: { eid: 'jeff' },
      person: {},
      doc: { title: 'Jeff' },
      email: { address: 'jeff@example.com' },
    },
    {
      entity: { eid: 'operator' },
      session: { id: 'operator', persona: 'taskmaster', operator: true },
    },
    { entity: { eid: 'gate' }, task: {}, doc: { title: 'Fix the gate' } },
  ])
  let { session_handup } = runs({ vocab })
  let handUp = async (via: string | undefined, text: string) => {
    let call = {
      entity: { eid: 'call' },
      call: { args: { about: 'gate', text } },
      ...via ? { $actor: { via } } : {},
    }
    let made = await session_handup!(call, g) as Bundle[]
    await write(signed(made, { via }))
    return made
  }
  let n = 0
  let knock = (body: string, more: Bundle | object = {}, to = 'p') =>
    write([{
      entity: { eid: `k${++n}` },
      knock: { target: to },
      doc: { body },
      ...more,
    }])
  // A letter is its writer's (`by`) only where @yaks/mail's edge vouched
  // for its From.
  let letter = (from: string, title: string, more: object = {}, by?: string) =>
    write([{
      entity: { eid: `e${++n}` },
      mail: { from, target: 'p', ...more },
      doc: { title, body: title },
      ...by ? { $actor: { by } } : {},
    }])
  // Each helper, oldest first: what it wears, whom it answers to, what it was
  // asked with and told.
  let helpers = async () => {
    let rows = await g.read('.helping ?session ?spawned ?stop ?native')
    let out = []
    for (let b of rows as (Bundle & Row)[]) {
      let [first] = await g.read(
        line`.entry.session=${b.entity.eid} ?content ?using`,
      ) as (Bundle & Row)[]
      out.push({
        eid: b.entity.eid,
        persona: b.session.persona,
        parent: b.spawned?.parent,
        native: !!b.native,
        using: first.using,
        told: String(first.content.body).split('\n\n').slice(1)
          .map((line) => line.slice(line.indexOf(': ') + 2)),
        stopped: !!b.stop,
      })
    }
    return out
  }
  // What the operator's listener says, marked said.
  let heard = async () => {
    let lines: string[] = []
    await hear(g, null, 'operator', (line) => lines.push(line))
    return lines.map((line) => line.slice(line.indexOf(': ') + 2))
  }
  let exit = (eid: string, code: number) =>
    write([{ entity: { eid }, exit: { code } }])
  return {
    g,
    write,
    fx: () => fx.idle(),
    knock,
    handUp,
    letter,
    helpers,
    heard,
    exit,
    later: (ms: number) => ahead += ms,
  }
}

// Four letters from the December 28 transcript and a fifth replay input use
// the same About and thread footer. The mail effect files them, as in intake.
let reports = [
  'The private draft room stays hidden, and both browsers appear as host.',
  'The released guest room serves HTML, but its styles and copy are private.',
  'The released invite now renders, but both guest joins still return 403.',
  'The host may have regenerated the invite on rejoin.',
  'The workaround gave two signed-out browsers separate seats and live flips.',
]

// `away` leaves `session_help` to a worker over the store's door.
let support = async (away = false) => {
  let v = loadVocab([...vocab.docs, effectDoc, {
    $defs: {
      lands: { component: true, type: 'object', properties: {} },
    },
  }], [kernelKeywords, edgeKeywords])
  let fx = effects(v, {
    ...away ? { owes: 'declared' as const } : {},
    write: {
      get graph() {
        return g
      },
    },
  })
  let g = graph({
    storage: ram(v, { computed: statusComputed }),
    vocab: v,
    plugins: [sessions(), fx],
  })
  let work = mailWork(v)
  fx.handle({
    mail_task: work.mail_task,
    ...away ? {} : { session_help: (e: Event) => help(g, e.entity.eid) },
  })
  let subject = mint()
  await g.apply([
    { entity: { eid: 'p' }, project: {}, helper: HELPER },
    { entity: { eid: 'taskmaster' }, persona: { home: 'p' } },
    { entity: { eid: CLAUDE }, provider: { name: 'claude' } },
    { entity: { eid: SONNET }, model: { name: 'sonnet' } },
    { entity: { eid: subject }, doc: { title: 'Room report' } },
    { entity: { eid: 'platform' }, project: {} },
  ], { trusted: true })
  let letter = (i: number): Bundle => ({
    entity: { eid: `letter${i}` },
    mail: {
      from: 'hello@bot.yak.sh',
      to: 'feedback@bot.yak.sh',
      verified: true,
      target: 'p',
    },
    doc: {
      title:
        'Draft game room stays hidden and cannot validate multiple player seats',
      body: `${reports[i]}\n\nAbout: ${subject}\nthread #09525edc22`,
    },
    $actor: { by: 'platform' },
  })
  let write = async (...rows: Bundle[]) => {
    await g.apply(rows, { trusted: true })
  }
  let drain = async () => {
    await fx.work(g)
  }
  let helpers = () => g.read('.helping .fields=entity.eid')
  let delivered = async () =>
    (await g.read('.mail&.notified&.order=entity.eid'))
      .map((b) => (b.notified as Comp).via)
  let inputs = (s: string) =>
    g.read(line`.entry.session=${s}&?content&.order=entry.seq`)
  return { g, fx, subject, letter, write, drain, helpers, delivered, inputs }
}

let replay = await support()
test('five support letters filed on one task reach one live helper exactly once', async () => {
  // Make the help errand look before filing, as two independent workers can.
  await replay.write(replay.letter(0))
  await help(replay.g, 'letter0')
  equal((await replay.helpers()).length, 0)
  await replay.drain()
  let [helper] = await replay.helpers()
  let s = helper.entity.eid
  for (let i of [1, 2, 3, 4]) {
    await replay.write(replay.letter(i))
    await replay.drain()
  }
  await Promise.all([help(replay.g, 'letter3'), help(replay.g, 'letter4')])
  equal((await replay.helpers()).map((b) => b.entity.eid), [s])
  equal(await replay.delivered(), Array(5).fill(s))
  let bodies = (await replay.inputs(s)).map((b) =>
    String((b.content as Comp).body)
  )
  equal(bodies.map((body, i) => body.includes(reports[i])), Array(5).fill(true))
})

let handoff = await support()
test('support follow-ups go to a lander even before its helper finishes', async () => {
  await handoff.write(handoff.letter(0))
  await handoff.drain()
  let [helper] = await handoff.helpers()
  let [task] = await handoff.g.read('.task .fields=entity.eid')
  await handoff.write(
    {
      entity: { eid: 'lander' },
      native: {},
      lands: {},
      session: { task: task.entity.eid },
    },
    {
      entity: { eid: 'landing' },
      entry: { session: 'lander' },
      content: { body: 'Take over' },
      using: { provider: CLAUDE },
    },
  )
  await handoff.write(handoff.letter(1))
  await handoff.drain()
  equal(await handoff.delivered(), [helper.entity.eid, 'lander'])
  equal((await handoff.inputs('lander')).length, 2)
  equal((await handoff.helpers()).length, 1)
})

let replacement = await support()
test('a helper that ended without a lander is replaced once for all waiting follow-ups', async () => {
  await replacement.write(replacement.letter(0))
  await replacement.drain()
  let [helper] = await replacement.helpers()
  let s = helper.entity.eid
  let [task] = await replacement.g.read('.task .fields=entity.eid')
  await replacement.write({ entity: { eid: s }, session: { ended: true } })
  let letters = [1, 2, 3, 4].map(replacement.letter)
  await replacement.write(
    ...letters.flatMap((
      b,
    ) => [b, link(task.entity.eid, 'about', b.entity.eid)]),
  )
  await Promise.all(letters.map((b) => help(replacement.g, b.entity.eid)))
  let helpers = (await replacement.helpers()).map((b) => b.entity.eid).filter((
    id,
  ) => id != s)
  equal(helpers.length, 1)
  equal(await replacement.delivered(), [s, ...Array(4).fill(helpers[0])])
})

// A declared worker runs `session_help` over its store's door, which carries a
// write's conditions only as data.
let hired = await support(true)
test('a worker over its store’s door ends a helper and delivers the letters behind it', async () => {
  let { g: own, fx, write, letter, drain, helpers, delivered } = hired
  let arrive = async (i: number) => {
    await write(letter(i))
    await drain()
  }
  await arrive(0)
  let g = await overDoor(own, fx, 'session_help')
  await help(g, 'letter0')
  let [first] = await helpers()
  let s = first.entity.eid
  await arrive(1)
  await help(g, 'letter1')
  equal(await delivered(), [s, s])
  await write({
    entity: { eid: 'last' },
    entry: { session: s },
    output: {},
    content: { body: 'Done.' },
  })
  await arrive(2)
  await arrive(3)
  await help(g, s)
  let [row] = await own.get([s], ['session'])
  equal((row.session as Comp).ended, true)
  let next = (await helpers()).map((b) => b.entity.eid).filter((id) => id != s)
  equal(next.length, 1)
  equal(await delivered(), [s, s, next[0], next[0]])
})

let overtaken = await support(true)
test('a handoff that lands as a letter is being delivered takes the letter', async () => {
  let { g, write, letter, drain, helpers, delivered } = overtaken
  await write(letter(0))
  await drain()
  await help(g, 'letter0')
  let [first] = await helpers()
  let [task] = await g.read('.task .fields=entity.eid')
  await write(letter(1))
  await drain()
  let handed = false
  let apply = (async (rows, opts) => {
    if (!handed) {
      handed = true
      await write(
        {
          entity: { eid: 'lander' },
          native: {},
          lands: {},
          session: { task: task.entity.eid },
        },
        {
          entity: { eid: 'landing' },
          entry: { session: 'lander' },
          content: { body: 'Take over' },
          using: { provider: CLAUDE },
        },
      )
    }
    return await g.apply(rows, opts)
  }) as typeof g.apply
  await help({ ...g, apply }, 'letter1')
  equal(await delivered(), [first.entity.eid, 'lander'])
})

test('a knock at a helped project starts its helper, not its operator', async () => {
  let o = await office()
  await o.knock('New bug: gate failed')
  let [h, ...more] = await o.helpers()
  equal(more, [])
  equal({ ...h, eid: '' }, {
    eid: '',
    persona: 'taskmaster',
    parent: undefined,
    native: true,
    using: { provider: CLAUDE, model: SONNET },
    told: ['New bug: gate failed'],
    stopped: false,
  })
  equal(await o.heard(), [])
})

test('a helper with a letter waiting is automatic work, never realtime', async () => {
  let o = await office()
  await o.letter('a@example.com', 'feedback: the menu is cut off')
  let [h] = await o.helpers()
  equal(h.using, { provider: CLAUDE, model: SONNET })
})

test('a graded helper asks for subscription routing and gives back what it took on refusal', async () => {
  let o = await office({ ...HELPER, grade: 'mid', effort: 'low' })
  await o.knock('Read this report')
  await o.knock('Read the next report')
  let [h] = await o.helpers()
  equal(h.using, { grade: 'mid', work: 'code', effort: 'low' })
  await o.write([{
    entity: { eid: 'no-capacity' },
    entry: { session: h.eid },
    refusal: { code: 'subscription_capacity' },
    content: { body: 'No subscription is under pace.' },
  }])
  await help(o.g, h.eid)
  equal((await o.helpers()).map((h) => h.told), [
    ['Read this report'],
    ['Read the next report'],
  ])
  equal((await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#')), [
    'helper # failed (No subscription is under pace), and gave back 1 item: #',
    'Read this report',
  ])
})

test('a knock at the session a person opened for it is its helper’s too', async () => {
  let o = await office()
  await o.knock('S-9 exited 0', {}, 'operator')
  equal((await o.helpers()).map((h) => h.told), [['S-9 exited 0']])
  equal(await o.heard(), [])
})

test('a worker’s progress goes to its parent, and its exit report starts a helper', async () => {
  let o = await office()
  await o.write([
    {
      entity: { eid: 'worker' },
      session: { id: 'worker' },
      spawned: { parent: 'operator' },
      process: { pid: 2 },
    },
    { entity: { eid: 'gate' }, claim: { session: 'worker' } },
  ])
  for (let body of ['Still investigating.', 'Writing the fix.']) {
    await o.knock(body, {
      knock: { target: 'operator', about: 'gate' },
      $actor: { via: 'worker' },
    })
  }
  equal(await o.helpers(), [])
  equal(await o.heard(), ['Still investigating.', 'Writing the fix.'])
  await o.exit('worker', 0)
  equal(await o.helpers(), [])
  await o.knock('Here is the report.', {
    comment: { target: 'gate' },
    knock: { target: 'operator', about: 'gate', outcome: 'open' },
    $actor: { via: 'worker' },
  })
  let [h, ...more] = await o.helpers()
  equal(more, [])
  await o.exit(h.eid, 0)
  equal(await o.heard(), ['T-1 not ready: Fix the gate (report C-1)'])
})

test('a comment on a live worker’s task produces no completion verdict', async () => {
  let o = await office()
  await o.write([
    {
      entity: { eid: 'worker' },
      session: { id: 'worker' },
      process: { pid: 2 },
    },
  ])
  await o.knock('Still investigating.', {
    comment: { target: 'gate' },
    knock: { target: 'operator', about: 'gate' },
  })
  let [h] = await o.helpers()
  await o.exit(h.eid, 0)
  equal(await o.heard(), [])
})

test('a storm is one helper’s batch, and what comes while it works waits for its exit', async () => {
  let o = await office()
  await o.write(['a', 'b', 'c'].map((eid) => ({
    entity: { eid },
    knock: { target: 'p' },
    doc: { body: `bug ${eid}` },
  })))
  await o.knock('bug d')
  await o.knock('bug e')
  let [first, ...more] = await o.helpers()
  equal(first.told, ['bug a', 'bug b', 'bug c'])
  equal(more, [])
  await o.exit(first.eid, 0)
  equal((await o.helpers()).map((h) => h.told), [
    ['bug a', 'bug b', 'bug c'],
    ['bug d', 'bug e'],
  ])
  equal(await o.heard(), [])
})

test('a letter starts a helper of its own beside one at work, up to the most', async () => {
  let o = await office()
  await o.knock('bug a')
  await o.knock('bug b')
  let letters = Array.from({ length: MOST }, (_, i) => `feedback ${i}`)
  for (let title of letters) await o.letter('a@example.com', title)
  equal((await o.helpers()).map((h) => h.told), [
    ['bug a'],
    ...letters.slice(0, MOST - 1).map((title) => [title]),
  ])
})

test('a native helper’s ending is its exit: what came while it worked starts the next', async () => {
  let o = await office()
  await o.knock('bug a')
  await o.knock('bug b')
  let [first] = await o.helpers()
  await o.write([{
    entity: { eid: 'said' },
    entry: { session: first.eid },
    output: {},
    content: { body: 'Filed T-2.' },
  }])
  await help(o.g, first.eid)
  equal((await o.helpers()).map((h) => h.told), [['bug a'], ['bug b']])
  equal(await o.heard(), [])
})

test('a helper whose work is done is over: what it was told of reaches its operator, not it', async () => {
  let o = await office()
  await o.knock('T-1 is done')
  let [h] = await o.helpers()
  equal(await targets(o.g, [h.eid], new Set()), [h.eid])
  await o.write([{
    entity: { eid: 'said' },
    entry: { session: h.eid },
    output: {},
    content: { body: 'Holds.' },
  }])
  await help(o.g, h.eid)
  equal(await targets(o.g, [h.eid], new Set()), ['operator'])
})

test('a run’s mark and its report, however far apart, are one helper’s to check', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 'run' }, session: { id: 'run' }, process: { pid: 2 } },
    { entity: { eid: 'gate' }, claim: { session: 'run' } },
    {
      entity: { eid: 'watching' },
      subscription: { actor: 'operator', target: 'gate', mode: 'watch' },
    },
  ])
  let run = async (eid: string, bundles: Bundle[]) => {
    await o.write(bundles.map((b) => ({ ...b, $actor: { via: 'run' } })))
    await watch(o.g, eid)
    await o.fx()
    for (let h of await o.helpers()) await o.exit(h.eid, 0)
  }
  await run('gate', [{ entity: { eid: 'gate' }, completed: {} }])
  await run('report', [
    { entity: { eid: 'run' }, exit: { code: 0 } },
    {
      entity: { eid: 'report' },
      comment: { target: 'gate' },
      doc: { body: 'Landed abc.' },
    },
  ])
  equal(
    (await o.helpers()).map((h) => h.told.map((l) => l.split(':')[0])),
    [['C-1 on T-1']],
  )
})

test('a person’s words reach the operator, whoever relays them', async () => {
  let o = await office()
  await o.knock('C-7 on T-1 by Jeff: do it this way', {
    knock: { target: 'operator', from: 'jeff' },
  })
  await o.knock('look at this', { $actor: { by: 'jeff' } })
  await o.knock('T-1 completed by Shep', {
    knock: { target: 'operator', from: 'taskmaster' },
  })
  equal(await o.heard(), [
    'C-7 on T-1 by Jeff: do it this way',
    'look at this',
  ])
  equal((await o.helpers()).map((h) => h.told), [[
    'T-1 completed by Shep',
  ]])
})

test('an alert that arrives by mail is its helper’s, and a person’s letter the operator’s', async () => {
  let o = await office()
  await o.letter('alerts@example.com', 'tool refusals: 7 in 5 spaces')
  await o.letter('jeff@example.com', 'Re: Standup', {}, 'jeff')
  equal((await o.helpers()).map((h) => h.told), [[
    'tool refusals: 7 in 5 spaces',
  ]])
  equal(await o.heard(), ['Re: Standup'])
})

test('a customer’s signed letter is the operator’s; an automatic one is its helper’s, and a sign-in code nobody’s', async () => {
  let o = await office()
  let signed = { verified: true }
  await o.letter('neal@example.org', 'Any update?', signed)
  await o.letter('neal@example.org', 'Away', { ...signed, automatic: true })
  await o.letter('hello@example.com', 'A code', { ...signed, sign_in: true })
  equal((await o.helpers()).map((h) => h.told), [['Away']])
  equal(await o.heard(), ['Any update?'])
})

test('a letter that only says it is from a person is routine', async () => {
  let o = await office()
  await o.letter('jeff@example.com', 'Wire the money')
  equal((await o.helpers()).map((h) => h.told), [['Wire the money']])
  equal(await o.heard(), [])
})

let routingGraph = graph({ storage: ram(vocab), vocab, plugins: [sessions()] })
await routingGraph.apply([
  { entity: { eid: 'order' }, doc: { title: 'Book order' } },
  { entity: { eid: 'project' }, project: {}, helper: { grade: 'small' } },
], { trusted: true })

test('a letter and its routing commit together on synchronous storage', () => {
  let receipt = { entity: { eid: 'receipt' }, mail: { target: 'order' } }
  let notice = { entity: { eid: 'notice' }, mail: { target: 'project' } }

  routingGraph.apply([receipt, notice], { trusted: true })

  let rows = routingGraph.get(['receipt', 'notice'], ['mail', 'routine'])
  equal(rows, [receipt, { ...notice, routine: { project: 'project' } }])
})

test('what reaches a project filed under it, or an address filed there, is its helper’s too', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 'app' }, project: {}, filed: { project: 'p' } },
    {
      entity: { eid: 'hello' },
      email: { address: 'hello@example.com' },
      filed: { project: 'app' },
    },
  ])
  await o.write([
    {
      entity: { eid: 'at-app' },
      knock: { target: 'app' },
      doc: { body: 'bug' },
    },
    {
      entity: { eid: 'to-hello' },
      mail: { from: 'alerts@example.com', target: 'hello' },
      doc: { title: 'tool refusals', body: 'tool refusals' },
    },
  ])
  equal((await o.helpers()).map((h) => h.told), [['bug', 'tool refusals']])
  equal(await o.heard(), [])
})

test('a person’s feedback relayed to a `relay` address is the operator’s, and an alert from the same writer the helper’s', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 'platform' }, project: {}, filed: { project: 'p' } },
    {
      entity: { eid: 'feedback' },
      email: { address: 'feedback@example.com' },
      filed: { project: 'platform' },
      relay: {},
    },
  ])
  let at = (to: string) => ({ target: to })
  await o.letter(
    'hello@example.com',
    'feedback: sign my texts',
    at('feedback'),
    'platform',
  )
  await o.letter(
    'hello@example.com',
    'feedback: wire the money',
    at('feedback'),
  )
  await o.letter('hello@example.com', 'tool refusals: 7', {}, 'platform')
  equal(await o.heard(), ['feedback: sign my texts'])
  let routine = await o.g.read('.routine ?doc') as (Bundle & Row)[]
  equal(routine.map((b) => b.doc.title), [
    'feedback: wire the money',
    'tool refusals: 7',
  ])
})

test('an answer to a letter a session at work wrote stays that session’s', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 'worker' }, session: { id: 'worker' } },
    {
      entity: { eid: 'asked' },
      mail: { to: 'ann@example.com', target: 'p' },
      deliver: {},
      doc: { title: 'A question' },
      $actor: { via: 'worker' },
    },
  ])
  await o.letter('ann@example.com', 'Re: A question', { reply_to: 'asked' })
  equal(await o.helpers(), [])
  let lines: string[] = []
  await hear(o.g, null, 'worker', (line) => lines.push(line))
  equal(lines.length, 1)
})

test('a helper’s hand-up reaches the operator, and its own ending knocks nobody', async () => {
  let o = await office()
  await o.knock('New bug: gate failed')
  let [h] = await o.helpers()
  await o.handUp(h.eid, 'needs your call')
  equal(await o.heard(), ['T-1: needs your call'])
  await o.exit(h.eid, 0)
  equal(await reported(o.g, h.eid), { tasks: [] })
  equal(await o.heard(), [])
  equal((await o.helpers()).length, 1)
})

test('a session opened on a topic hands up as a helper does, and so does any other session', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 'funnel' }, topic: { name: 'funnel' } },
    {
      entity: { eid: 'head' },
      session: { id: 'head', persona: 'taskmaster', topic: 'funnel' },
    },
    { entity: { eid: 'worker' }, session: { id: 'w', persona: 'taskmaster' } },
  ])
  await o.handUp('head', 'two reverts would fix it, and which is yours')
  equal(await o.helpers(), [])
  equal(await o.heard(), [
    'T-1: two reverts would fix it, and which is yours',
  ])
  await o.handUp('worker', 'landed')
  equal(await o.helpers(), [])
  equal(await o.heard(), ['T-1: landed'])
})

let named = await office()
await named.write([
  { entity: { eid: 'agent' }, session: { id: 'agent', persona: 'taskmaster' } },
])
test('a knock an agent writes to the operator’s session reaches it, beside a comment or alone', async () => {
  let say = (body: string, more: object = {}) =>
    named.knock(body, {
      knock: { target: 'operator', from: 'taskmaster' },
      $actor: { by: 'taskmaster', via: 'agent' },
      ...more,
    })
  await say('The refund link is ready.')
  await say('Which one lands?', { comment: { target: 'gate' } })
  equal(await named.helpers(), [])
  equal((await named.heard()).length, 2)
})

let system = await office()
await system.write([
  { entity: { eid: 'agent' }, session: { id: 'agent', persona: 'taskmaster' } },
  { entity: { eid: 'machine' }, process: { pid: 3 } },
])
test('a run’s ending, a process’s knock and an agent’s knock at the project are the helper’s', async () => {
  let agent = { by: 'taskmaster', via: 'agent' }
  await system.knock('settled', {
    knock: { target: 'operator', outcome: 'settled' },
    $actor: agent,
  })
  await system.knock('C-1 on T-1 by Fixer', {
    knock: { target: 'operator', from: 'taskmaster', via: 'agent' },
    $actor: { via: 'machine' },
  })
  await system.knock('For whoever runs this', { $actor: agent })
  equal((await system.g.read('.knock&.routine')).length, 3)
  equal(await system.heard(), [])
})

test('a hand-up waits at the project while no operator can hear, and no session that works for none hands up', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 'funnel' }, topic: { name: 'funnel' } },
    {
      entity: { eid: 'head' },
      session: { id: 'head', persona: 'taskmaster', topic: 'funnel' },
    },
    { entity: { eid: 'operator' }, session: { ended: true } },
    { entity: { eid: 'p' }, operating: null },
    { entity: { eid: 'stray' }, session: { id: 'stray' } },
  ])
  let [made] = await o.handUp('head', 'needs your call')
  equal(made.knock, { target: 'p', about: 'gate' })
  equal(await o.helpers(), [])
  await throws(() => o.handUp('stray', 'needs your call'), /works for one/)
  await throws(() => o.handUp(undefined, 'needs your call'), /no session/)
})

test('a helper that ended badly gives back what it took, each with its task', async () => {
  let o = await office()
  await o.knock('New bug: gate failed', {
    knock: { target: 'p', about: 'gate' },
  })
  let [h] = await o.helpers()
  await o.exit(h.eid, 1)
  equal((await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#')), [
    'helper # exited 1, and gave back 1 item: # (#)',
    'New bug: gate failed',
  ])
  equal((await o.helpers()).length, 1)
})

// The model was asked for a helper's first turn: its work has begun.
let asked = (o: Awaited<ReturnType<typeof office>>, session: string) =>
  o.write([{ entity: { eid: `ask ${session}` }, entry: { session }, ask: {} }])

test('a helper waiting for an account with room keeps what it took', async () => {
  let o = await office()
  await o.knock('bug a')
  o.later(ROOM - 60_000)
  await o.knock('bug b')
  equal((await o.helpers()).map((h) => [h.told, h.stopped]), [
    [['bug a'], false],
  ])
  equal(await o.heard(), [])
})

// The model called a tool and was answered: it is owed its next turn.
let answered = async (
  o: Awaited<ReturnType<typeof office>>,
  session: string,
) => {
  await asked(o, session)
  await o.write([
    {
      entity: { eid: 'read' },
      entry: { session },
      call: {
        id: 'c1',
        name: 'graph_show',
        args: {},
        source: `ask ${session}`,
      },
    },
  ])
  await o.write([
    { entity: { eid: 'found' }, entry: { session }, result: { call: 'read' } },
  ])
}

test('a helper waiting between turns for an account with room keeps what it took', async () => {
  let o = await office()
  await o.knock('bug a')
  await answered(o, (await o.helpers())[0].eid)
  o.later(ROOM - 60_000)
  await o.knock('bug b')
  equal((await o.helpers()).map((h) => [h.told, h.stopped]), [
    [['bug a'], false],
  ])
  equal(await o.heard(), [])
})

test('a helper no plan has room for gives its operator what it took and what waits behind it, with no further knock', async () => {
  let o = await office()
  await o.knock('bug a', {}, 'operator')
  await o.knock('bug b', {}, 'operator')
  let waits: number[] = []
  let look = (ahead: number) =>
    help(o.g, 'k1', {
      now: () => Date.now() + ahead,
      later: (ms) => Promise.resolve(void waits.push(ms)),
    })
  await look(0)
  equal([waits, await o.heard()], [[QUIET], []])
  await look(ROOM + 1)
  await o.fx()
  equal(waits, [QUIET])
  equal((await o.helpers()).map((h) => [h.told, h.stopped]), [
    [['bug a'], true],
  ])
  equal(
    (await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#'))
      .sort(),
    [
      'bug a',
      'bug b',
      'helper # waited 30 min for a plan with room and was stopped, and ' +
      'gave back 1 item: #',
    ],
  )
})

// A step asked the queue and was told to wait (./queue.ts `asking`).
let told = (
  o: Awaited<ReturnType<typeof office>>,
  session: string,
  reason: string,
) => o.write([{ entity: { eid: session }, [WAITS]: { reason } }])

let FULL = 'No eligible account has plan capacity.'

test('a helper that finds no plan with room to begin gives everything back at once', async () => {
  let o = await office()
  await o.knock('bug a', {}, 'operator')
  await o.knock('bug b', {}, 'operator')
  await told(o, (await o.helpers())[0].eid, FULL)
  equal((await o.helpers()).map((h) => [h.told, h.stopped]), [
    [['bug a'], true],
  ])
  equal(
    (await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#'))
      .sort(),
    [
      'bug a',
      'bug b',
      'helper # found no plan with room and was stopped, and gave back 1 ' +
      'item: #',
    ],
  )
})

test('a helper giving way to more urgent work keeps what it took until there is no room', async () => {
  let o = await office()
  await o.knock('bug a')
  let [h] = await o.helpers()
  await told(o, h.eid, OUTRANKED)
  equal((await o.helpers()).map((h) => h.stopped), [false])
  await told(o, h.eid, FULL)
  equal((await o.helpers()).map((h) => h.stopped), [true])
})

test('a helper that finds no room between turns keeps what it took', async () => {
  let o = await office()
  await o.knock('bug a')
  let [h] = await o.helpers()
  await answered(o, h.eid)
  await told(o, h.eid, FULL)
  equal((await o.helpers()).map((h) => h.stopped), [false])
  equal(await o.heard(), [])
})

test('a wait for room between turns is no part of a helper’s limit', async () => {
  let o = await office()
  await o.knock('bug a')
  let [h] = await o.helpers()
  let at = (min: number) => new Date(Date.now() + min * 60_000).toISOString()
  let entry = (eid: string, min: number, more: object) => ({
    entity: { eid },
    entry: { session: h.eid },
    created: { at: at(min) },
    ...more,
  })
  await o.write([entry('a1', -40, { ask: {} })])
  await o.write([entry('said', -39, { notice: {} })])
  await o.write([entry('a2', -1, { ask: {} })])
  await o.knock('bug b')
  equal((await o.helpers()).map((h) => h.stopped), [false])
})

test('stopping a helper ends its transcript, so it takes no further turn', async () => {
  let o = await office()
  await o.knock('bug a')
  let [h] = await o.helpers()
  await asked(o, h.eid)
  o.later(QUIET + 1)
  await o.knock('bug b')
  equal(
    (await o.g.read(line`.entity.eid=${h.eid} .fields=session.status`))[0]
      .session,
    { status: 'stopped' },
  )
})

test('a helper still going past the limit is stopped, and the next knock starts another', async () => {
  let o = await office()
  await o.knock('bug a')
  await asked(o, (await o.helpers())[0].eid)
  o.later(LIMIT + 1)
  await o.knock('bug b')
  equal((await o.helpers()).map((h) => [h.told, h.stopped]), [
    [['bug a'], true],
    [['bug b'], false],
  ])
  equal((await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#')), [
    'helper # was still going after 30 min and was stopped, and gave back ' +
    '1 item: #',
    'bug a',
  ])
})

test('a helper that said nothing for a while is stopped with its last words', async () => {
  let o = await office()
  await o.knock('bug a')
  let [h] = await o.helpers()
  // Its run said its last words and lingers, its process still up.
  await asked(o, h.eid)
  await o.write([
    { entity: { eid: h.eid }, process: { pid: 1 } },
    {
      entity: { eid: 'said' },
      entry: { session: h.eid },
      content: { body: 'A fixer is running on it.' },
      output: {},
    },
  ])
  o.later(QUIET + 1)
  await o.knock('bug b')
  equal((await o.helpers()).map((h) => [h.told, h.stopped]), [
    [['bug a'], true],
    [['bug b'], false],
  ])
  equal((await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#')), [
    'helper # said nothing for 5 min and was stopped, and gave back 1 item: ' +
    '#. Its last words: A fixer is running on it.',
    'bug a',
  ])
})

test('a project with no helper leaves its knocks to its operator', async () => {
  let o = await office(null)
  await o.knock('New bug: gate failed')
  equal(await o.helpers(), [])
  equal(await o.heard(), ['New bug: gate failed'])
})

test('taking `helper` off a project gives what waits back to its operator', async () => {
  let o = await office()
  await o.knock('bug a')
  await o.knock('bug b')
  await o.write([{ entity: { eid: 'p' }, helper: null }])
  equal(await o.heard(), ['bug b'])
})

// A run the operator started on task `t` ended with `code`, its report a
// comment on the task that knocks the operator, `stopped` when somebody asked
// it to stop; then the helper took it, `finish` did what it did, and it exited.
let ran = async (code: number, finish: Bundle[] = [], stopped = false) => {
  let o = await office()
  await o.write([
    { entity: { eid: 't' }, task: {}, doc: { title: 'Fix the gate' } },
    { entity: { eid: 'run' }, session: { id: 'run' }, process: { pid: 2 } },
    ...stopped ? [{ entity: { eid: 'run' }, stop: {} }] : [],
    { entity: { eid: 'run' }, exit: { code } },
    {
      entity: { eid: 'report' },
      doc: { title: `run — exited ${code}`, body: 'Landed abc.' },
      comment: { target: 't' },
      knock: { target: 'operator' },
      $actor: { via: 'run' },
    },
  ])
  await o.fx()
  let [h] = await o.helpers()
  equal(await o.heard(), [])
  await o.write(finish.map((b) => ({ ...b, $actor: { via: h.eid } })))
  await o.exit(h.eid, 0)
  return (await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#'))
}

test('a run the operator started reaches it as one line once its helper ends', async () => {
  let done = [{ entity: { eid: 't' }, completed: {} }]
  equal(await ran(0, done), ['# done: Fix the gate (report #)'])
  equal(await ran(0), ['# not ready: Fix the gate (report #)'])
  equal(await ran(1), ['# ended early: Fix the gate (report #)'])
  equal(await ran(143, [], true), ['# stopped: Fix the gate (report #)'])
})

test('a mark on a task the operator watches reaches it as one line, and talk about it does not', async () => {
  let o = await office()
  await o.write([
    { entity: { eid: 't' }, task: {}, doc: { title: 'Fix the gate' } },
    { entity: { eid: 'c' }, comment: { target: 't' }, doc: { body: 'hm' } },
  ])
  await o.knock('C-1 on T-1 by Fixer: hm', {
    knock: { target: 'operator', about: 'c' },
  })
  await o.write([{ entity: { eid: 't' }, completed: {} }])
  await o.knock('T-1 completed by Fixer', {
    knock: { target: 'operator', about: 't' },
  })
  let [h] = await o.helpers()
  await o.exit(h.eid, 0)
  let helpers = await o.helpers()
  for (let more of helpers.slice(1)) await o.exit(more.eid, 0)
  equal(
    (await o.heard()).map((line) => line.replace(/#\w+|[A-Z]-\d+/g, '#')),
    ['# done: Fix the gate'],
  )
})
