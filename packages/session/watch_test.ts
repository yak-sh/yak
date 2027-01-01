// A task's watchers hear it change: the session that filed it, the session
// holding it, people who commented on it and actors subscribed to it, each once, through a knock its bus
// says (./listen.ts `hear`), committed and run as `session_watch` is.

import { type Actor, type Bundle, type Comp, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { effects } from '@yaks/effects'
import { human, idDoc } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { taskDoc } from '@yaks/task'
import { toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { processDoc } from '@yaks/process/vocab'
import { clock, equal, test } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { statusComputed } from './state.ts'
import { running } from './run.ts'
import { hear } from './listen.ts'
import { watch } from './watch.ts'
import { mentioning } from './mention.ts'

// The session plugin's mention hook alone: the rest of it is not what these
// cases watch.
let naming = () => ({
  name: '@yaks/session',
  hooks: { normalize: mentioning },
})
import { mentions } from '@yaks/id'

// The tracker's time a closed bug's task keeps, as @yaks/heal declares it.
let closedDoc: VocabDoc = {
  $defs: Object.fromEntries(
    [['completed', 'resolved'], ['cancelled', 'archived']].map((
      [mark, time],
    ) => [mark, {
      component: true,
      extends: true,
      type: 'object',
      properties: {
        [time]: { type: 'string', format: 'date-time', stamped: true },
      },
    }]),
  ),
}

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  provenanceDoc,
  docDoc,
  edgeDoc,
  mailDoc,
  notifyDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  processDoc,
  closedDoc,
], [kernelKeywords, edgeKeywords])

let JEFF = { by: 'jeff', via: 'web' }

// A session wearing the project's persona.
let agent = (id: string, more = {}) => ({
  entity: { eid: id },
  session: { id, persona: 'taskmaster', ...more },
})

// A project, the persona its agents wear, Jeff, and three agent sessions: the
// operator Jeff opened, a worker, and one whose harness ended it. `T-7` was
// filed by `filer` and is assigned to Jeff.
let office = async (filer = 'worker', more: Bundle[] = []) => {
  let fx = effects(vocab)
  // Still, so a question and its answer share a moment, as fast writes can.
  let time = clock()
  let g = graph({
    clock: time,
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), naming(), fx],
  })
  let { session_watch } = running(g, {
    holder: 'w',
    model: () => Promise.reject(new Error('no turn is taken here')),
    tools: [],
  })
  fx.handle({ session_watch })
  await g.apply([
    { entity: { eid: 'p' }, project: {} },
    {
      entity: { eid: 'taskmaster' },
      persona: { home: 'p' },
      doc: { title: 'Shep' },
    },
    { entity: { eid: 'jeff' }, person: {}, doc: { title: 'Jeff' } },
    { entity: { eid: 'web' } },
    agent('operator', { operator: true }),
    agent('worker'),
    agent('gone', { ended: true }),
    ...more,
  ], { trusted: true })
  await g.apply([{
    entity: { eid: 't' },
    task: {},
    doc: { title: 'Give the Worker a token', body: 'steps' },
    $actor: { by: 'taskmaster', via: filer },
  }], { trusted: true })
  let write = async (
    bundles: Bundle[],
    actor: Actor = JEFF,
    opts: { stamp?: boolean } = {},
  ) => {
    await g.apply(bundles.map((b) => ({ ...b, $actor: actor })), {
      trusted: true,
      ...opts,
    })
    await fx.idle()
  }
  // What a session hears, marked said: a knock's words, or what else it is
  // told.
  let heard = async (session: string) => {
    let lines: string[] = []
    await hear(g, null, session, (line) => lines.push(line))
    return lines.map((line) =>
      line.startsWith('knock ')
        ? line.slice(line.indexOf(': ') + 2)
        : line.split(' ')[0]
    )
  }
  // The same, as the whole lines.
  let lines = async (session: string) => {
    let lines: string[] = []
    await hear(g, null, session, (line) => lines.push(line))
    return lines
  }
  let [task] = await g.get(['t'])
  return { g, write, heard, lines, time, id: human(vocab)(task) }
}

let done = [{ entity: { eid: 't' }, completed: {} }]
let TITLE = 'Give the Worker a token'

test('Jeff completing a task an agent filed knocks that session once, about the task', async () => {
  let o = await office()
  await o.write(done)
  equal(
    (await o.g.read('.knock.target=worker')).map((k) => k.knock),
    [{ target: 'worker', about: 't', from: 'jeff', via: 'web' }],
  )
  equal(await o.heard('worker'), [`${o.id} completed by Jeff: ${TITLE}`])
  await watch(o.g, 't')
  equal(await o.heard('worker'), [])
  equal(await o.heard('operator'), [])
})

test('a session is not knocked about its own write', async () => {
  let o = await office()
  await o.write(done, { by: 'taskmaster', via: 'worker' })
  equal(await o.heard('worker'), [])
})

test("a filer that is over is told through its project's operator", async () => {
  let o = await office('gone')
  await o.write(done)
  equal(await o.heard('operator'), [`${o.id} completed by Jeff: ${TITLE}`])
})

test("a mark naming nobody who made it, another store's act at its time, knocks nobody", async () => {
  let o = await office('gone', [{ entity: { eid: 'heal' }, process: {} }])
  await o.write([{
    entity: { eid: 't' },
    completed: { at: '2026-11-14T16:06:20.796Z' },
  }], { by: 'taskmaster', via: 'heal' })
  let [t] = await o.g.get(['t'])
  equal(t.completed, { at: '2026-11-14T16:06:20.796Z' })
  equal(await o.g.read('.knock'), [])
})

for (
  let [name, mark] of [
    ['completed', { resolved: '2026-11-14T16:06:20.796Z' }],
    ['cancelled', { archived: '2026-11-14T16:06:20.796Z' }],
  ] as const
) {
  test(`a task ${name} for its tracker bug knocks nobody, though its writer is signed`, async () => {
    let o = await office('gone', [{ entity: { eid: 'heal' }, process: {} }])
    await o.write([{ entity: { eid: 't' }, [name]: mark }], { via: 'heal' })
    let [t] = await o.g.get(['t'])
    equal((t[name] as Comp).via, 'heal')
    equal(await o.g.read('.knock'), [])
  })
}

// What `session` said: an output in its log naming the task.
let says = (session: string, body: string, seq = 1): Bundle => ({
  entity: { eid: `${session}-${seq}` },
  entry: { session, seq },
  output: {},
  content: { body },
})

test('the session holding the task hears it, and one that named it; one told its id does not', async () => {
  let o = await office()
  await o.g.apply([
    agent('holder'),
    agent('talker'),
    agent('helper'),
    { entity: { eid: 't' }, claim: { session: 'holder', at: 'now' } },
    {
      entity: { eid: 'told' },
      entry: { session: 'helper', seq: 1 },
      content: { body: `land ${o.id}` },
    },
  ], { trusted: true })
  await o.write([says('talker', `${o.id} still waits on Jeff`)])
  await o.write([says('talker', `Still waiting on ${o.id}`, 2)])
  await o.write(done)
  equal((await o.heard('holder')).length, 1)
  equal(await o.heard('talker'), [`${o.id} completed by Jeff: ${TITLE}`])
  equal(await o.heard('helper'), [])
})

test("a session that named a task hears a person's comment and its reopening, not an agent's comment or its own act", async () => {
  let o = await office()
  await o.g.apply([agent('talker')], { trusted: true })
  await o.write([says('talker', `Waiting on ${o.id} for you`)])
  await o.write(comment('c1', 'landed 1234abc'), {
    by: 'taskmaster',
    via: 'worker',
  })
  equal(await o.heard('talker'), [])
  await o.write(comment('c2', 'the vault one'))
  let [c2] = await o.g.get(['c2'])
  equal(await o.heard('talker'), [
    `${human(vocab)(c2)} on ${o.id} by Jeff: the vault one`,
  ])
  await o.write(done, { by: 'taskmaster', via: 'talker' })
  equal(await o.heard('talker'), [])
  await o.heard('worker')
  await o.write([{ entity: { eid: 't' }, completed: null }])
  equal(await o.heard('talker'), [`${o.id} reopened by Jeff: ${TITLE}`])
  equal(await o.heard('worker'), [`${o.id} reopened by Jeff: ${TITLE}`])
})

test('a session over hears nothing of a task it named, nor does its operator', async () => {
  let o = await office()
  await o.write([says('gone', `Waiting on ${o.id}`)])
  await o.write(done)
  equal(await o.heard('gone'), [])
  equal(await o.heard('operator'), [])
})

test("a session's comment and brief watch what they name by mention; a mute stands", async () => {
  let o = await office()
  await o.g.apply([
    agent('talker'),
    { entity: { eid: 'u' }, task: {}, doc: { title: 'Another' } },
    { entity: { eid: 'v' }, task: {}, doc: { title: 'Muted' } },
    {
      entity: { eid: 'm' },
      subscription: { actor: 'talker', target: 'v', mode: 'mute' },
    },
  ], { trusted: true })
  let [u, v] = await o.g.get(['u', 'v'])
  await o.write([{
    entity: { eid: 'c1' },
    comment: { target: 'u' },
    doc: { body: `see ${o.id}` },
  }], { by: 'taskmaster', via: 'talker' })
  await o.write([{
    entity: { eid: 'brief' },
    entry: { session: 'talker', seq: 1 },
    call: {
      name: 'Agent',
      args: { prompt: `Work ${human(vocab)(u)}, then ${human(vocab)(v)}` },
    },
  }])
  equal(
    (await o.g.read('.subscription.actor=talker&.order=subscription.target'))
      .map((b) => b.subscription),
    [
      { actor: 'talker', target: 't', mode: 'mention' },
      { actor: 'talker', target: 'u', mode: 'mention' },
      { actor: 'talker', target: 'v', mode: 'mute' },
    ],
  )
})

test('a summary asked in passive lines watches nothing it names', async () => {
  let o = await office()
  let exchange = (id: string, more = {}) => [
    agent(id),
    { entity: { eid: `${id} ask` }, entry: { session: id }, ask: {}, ...more },
  ]
  await o.g.apply([
    ...exchange('summary', { notice: {} }),
    ...exchange('speaker'),
  ], { trusted: true })
  await o.write(['summary', 'speaker'].map((id) => ({
    entity: { eid: `${id} said` },
    entry: { session: id },
    output: { source: `${id} ask` },
    content: { body: `It worked on ${o.id}` },
  })))
  equal(
    (await o.g.read('.subscription.mode=mention'))
      .map((b) => b.subscription),
    [{ actor: 'speaker', target: 't', mode: 'mention' }],
  )
})

let ask = {
  entity: { eid: 't' },
  filed: { project: 'p' },
  decision: {
    question: 'Which?',
    choices: [
      { label: 'Yes', description: 'do it' },
      { label: 'No', description: 'do not' },
    ],
    recommended: 'Yes',
  },
}
let yes = [{ entity: { eid: 't' }, decided: { choice: 'Yes' } }]
let SHEP = { by: 'taskmaster', via: 'operator' }

// The office with `t` a decision `filer` asked.
let asking = async (filer?: string, more?: Bundle[]) => {
  let o = await office(filer, more)
  await o.write([ask], { by: 'taskmaster', via: 'worker' })
  return o
}
// Whether each line a session heard asks it to carry the answer out.
let asked = (lines: string[]) =>
  lines.map((l) => l.includes('yours to carry out'))

test("a person's answer asks the session that asked, once, to file and start its work", async () => {
  let o = await asking()
  await o.write(yes)
  let [line, ...rest] = await o.heard('worker')
  equal(rest, [])
  equal(line.startsWith(`${o.id} answered "Yes" by Jeff: ${TITLE}`), true)
  equal(asked([line]), [true])
  equal(line.includes(`requires ${o.id}`), true)
  equal(await o.heard('operator'), [])
})

test('a decision recorded already answered asks nobody to carry it out', async () => {
  let o = await office()
  await o.write([{
    ...ask,
    entity: { eid: 'recorded' },
    task: {},
    decided: { choice: 'Yes' },
  }])
  equal(asked(await o.heard('worker')).includes(true), false)
  equal(asked(await o.heard('operator')).includes(true), false)
})

test("an agent's answer is news, and asks nobody to carry it out", async () => {
  let o = await asking()
  await o.write(yes, SHEP)
  equal(await o.heard('worker'), [
    `Agent decision: ${o.id} answered "Yes" by Shep: ${TITLE}`,
  ])
})

test("an answer whose asker is over, wearing no persona, asks the decision's operator", async () => {
  let o = await asking('lost', [{
    entity: { eid: 'lost' },
    session: { id: 'lost', ended: true },
  }])
  await o.write(yes)
  equal(asked(await o.heard('operator')), [true])
})

test("a person's answer recorded through the operator asks it all the same", async () => {
  let o = await asking('gone')
  await o.write(yes, { by: 'jeff', via: 'operator' })
  equal(asked(await o.heard('operator')), [true])
})

test("a graph with no knocks hands its host a person's answer, and nobody else's", async () => {
  let quiet = loadVocab([
    kernelDoc,
    idDoc,
    provenanceDoc,
    docDoc,
    edgeDoc,
    taskDoc,
    sessionDoc,
    toolsDoc,
    personaDoc,
    projectDoc,
    processDoc,
  ], [kernelKeywords, edgeKeywords])
  let g = graph({
    clock: clock(),
    storage: ram(quiet, { computed: statusComputed, number: true }),
    vocab: quiet,
    plugins: [ids(quiet)],
  })
  await g.apply([
    { entity: { eid: 'jeff' }, person: {} },
    { entity: { eid: 'taskmaster' }, persona: {} },
    { entity: { eid: 'worker' }, session: { id: 'worker' } },
  ], { trusted: true })
  let told: string[] = []
  for (
    let [eid, by] of [['mine', 'jeff'], ['theirs', 'taskmaster']]
  ) {
    await g.apply([{
      entity: { eid },
      task: {},
      decision: ask.decision,
      $actor: { by: 'taskmaster', via: 'worker' },
    }], { trusted: true })
    await g.apply([{
      entity: { eid },
      decided: { choice: 'Yes' },
      $actor: { by },
    }], { trusted: true })
    await watch(g, eid, { name: 'decided' }, {
      answered: (row) => {
        told.push(row.entity.eid)
        return Promise.resolve()
      },
    })
  }
  equal(told, ['mine'])
})

test('a session that only named the decision hears the answer as news', async () => {
  let o = await asking('worker', [agent('talker')])
  await o.write([says('talker', `asked ${o.id}`)], SHEP)
  await o.write(yes)
  equal(asked(await o.heard('talker')), [false])
  equal(asked(await o.heard('worker')), [true])
})

test('an answer names the unfinished work that already requires it', async () => {
  let o = await asking()
  await o.write([
    { entity: { eid: 'next' }, task: {}, doc: { title: 'Do it' } },
    link('next', 'requires', 't'),
  ], SHEP)
  let [next] = await o.g.get(['next'])
  await o.write(yes)
  let [line] = await o.heard('worker')
  equal(line.includes(`${human(vocab)(next)} already requires ${o.id}`), true)
})

test("an agent's comment knocks the filer; a person's reaches it as a comment once the task is closed", async () => {
  let o = await office()
  await o.write([{
    entity: { eid: 'c1' },
    comment: { target: 't' },
    doc: { body: 'landed 1234abc' },
  }], { by: 'taskmaster', via: 'operator' })
  let [c1] = await o.g.get(['c1'])
  equal(await o.heard('worker'), [
    `${human(vocab)(c1)} on ${o.id} by Shep: landed 1234abc`,
  ])
  // On open work his comment is for the session at work on the task: its
  // holder, or the one started on it (./start.ts).
  await o.write([{
    entity: { eid: 'c2' },
    comment: { target: 't' },
    doc: { body: 'thanks' },
  }])
  equal(await o.heard('worker'), [])
  await o.write(done)
  await o.heard('worker')
  await o.write([{
    entity: { eid: 'c3' },
    comment: { target: 't' },
    doc: { body: 'one more thing' },
  }])
  equal(await o.heard('worker'), ['comment'])
})

test("a person's comment on open work is not passed to the operator for a watcher that is over", async () => {
  let o = await office()
  await o.g.apply([{
    entity: { eid: 's1' },
    subscription: { actor: 'gone', target: 't', mode: 'watch' },
  }], { trusted: true })
  let word = (eid: string) => [{
    entity: { eid },
    comment: { target: 't' },
    doc: { body: 'thanks' },
  }]
  await o.write(word('c1'))
  equal(await o.heard('operator'), [])
  await o.write(done)
  await o.heard('operator')
  await o.write(word('c2'))
  let [c2] = await o.g.get(['c2'])
  equal(await o.heard('operator'), [
    `${human(vocab)(c2)} on ${o.id} by Jeff: thanks`,
  ])
})

let comment = (eid: string, body: string, more = {}): Bundle[] => [{
  entity: { eid },
  comment: { target: 't' },
  doc: { body },
  ...more,
}]

test("a comment's knock carries the comment whole", async () => {
  let o = await office()
  let body = `Landed 1234abc. ${'It works. '.repeat(40)}`.trim()
  await o.write(comment('c1', body), { by: 'taskmaster', via: 'operator' })
  let [line] = await o.heard('worker')
  equal(line.endsWith(`by Shep: ${body}`), true)
})

test("a subagent's comment knocks no session up its line", async () => {
  let o = await office()
  await o.g.apply([
    { entity: { eid: 'file' }, transcript: {} },
    {
      entity: { eid: 'fork' },
      session: { id: 'fork', transcript: 'file' },
      spawned: { parent: 'worker' },
    },
    {
      entity: { eid: 's1' },
      subscription: { actor: 'operator', target: 't', mode: 'watch' },
    },
  ], { trusted: true })
  await o.write(comment('c1', 'landed 1234abc'), {
    by: 'taskmaster',
    via: 'fork',
  })
  equal(await o.heard('worker'), [])
  equal((await o.heard('operator')).length, 1)
})

test("a helper's comment knocks no operator it writes for, and still the filer at work", async () => {
  let o = await office('worker', [
    { ...agent('aide'), helping: { project: 'p' } },
    { entity: { eid: 'sub' }, project: {}, filed: { project: 'p' } },
    { entity: { eid: 'sub-hand' }, persona: { home: 'sub' } },
    agent('left', { persona: 'sub-hand', ended: true }),
  ])
  await o.g.apply([
    {
      entity: { eid: 's1' },
      subscription: { actor: 'left', target: 't', mode: 'watch' },
    },
    {
      entity: { eid: 's2' },
      subscription: { actor: 'sub', target: 't', mode: 'watch' },
    },
  ], { trusted: true })
  await o.write(comment('c1', 'fixer started on it'), {
    by: 'taskmaster',
    via: 'aide',
  })
  equal(await o.heard('operator'), [])
  equal((await o.heard('worker')).length, 1)
})

// `t`, filed by a session that is over and held by a live one, with a sibling
// session holding a task of its own.
let SIBLING = mint(), THEIRS = mint()
let held = async () => {
  let o = await office('gone', [
    agent('holder'),
    agent(SIBLING),
    { entity: { eid: THEIRS }, task: {}, claim: { session: SIBLING } },
  ])
  await o.g.apply([{ entity: { eid: 't' }, claim: { session: 'holder' } }], {
    trusted: true,
  })
  return o
}
let knocked = async (o: Awaited<ReturnType<typeof held>>) =>
  (await o.g.read('.knock')).map((k) => (k.knock as Comp).target).sort()

for (
  let [what, body, via, to] of [
    ['its holder', 'I claim the north cells', SIBLING, ['holder']],
    ['nobody, from its holder', 'Halfway there', 'holder', []],
    ['the operator it names', '@Shep: may I restart?', 'holder', ['operator']],
    ['a session it names', `${SIBLING}: please merge`, 'holder', [SIBLING]],
    ['the holder of a task it names', `See ${THEIRS}`, 'holder', [SIBLING]],
  ] as const
) {
  test(`an agent's comment on a task held by a live session reaches ${what}`, async () => {
    let o = await held()
    await o.write(comment('c1', body), { by: 'taskmaster', via })
    equal(await knocked(o), [...to])
  })
}

test("an answer to a helper's comment reaches the operator it helps", async () => {
  let o = await held()
  await o.g.apply([{ ...agent('aide'), helping: { project: 'p' } }], {
    trusted: true,
  })
  await o.write(comment('c1', 'Which key?'), { by: 'taskmaster', via: 'aide' })
  equal(await knocked(o), ['holder'])
  await o.write(
    comment('c2', 'The vault one', {
      comment: { target: 't', reply_to: 'c1' },
    }),
    { by: 'taskmaster', via: 'holder' },
  )
  equal(await knocked(o), ['holder', 'operator'])
})

test('a task blocked by its holder tells the operator what it waits on', async () => {
  let o = await held()
  await o.write([{ entity: { eid: 't' }, blocked: { on: 'a key' } }], {
    by: 'taskmaster',
    via: 'holder',
  })
  equal(await o.heard('operator'), [
    `${o.id} blocked by Shep: ${TITLE}. Waiting on: a key`,
  ])
})

let SPAWN = toolEid('session_spawn')

// A managed run the worker started on `t`, still at work: its spawn call
// names the task as the worker typed it, and completing the task lets its
// claim go.
let started = async () => {
  let o = await office()
  await o.g.apply([
    { entity: { eid: SPAWN }, tool: { name: 'session_spawn' } },
  ], { trusted: true })
  await o.g.apply([
    {
      entity: { eid: 'spawn-call' },
      call: { to: SPAWN, args: { task: o.id } },
      $actor: { by: 'taskmaster', via: 'worker' },
    },
    {
      entity: { eid: 'run' },
      session: { id: 'run', persona: 'taskmaster', source: 'spawn-call' },
      spawned: { parent: 'worker' },
      process: { pid: 42 },
    },
    {
      entity: { eid: 's1' },
      subscription: { actor: 'operator', target: 't', mode: 'watch' },
    },
  ], { trusted: true })
  return { ...o, run: { by: 'taskmaster', via: 'run' } }
}

test("a run's completion and its receipt are one knock, the report whole", async () => {
  let o = await started()
  await o.write(done, o.run)
  equal(await o.heard('worker'), [])
  equal(await o.heard('operator'), [])
  let report = `Landed 1234abc. ${'It works. '.repeat(40)}`.trim()
  await o.write(
    comment('receipt', report, { knock: { target: 'worker' } }),
    o.run,
  )
  let [line, ...more] = await o.lines('worker')
  equal(more, [])
  equal(line.split(' ').slice(2, 5), ['on', o.id, '(done)'])
  equal(line.startsWith('knock ') && line.endsWith(report), true)
  equal((await o.heard('operator')).length, 1)
})

test('a block and the comment written with it are one knock', async () => {
  let o = await office('gone')
  await o.write([
    { entity: { eid: 't' }, blocked: { on: 'a key' } },
    ...comment('c1', 'I could not reproduce it.'),
  ], { by: 'taskmaster', via: 'worker' })
  // A pool dates its run a moment after the commit.
  await watch(o.g, 't', {
    name: 'blocked',
    at: '2099-01-01T00:00:00.000Z',
    actor: { by: 'taskmaster', via: 'worker' },
  })
  let told = await o.g.read('.knock')
  equal(told.map((k) => k.knock), [{
    target: 'operator',
    about: 'c1',
    from: 'taskmaster',
    via: 'worker',
  }])
})

test('a run that blocks its own task tells of it by its receipt alone', async () => {
  let o = await started()
  await o.write(
    [{ entity: { eid: 't' }, blocked: { on: 'a key' } }],
    o.run,
  )
  equal(await o.heard('worker'), [])
  equal(await o.heard('operator'), [])
  await o.write(
    comment('receipt', 'It waits on a key.', { knock: { target: 'worker' } }),
    o.run,
  )
  equal((await o.heard('worker')).length, 1)
  equal((await o.heard('operator')).length, 1)
})

test('a native run a spawn call started tells of finishing its task by its report alone', async () => {
  let o = await office()
  await o.g.apply([
    { entity: { eid: SPAWN }, tool: { name: 'session_spawn' } },
  ], { trusted: true })
  await o.g.apply([
    {
      entity: { eid: 'spawn-call' },
      call: { to: SPAWN, args: { task: o.id } },
      $actor: { by: 'taskmaster', via: 'worker' },
    },
    {
      entity: { eid: 'run' },
      session: { id: 'run', persona: 'taskmaster', source: 'spawn-call' },
      native: {},
    },
  ], { trusted: true })
  let run = { by: 'taskmaster', via: 'run' }
  await o.write(done, run)
  equal(await o.heard('worker'), [])
  await o.write(
    comment('receipt', 'Landed.', { knock: { target: 'worker' } }),
    run,
  )
  equal((await o.heard('worker')).length, 1)
})

// Tasks `gone` filed, so news of them goes to the project's operator.
let filed = (ids: string[], via: string): Bundle[] =>
  ids.map((eid) => ({
    entity: { eid },
    task: {},
    doc: { title: eid },
    $actor: { by: 'taskmaster', via },
  }))

test('whoever started a run is not knocked for the other tasks it closes, and another watcher is', async () => {
  let o = await started()
  await o.g.apply([
    ...filed(['other', 'twin'], 'worker'),
    {
      entity: { eid: 's2' },
      subscription: { actor: 'operator', target: 'twin', mode: 'watch' },
    },
  ], { trusted: true })
  await o.write([
    { entity: { eid: 'other' }, completed: {} },
    { entity: { eid: 'twin' }, cancelled: { reason: 'Duplicate' } },
  ], o.run)
  equal(await o.heard('worker'), [])
  equal((await o.heard('operator')).length, 1)
})

test("an operator hears of no task its run's helper closes, whoever filed it", async () => {
  let o = await office('gone', [
    {
      entity: { eid: 'sweep' },
      session: { id: 'sweep', persona: 'taskmaster' },
      spawned: { parent: 'operator' },
      native: {},
    },
    {
      entity: { eid: 'hand' },
      session: { id: 'hand', persona: 'taskmaster' },
      spawned: { parent: 'sweep' },
      native: {},
    },
  ])
  await o.g.apply(filed(['a', 'b'], 'gone'), { trusted: true })
  await o.write([{ entity: { eid: 'a' }, cancelled: {} }], {
    by: 'taskmaster',
    via: 'hand',
  })
  equal(await o.heard('operator'), [])
  await o.write([{ entity: { eid: 'b' }, cancelled: {} }], {
    by: 'taskmaster',
    via: 'worker',
  })
  equal((await o.heard('operator')).length, 1)
})

test("a sub-project's watcher that is over is told through the operator above it", async () => {
  let o = await office()
  await o.g.apply([
    { entity: { eid: 'sub' }, project: {}, filed: { project: 'p' } },
    { entity: { eid: 'helper' }, persona: { home: 'sub' } },
    {
      entity: { eid: 'left' },
      session: { id: 'left', persona: 'helper', ended: true },
    },
    {
      entity: { eid: 's1' },
      subscription: { actor: 'left', target: 't', mode: 'watch' },
    },
    {
      entity: { eid: 's2' },
      subscription: { actor: 'operator', target: 't', mode: 'watch' },
    },
  ], { trusted: true })
  await o.write(done)
  equal(await o.heard('operator'), [`${o.id} completed by Jeff: ${TITLE}`])
  await o.write(comment('c1', 'reopening soon'), {
    by: 'taskmaster',
    via: 'operator',
  })
  equal(await o.heard('operator'), [])
})

test('a subscription watches a task, and a mute silences its watcher', async () => {
  let o = await office()
  await o.g.apply([
    {
      entity: { eid: 's1' },
      subscription: { actor: 'operator', target: 't', mode: 'watch' },
    },
    {
      entity: { eid: 's2' },
      subscription: { actor: 'worker', target: 't', mode: 'mute' },
    },
  ], { trusted: true })
  await o.write(done)
  equal(await o.heard('operator'), [`${o.id} completed by Jeff: ${TITLE}`])
  equal(await o.heard('worker'), [])
})

// Jeff's conversation with his assistant, held in another store and standing
// here at its door.
let his = {
  entity: { eid: 'his' },
  session: { door: 'tunnel', person: 'jeff' },
}
let assign = (to: string) => [{
  entity: { eid: 't' },
  filed: { project: 'p', assignee: to },
}]

test('work Jeff commented on tells his conversation when an agent finishes it, never of his own act', async () => {
  let o = await office()
  await o.g.apply([his], { trusted: true })
  await o.write(comment('c1', 'use the vault key'))
  equal(await o.heard('his'), [])
  await o.write(done, { by: 'taskmaster', via: 'worker' })
  equal(await o.heard('his'), [`“${TITLE}” completed by Shep`])
  await o.write(comment('c2', 'landed 1234abc'), {
    by: 'taskmaster',
    via: 'worker',
  })
  equal(await o.heard('his'), [])
  await o.write(comment('c3', 'thanks'))
  equal(await o.heard('his'), [])
})

test("a comment reaches Jeff's conversation only when it answers his own", async () => {
  let o = await office()
  await o.g.apply([his], { trusted: true })
  await o.write(comment('c1', 'which key?'))
  let agent = { by: 'taskmaster', via: 'worker' }
  await o.write(comment('c2', 'landed 1234abc'), agent)
  await o.write(
    comment('c3', 'sure', { comment: { target: 't', reply_to: 'c2' } }),
    agent,
  )
  equal(await o.heard('his'), [])
  await o.write(
    comment('c4', 'the vault one', {
      comment: { target: 't', reply_to: 'c1' },
    }),
    agent,
  )
  equal(
    (await o.heard('his')).map((line) => line.split(' on ')[1]),
    [`“${TITLE}”: the vault one`],
  )
  await o.write(
    comment('c5', 'got it', { comment: { target: 't', reply_to: 'c4' } }),
  )
  equal(await o.heard('his'), [])
})

test("a task filed through Jeff's conversation tells it when it finishes, not of each comment", async () => {
  let o = await office('his', [his])
  await o.write(comment('c1', 'landed 1234abc'), {
    by: 'taskmaster',
    via: 'worker',
  })
  equal(await o.heard('his'), [])
  await o.write(done, { by: 'taskmaster', via: 'worker' })
  equal(await o.heard('his'), [`“${TITLE}” completed by Shep`])
})

test('a person with no conversation standing here is knocked nowhere', async () => {
  let o = await office()
  await o.write(comment('c1', 'use the vault key'))
  await o.write(done, { by: 'taskmaster', via: 'worker' })
  equal(await o.heard('operator'), [])
})

test('a task assigned to Jeff knocks his conversation alone, once', async () => {
  let o = await office()
  await o.g.apply([his], { trusted: true })
  await o.write(assign('jeff'), { by: 'taskmaster', via: 'operator' })
  equal(await o.heard('his'), [
    `“${TITLE}” assigned to you by Shep`,
  ])
  equal(await o.heard('worker'), [])
  await o.write([{ entity: { eid: 't' }, filed: { priority: 1 } }], {
    by: 'taskmaster',
    via: 'operator',
  })
  equal(await o.heard('his'), [])
  await o.write(assign('taskmaster'), { by: 'taskmaster', via: 'operator' })
  equal(await o.heard('worker'), [])
  equal(await o.heard('operator'), [])
})

test('a task moved in with its assignment already told makes no notice or knock', async () => {
  let o = await office()
  let [t] = await o.g.get(['t'])
  let knocks = async () => (await o.g.read('.knock')).length
  let before = await knocks()
  await o.write(
    [{
      entity: { eid: 't' },
      filed: { project: 'p', assignee: 'jeff' },
      notified: { at: (t.created as Comp).at },
    }],
    { by: 'taskmaster', via: 'operator' },
    { stamp: false },
  )
  equal((await o.g.read('.notification')).length, 0)
  equal(await knocks(), before)
})

test('a task moved in without its assignment told does notify its assignee', async () => {
  let o = await office()
  await o.write(
    [{ entity: { eid: 't' }, filed: { project: 'p', assignee: 'jeff' } }],
    { by: 'taskmaster', via: 'operator' },
    { stamp: false },
  )
  equal((await o.g.read('.notification')).length, 1)
})

test('reassigning a moved task still notifies its new assignee', async () => {
  let o = await office('worker', [
    { entity: { eid: 'ana' }, person: {}, doc: { title: 'Ana' } },
  ])
  let [t] = await o.g.get(['t'])
  let shep = { by: 'taskmaster', via: 'operator' }
  await o.write(
    [{
      entity: { eid: 't' },
      filed: { project: 'p', assignee: 'jeff' },
      notified: { at: (t.created as Comp).at },
    }],
    shep,
    { stamp: false },
  )
  equal((await o.g.read('.notification')).length, 0)
  // A later write by Shep, stamped after the move: the clock in this test
  // does not advance, so the stamp is given.
  await o.write(
    [{
      entity: { eid: 't' },
      filed: { project: 'p', assignee: 'ana' },
      updated: {
        at: '2030-01-01T00:00:00.000Z',
        by: 'taskmaster',
        via: 'operator',
      },
    }],
    shep,
    { stamp: false },
  )
  equal((await o.g.read('.notification')).length, 1)
})

test('a task assigned to Jeff notifies him once for each assignment, never of his own', async () => {
  let o = await office()
  let shep = { by: 'taskmaster', via: 'operator' }
  let notes = async () =>
    (await o.g.read('.notification&*')).map((b) => [
      b.notification,
      (b.doc as Comp).title,
      (b.doc as Comp).body,
      (b.created as Comp).by,
    ])
  let note = [
    { to: 'jeff', about: 't', quiet: true },
    TITLE,
    'Assigned to you by Shep.',
    'taskmaster',
  ]
  await o.write(assign('jeff'), shep)
  equal(await notes(), [note])
  await o.write([{ entity: { eid: 't' }, filed: { priority: 1 } }], shep)
  equal(await notes(), [note])
  await o.write(assign('taskmaster'), shep)
  await o.write(assign('jeff'))
  equal(await notes(), [note])
  await o.write(assign('taskmaster'), shep)
  await o.time.advance(1000)
  await o.write(assign('jeff'), shep)
  equal(await notes(), [note, note])
})

test('a decision put to Jeff is its own question, with no notification beside it', async () => {
  let o = await office()
  await o.write([{
    entity: { eid: 'd' },
    task: {},
    decision: { question: 'Which route?', choices: [] },
    filed: { assignee: 'jeff' },
  }], { by: 'taskmaster', via: 'operator' })
  equal((await o.g.read('.notification')).length, 0)
})

test('an id is mentioned whole, never as the start of a longer one', () =>
  equal(
    ['T-7 done', 'see (T-7).', 'T-77', 'XT-7', 'T-7a'].map((t) =>
      mentions(t, 'T-7')
    ),
    [true, true, false, false, false],
  ))

// A native run a spawn started, settled, that filed `t` and named `other`.
let resting = async (more: Bundle[] = []) => {
  let o = await office('run', [
    { entity: { eid: SPAWN }, tool: { name: 'session_spawn' } },
    {
      entity: { eid: 'spawn-call' },
      call: { to: SPAWN, args: {} },
      $actor: { by: 'taskmaster', via: 'worker' },
    },
    {
      entity: { eid: 'run' },
      session: { id: 'run', persona: 'taskmaster', source: 'spawn-call' },
      native: {},
    },
    { entity: { eid: 'other' }, task: {}, doc: { title: 'Other' } },
    {
      entity: { eid: 's1' },
      subscription: { actor: 'run', target: 'other', mode: 'mention' },
    },
  ])
  await o.g.apply([says('run', 'All done.'), ...more], { trusted: true })
  return o
}

test('a run that finished hears nothing of a task it only filed or named', async () => {
  let o = await resting()
  await o.write(comment('c1', 'landed'), { by: 'taskmaster', via: 'operator' })
  await o.write([...done, { entity: { eid: 'other' }, completed: {} }], {
    by: 'taskmaster',
    via: 'operator',
  })
  equal(await o.g.read('.knock.target=run'), [])
})

test('a settled run still holding a task hears of what it filed', async () => {
  let o = await resting([
    { entity: { eid: 'mine' }, task: {}, claim: { session: 'run' } },
  ])
  await o.write(comment('c1', 'landed'), { by: 'taskmaster', via: 'operator' })
  equal((await o.g.read('.knock.target=run')).length, 1)
})

test('a finished run hears the answer to a decision it asked', async () => {
  let o = await resting([
    { entity: { eid: 't' }, decision: { question: 'Which?' } },
  ])
  await o.write([{
    entity: { eid: 't' },
    decided: { choice: 'a' },
    completed: {},
  }])
  equal((await o.g.read('.knock.target=run')).length, 1)
})
