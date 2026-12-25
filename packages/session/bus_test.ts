// An addressed item reaches a native transcript as input, and an outside
// caller as a reply, through the graph interfaces both use.

import { assertEquals } from '@std/assert'
import { storage as objectStore } from '@yaks/durable-object'
import {
  type Bundle,
  type Comp,
  type Graph,
  graph,
  type Storage,
} from '@yaks/graph'
import { processDoc } from '@yaks/process'
import { kernelDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { tick, wakeDoc } from '@yaks/wake'
import { knock as wakeKnock } from './woken.ts'
import { effects } from '@yaks/effects'
import { arrived } from '@yaks/mail'
import { mailDoc } from '@yaks/mail/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { clock, test, until } from '@yaks/testing'
import {
  type Due,
  due,
  feed,
  give,
  heard,
  noted,
  reply,
  ripe,
  scope,
} from './bus.ts'
import { PATH, routes } from './routes.ts'
import { hear, listen, pending, pendingItems } from './listen.ts'
import { LEASE, operate } from './operating.ts'
import { statusOf } from './state.ts'
import { sessionDoc } from './comp.ts'
import { sessionDerived, statusComputed } from './status.ts'
import { sessions } from './plugin.ts'
import { service } from './service.ts'
import { durable } from '../durable-object/testing.ts'
import { preparedStore } from '../sqlite/testing.ts'
import { parse } from '@yaks/query'
import { runs } from './tools.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  processDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  personaDoc,
  projectDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
  wakeDoc,
])
let memory = () => ram(vocab, { computed: statusComputed })
let derived = sessionDerived(vocab)
let lite = () => preparedStore(vocab, { derived })
let bare = (store: Storage = memory(), woke?: (eid: string) => void) => {
  let fx = effects(vocab)
  fx.handle({ session_run: (e) => woke?.(e.entity.eid) })
  return graph({ vocab, storage: store, plugins: [sessions(), fx] })
}
// What a test starts from, applied through the graph once as the module loads,
// and the rows it left laid into a store of each test's own.
let image = async (...batches: Bundle[][]): Promise<Bundle[]> => {
  let g = bare()
  let rows: Bundle[] = []
  for (let b of batches) rows.push(...await g.apply(b, { trusted: true }))
  return rows
}
let laid = (rows: Bundle[], store: Storage = memory()) => {
  store.tx((tx) => tx.patch(rows))
  return store
}
// A scenario run once as the module loads, and what it saw for its test to
// read: in a suite the bus has run too few times to be optimized, and a pass
// of its reads, or a write through the graph's whole apply, costs about a
// millisecond there. A refusal is thrown in the test, not at the load.
let scene = <T>(run: () => Promise<T>): Promise<() => T> =>
  run().then((seen) => () => seen, (error) => () => {
    throw error
  })
// A comment a person wrote: the bus hears people, never agents.
let human = { created: { by: 'owner' } }
let fresh = async (
  store: Storage = memory(),
  woke?: (eid: string) => void,
) => {
  let g = bare(store, woke)
  await g.apply([
    { entity: { eid: 'owner' }, person: {}, doc: { title: 'Owner' } },
    { entity: { eid: 'native' }, session: { id: 'native' } },
    { entity: { eid: 'outside' }, session: { id: 'outside' } },
    {
      entity: { eid: 'start' },
      entry: { session: 'native' },
      content: { body: 'start' },
      using: {},
    },
    {
      entity: { eid: 'page' },
      doc: { title: 'Page' },
      claim: { session: 'native' },
    },
    {
      entity: { eid: 'note' },
      comment: { target: 'page' },
      doc: { body: 'please check' },
      ...human,
    },
    {
      entity: { eid: 'knock' },
      knock: { target: 'native' },
      doc: { body: 'child finished' },
    },
    {
      entity: { eid: 'letter' },
      mail: { from: 'a@example.com', to: 'b@example.com' },
      deliver: { to: 'outside' },
      doc: { title: 'A letter' },
    },
  ], { trusted: true })
  return g
}

test('native bus delivery appends input and marks the item once', async () => {
  let wakes: string[] = []
  let g = await fresh(undefined, (eid) => wakes.push(eid))
  wakes.length = 0
  assertEquals(await feed(g), 2)
  let entries = await g.read('.entry.session=native&*')
  assertEquals(
    entries.slice(1).map((e) => (e.content as { body: string }).body).sort(),
    [
      'comment #note on #page from #owner: please check',
      'knock #knock at #native: child finished',
    ],
  )
  assertEquals(entries.slice(1).every((e) => !!e.attention), true)
  assertEquals(
    entries.slice(1).every((e) => wakes.includes(e.entity.eid)),
    true,
  )
  assertEquals(
    (await g.get(['note', 'knock'])).map((b) => !!b.notified),
    [true, true],
  )
  assertEquals(await feed(g), 0)
  assertEquals((await g.read('.entry.session=native')).length, 3)
})

// The object's transaction commits when its body returns, so the check for a
// session waiting on budget has to answer inside it.
test('native bus delivery lands inside a Durable Object transaction', async () => {
  using db = durable()
  let told: string[] = []
  let s = objectStore(db, vocab, {
    derived,
    report: (e) => void told.push(e.name),
  })
  s.install()
  let g = await fresh(s)
  assertEquals([await feed(g), told], [2, []])
})

test('a plan reset delivers held news and its resume note together', async () => {
  let g = await fresh()
  let at = '2026-12-22T11:00:00.000Z'
  let [pause] = await runs({ vocab, clock: clock(Date.parse(at) - 60_000) })
    .session_pause!(
      {
        entity: { eid: 'pause-call' },
        call: { args: { until: at, note: 'capacity is back' } },
        $actor: { via: 'native' },
      },
      g,
    )
  let inFlight = await due(g)
  await g.apply([pause])
  assertEquals(await give(g, inFlight.filter((d) => d.session == 'native')), 0)
  assertEquals(await feed(g), 0)
  assertEquals((await g.get(['note', 'knock'])).map((b) => !!b.notified), [
    false,
    false,
  ])
  await tick(g, Date.parse(at))
  // A firing is not the release: the scheduler's effect has not posted the note yet.
  assertEquals(await feed(g), 0)
  let commits: Bundle[][] = []
  g.use({
    name: 'capture',
    hooks: { effect: (bundles) => (commits.push(bundles), bundles) },
  })
  await wakeKnock(g, pause.entity.eid)
  let next = noted(scope(), commits[0])
  assertEquals(await feed(g, next), 3)
  assertEquals(commits[1].filter((b) => !!b.intake).length, 3)
  let [note, knock] = await g.get(['note', 'knock'])
  assertEquals([!!note.notified, !!knock.notified], [true, true])
  assertEquals(
    commits[1].filter((b) => !!b.intake).some((b) =>
      String((b.content as Comp).body).endsWith('capacity is back')
    ),
    true,
  )
  assertEquals(await feed(g), 0)
})

test('a knock written through a session the transcript started names that worker; another session\u2019s names none', async () => {
  let g = await fresh()
  await g.apply([
    { entity: { eid: 'worker' }, session: {}, spawned: { parent: 'native' } },
    {
      entity: { eid: 'report' },
      knock: { target: 'native' },
      doc: { body: 'task done' },
      $actor: { via: 'worker' },
    },
    {
      entity: { eid: 'aside' },
      knock: { target: 'native' },
      doc: { body: 'a reading' },
      $actor: { via: 'outside' },
    },
  ], { trusted: true })
  await feed(g)
  let said = new Map(
    (await g.read('.entry.session=native&.attention&*')).map((e) => [
      (e.content as { body: string }).body.split(': ').at(-1),
      e.attention,
    ]),
  )
  assertEquals(said.get('task done'), { worker: 'worker' })
  assertEquals(said.get('a reading'), {})
  assertEquals(said.get('child finished'), {})
})

// How many inputs each committed batch wrote to a transcript from the bus.
let batches = (g: Graph) => {
  let seen: number[] = []
  g.use({
    name: 'batches',
    hooks: {
      effect: (bundles) => {
        let inputs = bundles.filter((b) => b.attention).length
        if (inputs) seen.push(inputs)
        return bundles
      },
    },
  })
  return seen
}

let together = await scene(async () => {
  let g = await fresh()
  let seen = batches(g)
  return { said: await feed(g), seen }
})
test('all that waits for a native transcript is written in one batch', () => {
  assertEquals(together(), { said: 2, seen: [2] })
})

let taken = await scene(async () => {
  let g = await fresh()
  let owed = await due(g)
  await g.apply([{ entity: { eid: 'note' }, notified: {} }])
  let seen = batches(g)
  let said = await give(g, owed)
  let inputs = (await g.read('.entry.session=native&*')).slice(1)
  return { said, seen, lines: inputs.map((e) => (e.content as Comp).body) }
})
test('an item given elsewhere first is left out of the batch, and the rest land', () => {
  assertEquals(taken(), {
    said: 1,
    seen: [1],
    lines: ['knock #knock at #native: child finished'],
  })
})

// A line owed `session`, its item written `at` seconds.
let line = (session: string, at?: number): Due => ({
  session,
  item: {
    entity: { eid: `${session}${at}` },
    ...at == null ? {} : { created: { at: new Date(at * 1000).toISOString() } },
  },
  line: '',
  same: [],
})
let waits = (lines: Due[], now: number) => {
  let { ready, held, at } = ripe(lines, now * 1000, 5000)
  return [ready.length, held.length, at / 1000]
}

test('lines wait for more through a quiet window, each session on its own', () => {
  let burst = [line('a', 0), line('a', 3)]
  assertEquals(waits(burst, 7), [0, 2, 8])
  assertEquals(waits(burst, 8), [2, 0, Infinity])
  assertEquals(waits([...burst, line('b', 1)], 7), [1, 2, 8])
  assertEquals(waits([line('a'), line('a', 3)], 4), [2, 0, Infinity])
})

test('lines that keep coming are said six windows after the first', () => {
  let stream = Array.from({ length: 10 }, (_, i) => line('a', i * 4))
  assertEquals(waits(stream.slice(0, 8), 29), [0, 8, 30])
  assertEquals(waits(stream.slice(0, 8), 30), [8, 0, Infinity])
})

test('SQLite finds the same addressed comment and knock', async () => {
  let g = await fresh(lite())
  assertEquals(await feed(g), 2)
  assertEquals(
    (await g.get(['note', 'knock'])).map((b) => !!b.notified),
    [true, true],
  )
})

for (let [name, storage] of [['RAM', memory], ['SQLite', lite]] as const) {
  let stopped = await scene(async () => {
    let g = await fresh(storage())
    await g.apply([
      { entity: { eid: 'halt' }, entry: { session: 'native' }, stop: {} },
      ...[1, 2, 3, 4].map((i): Bundle => ({
        entity: { eid: `late-${i}` },
        entry: { session: 'native' },
        output: { source: 'start' },
        content: { body: 'An already admitted step finished.' },
      })),
    ], { trusted: true })
    let before = await feed(g)
    let queued = !(await g.get(['knock']))[0].notified
    await g.apply([{
      entity: { eid: 'resume' },
      entry: { session: 'native' },
      content: { body: 'Continue.' },
      using: {},
    }], { trusted: true })
    return { before, queued, after: await feed(g) }
  })
  test(`${name} leaves bus messages queued after a stop until explicit input`, () => {
    assertEquals(stopped(), { before: 0, queued: true, after: 2 })
  })
  let failed = await scene(async () => {
    let g = await fresh(storage())
    let line = (eid: string, more: object): Bundle => ({
      entity: { eid },
      entry: { session: 'native' },
      ...more,
    })
    await g.apply([
      line('asked', { ask: {} }),
      line('no', {
        refusal: { code: 'claude' },
        output: { source: 'asked' },
        content: { body: 'rate_limit' },
      }),
    ], { trusted: true })
    await feed(g)
    let [s] = await g.get(['native'])
    let said = await g.read('.entry.session=native&.intake&*')
    return {
      said: said.map((e) => (e.content as { body: string }).body),
      status: (s.session as { status: string }).status,
    }
  })
  test(`${name} says to a failed transcript only what is said to it by name, which opens its next turn`, () => {
    assertEquals(failed(), {
      said: ['knock #knock at #native: child finished'],
      status: 'pending',
    })
  })
}

let nativeWrap = await scene(async () => {
  let g = await fresh()
  await g.apply([{ entity: { eid: 'native' }, session: { id: null } }])
  let patch = await runs({ vocab }).session_wrap!({
    entity: { eid: 'wrap-call' },
    call: { args: { session: 'native' } },
  }, g)
  await g.apply(patch)
  return await g.get(['native', 'page'])
})
test('wrapping a native transcript without a runner id ends it and releases work', () => {
  let [session, page] = nativeWrap()
  assertEquals(session.session, { ended: true, status: 'stopped' })
  assertEquals(page.claim, undefined)
})

test('an outside caller receives what was addressed to its session once', async () => {
  let g = await fresh()
  let call = { entity: { eid: 'call' }, created: { via: 'outside' } }
  let first = await reply({ graph: g }, call)
  assertEquals(first.length, 1)
  assertEquals(
    (first[0].content as { body: string }).body.includes('A letter'),
    true,
  )
  assertEquals((await g.get(['letter']))[0].notified != null, true)
  assertEquals(await reply({ graph: g }, call), [])
})

// An outside session and a letter delivered to it, before its harness reports
// to the hook door and after.
let letter = (eid: string, title: string): Bundle => ({
  entity: { eid },
  mail: { from: 'a@example.com', to: 'b@example.com' },
  deliver: { to: 'outside' },
  doc: { title },
})
// Each listener owns a private graph, its fixed history admitted once. These
// outside callers have no native process, persona or project to listen on
// behalf of.
let words = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})
let hookVocab = loadVocab([
  words(kernelDoc, 'entity'),
  provenanceDoc,
  words(docDoc, 'doc'),
  words(sessionDoc, 'session', 'hooked', 'entry', 'using'),
  words(mailDoc, 'mail', 'deliver', 'notified'),
])
let outside = (rows: Bundle[]) =>
  graph({
    vocab: hookVocab,
    storage: laid(rows, ram(hookVocab, { computed: statusComputed })),
  })
let fork = { session_id: 'outside', agent_id: 'fork' }
let call = { entity: { eid: 'call' }, created: { via: 'outside' } }
// Whether an item was said to the session it was for.
let said = async (g: Graph, eid: string) =>
  (await g.get([eid]))[0].notified != null
// Whether a hook door's answer adds this text to the session's context.
let tells = (answer: object, text: string) =>
  ((answer as { hookSpecificOutput?: { additionalContext?: string } })
    .hookSpecificOutput?.additionalContext ?? '').includes(text)

let posted = await scene(async () => {
  let g = outside(
    await image([
      { entity: { eid: 'outside' }, session: { id: 'outside' } },
      letter('letter', 'A letter'),
    ]),
  )
  return {
    fork: await heard({ graph: g }, fork),
    forkSaid: await said(g, 'letter'),
    // a subagent's own tool reply, which wears the session's id, takes nothing
    reply: await reply({ graph: g }, call),
    replySaid: await said(g, 'letter'),
    told: tells(
      await heard({ graph: g }, {
        session_id: 'outside',
        hook_event_name: 'PostToolUse',
      }),
      'A letter',
    ),
    toldSaid: await said(g, 'letter'),
    // the mark names the session that heard it, not the door's process
    carrier: ((await g.get(['letter']))[0].notified as Comp).via,
    // and from then on it is a hooked session
    hooked: !!(await g.get(['outside']))[0].hooked,
  }
})
test('a session hears at its own hook, never through a subagent', () => {
  assertEquals(posted(), {
    fork: {},
    forkSaid: false,
    reply: [],
    replySaid: false,
    told: true,
    toldSaid: true,
    carrier: 'outside',
    hooked: true,
  })
})

let hooked = await scene(async () => {
  let g = outside(
    await image([
      { entity: { eid: 'outside' }, session: { id: 'outside' }, hooked: {} },
      letter('later', 'A later letter'),
    ]),
  )
  return {
    reply: await reply({ graph: g }, call),
    fork: await heard({ graph: g }, fork),
    forkSaid: await said(g, 'later'),
    told: tells(
      await heard({ graph: g }, { session_id: 'outside' }),
      'A later letter',
    ),
  }
})
test('a hooked session hears nothing through a tool reply, only at its hook', () => {
  assertEquals(hooked(), { reply: [], fork: {}, forkSaid: false, told: true })
})

// The hook door's answer to a PostToolUse event, abandoned by the harness
// while the door works when `hangUp`.
let door = async (g: Graph, hangUp = false) => {
  let gone = new AbortController()
  let answer = routes({ graph: g }).find((r) => r.path == PATH)!.handle(
    new Request(`http://door${PATH}`, {
      method: 'POST',
      body: JSON.stringify({
        session_id: 'outside',
        hook_event_name: 'PostToolUse',
      }),
      signal: gone.signal,
    }),
  )
  if (hangUp) gone.abort()
  return await (await answer).json()
}
let abandoned = await scene(async () => {
  let g = outside(
    await image([
      { entity: { eid: 'outside' }, session: { id: 'outside' }, hooked: {} },
      letter('knock', 'A knock'),
    ]),
  )
  let lost = await door(g, true)
  let saidLost = await said(g, 'knock')
  let next = await door(g)
  return {
    lost: tells(lost, 'A knock'),
    saidLost,
    next: tells(next, 'A knock'),
    saidNext: await said(g, 'knock'),
  }
})
test('a line the harness gave up on at its hook stays owed for the next', () => {
  assertEquals(abandoned(), {
    lost: false,
    saidLost: false,
    next: true,
    saidNext: true,
  })
})

test('the session duty delivers without a Claude transcript directory', async () => {
  let g = await fresh()
  let stop = new AbortController()
  let run = service({ graph: g }, { find: false, quiet: 0 }, stop.signal)
  try {
    await until(async () =>
      (await g.get(['knock', 'note'])).every((b) => b.notified)
    )
    assertEquals((await g.read('.entry.session=native')).length, 3)
  } finally {
    stop.abort()
    await run
  }
})

test('a comment at a session itself is never fed; an outside session hears every comment on what it holds', async () => {
  let g = await fresh()
  await g.apply([
    {
      entity: { eid: 'direct' },
      comment: { target: 'outside' },
      doc: { body: 'direct words' },
      ...human,
    },
    {
      entity: { eid: 'task' },
      doc: { title: 'claimed' },
      claim: { session: 'outside' },
    },
    {
      entity: { eid: 'claimed-note' },
      comment: { target: 'task' },
      doc: { body: 'claimed words' },
      ...human,
    },
  ], { trusted: true })
  let first = await reply({ graph: g }, {
    entity: { eid: 'call2' },
    created: { via: 'outside' },
  })
  assertEquals(first.length, 2) // letter and claimed comment, never direct comment
  assertEquals((await g.get(['direct']))[0].notified != null, false)
  assertEquals((await g.get(['claimed-note']))[0].notified != null, true)
  await g.apply([{
    entity: { eid: 'at-native' },
    comment: { target: 'native' },
    doc: { body: 'direct words' },
    ...human,
  }], { trusted: true })
  await feed(g)
  assertEquals((await g.get(['at-native']))[0].notified != null, false)
})

// A task a native transcript holds, filed by a person, and a comment on it.
let holding = async (store: Storage, via?: string) => {
  let g = await fresh(store)
  await g.apply([
    { entity: { eid: 'agent' }, session: { id: 'agent' } },
    {
      entity: { eid: 'held' },
      task: {},
      doc: { title: 'Held' },
      claim: { session: 'native' },
    },
  ], { trusted: true })
  // The pass a commit starts asks about what it wrote; the next, everything.
  let wrote = await g.apply([{
    entity: { eid: 'word' },
    comment: { target: 'held' },
    doc: { body: 'try the other way' },
    $actor: { by: via ?? 'owner', via: via ?? 'owner' },
  }])
  await feed(g, noted(scope(), wrote))
  await feed(g)
  return (await g.read('.entry.session=native&.attention&*'))
    .map((e) => (e.content as { body: string }).body)
    .filter((body) => body.includes('word'))
}
for (let [name, storage] of [['RAM', memory], ['SQLite', lite]] as const) {
  let person = await scene(() => holding(storage()))
  let agent = await scene(() => holding(storage(), 'agent'))
  let own = await scene(() => holding(storage(), 'native'))
  test(`${name}: a native transcript gets a person's comment on a task it holds as one input, never an agent's`, () => {
    assertEquals(person(), [
      'comment #word on #held from #owner: try the other way',
    ])
    assertEquals(agent(), [])
    assertEquals(own(), [])
  })
}

test('a process-backed harness claim still hears comments with a using entry', async () => {
  let g = await fresh(lite())
  // The spawned runner's using entry is a request to its outside process; it
  // does not make the transcript native and deaf to claimed-work comments.
  await g.apply([
    { entity: { eid: 'outside' }, process: { pid: 1234 } },
    {
      entity: { eid: 'outside-start' },
      entry: { session: 'outside' },
      content: { body: 'outside start' },
      using: {},
    },
    {
      entity: { eid: 'outside-task' },
      claim: { session: 'outside' },
      doc: { title: 'task' },
    },
    {
      entity: { eid: 'outside-note' },
      comment: { target: 'outside-task' },
      doc: { body: 'person reply' },
      ...human,
    },
  ], { trusted: true })
  let lines = await reply({ graph: g }, {
    entity: { eid: 'outside-call' },
    created: { via: 'outside' },
  })
  assertEquals(lines.length, 2)
  assertEquals((await g.get(['outside-note']))[0].notified != null, true)
  assertEquals((await g.read('.entry.session=outside')).length, 1)
})

// A letter a session wrote, and the far side's answer to it: the reply is
// that session's to hear, once, and waits unsaid while nobody hears it.
let correspond = async (g: Awaited<ReturnType<typeof fresh>>, by: string) => {
  await g.apply([{
    entity: { eid: `sent-${by}` },
    mail: { from: 'project@example.com', message_id: `sent-${by}@example` },
    deliver: { to: 'person' },
    doc: { title: 'A question' },
    $actor: { by: 'project', via: by },
  }])
  await g.apply([{
    entity: { eid: `answer-${by}` },
    mail: {
      from: 'person@example.com',
      to: 'project@example.com',
      reply_to: `sent-${by}`,
    },
    doc: { title: 'Re: A question', body: 'Yes, go ahead.' },
    $actor: { by: 'person' },
  }])
}

for (
  let [name, store] of [['RAM', memory], ['SQLite', lite]] as const
) {
  test(`${name}: a reply reaches the session that wrote the letter, once, and waits unheard`, async () => {
    let g = await fresh(store())
    await g.apply([
      { entity: { eid: 'gone' }, session: { id: 'gone' } },
      { entity: { eid: 'person' }, person: {}, doc: { title: 'Person' } },
      { entity: { eid: 'project' }, doc: { title: 'Project' } },
    ], { trusted: true })
    for (let by of ['outside', 'native', 'gone']) await correspond(g, by)
    let call = { entity: { eid: 'call' }, created: { via: 'outside' } }
    let heard = await reply({ graph: g }, call)
    assertEquals(
      heard.map((b) => (b.content as { body: string }).body)
        .filter((line) => line.includes('Yes, go ahead.')).length,
      1,
    )
    assertEquals(await said(g, 'answer-outside'), true)
    // the knock, the comment on its page, and the native session's reply
    assertEquals(await feed(g), 3)
    let input = await g.read('.entry.session=native&*')
    assertEquals(
      input.some((e) =>
        (e.content as { body: string }).body.includes('Yes, go ahead.')
      ),
      true,
    )
    assertEquals(await said(g, 'answer-native'), true)
    // Nobody hears for a session that is not listening: its reply waits.
    assertEquals(await said(g, 'answer-gone'), false)
    assertEquals((await reply({ graph: g }, call)).length, 0)
  })
}

// A project whose persona two native transcripts wear, one at work with a
// knock of its own and one at rest, and news held for the project.
let HELD = await image([
  { entity: { eid: 'p' }, project: {} },
  { entity: { eid: 'operator' }, persona: { home: 'p' } },
  {
    entity: { eid: 'native' },
    session: { id: 'native', persona: 'operator' },
  },
  {
    entity: { eid: 'start' },
    entry: { session: 'native' },
    content: { body: 'start' },
    using: {},
  },
  {
    entity: { eid: 'knock' },
    knock: { target: 'native' },
    doc: { body: 'child finished' },
  },
  { entity: { eid: 'resting' }, session: { persona: 'operator' } },
  {
    entity: { eid: 'asked' },
    entry: { session: 'resting' },
    content: { body: 'look into it' },
    using: {},
  },
  {
    entity: { eid: 'answered' },
    entry: { session: 'resting' },
    output: { source: 'asked' },
    content: { body: 'done' },
  },
  { entity: { eid: 'news' }, knock: { target: 'p' }, doc: { body: 'bug' } },
])

// This fixture holds knocks, not mail: keep the graph's real transcript and
// project rules without installing unrelated letter delivery paths.
let heldVocab = loadVocab([
  words(kernelDoc, 'entity'),
  provenanceDoc,
  words(docDoc, 'doc'),
  words(notifyDoc, 'knock'),
  words(toolsDoc, 'content', 'output'),
  words(mailDoc, 'notified'),
  words(personaDoc, 'persona'),
  words(projectDoc, 'project'),
  words(sessionDoc, 'session', 'entry', 'using', 'claim'),
])
// This history is immutable: derive its statuses once when it is laid down,
// rather than re-deriving every transcript on every projected bus read.
let heldStatuses = new Map(
  HELD.filter((b) => b.session).map((b) => [
    b.entity.eid,
    statusOf(
      HELD.filter((entry) =>
        (entry.entry as { session?: string })?.session == b.entity.eid
      ),
    ),
  ]),
)
let heldStorage = laid(
  HELD,
  ram(heldVocab, {
    computed: { 'session.status': (b) => heldStatuses.get(b.entity.eid) },
  }),
)
let held = graph({ vocab: heldVocab, storage: heldStorage })
held.get = heldStorage.get
held.read = (query, opts) =>
  heldStorage.read(typeof query == 'string' ? parse(query) : query, opts)

test('RAM: what is held for a project is fed to its transcript at work, never one at rest', async () => {
  let g = held
  assertEquals(
    (await due(g)).map(({ session, item }) => [session, item.entity.eid]),
    [['native', 'knock'], ['native', 'news']],
  )
})

test('project-held news waits for a native turn, but addressed news never waits', async () => {
  let news = HELD.find((b) => b.entity.eid == 'news')!
  let knock = HELD.find((b) => b.entity.eid == 'knock')!
  let working = (session: string) =>
    ['pending', 'running'].includes(statusOf(
      HELD.filter((b) => (b.entry as { session?: string })?.session == session),
    ))
  let due: string[][] = []
  for (let session of ['native', 'resting']) {
    for (
      let item of await pendingItems(
        session,
        true,
        working(session),
        session == 'native' ? [knock] : [],
        () => [news],
      )
    ) due.push([session, item.entity.eid])
  }
  assertEquals(due, [['native', 'knock'], ['native', 'news']])
  // Rest only withholds project news, not a knock addressed to the transcript.
  let direct = { ...knock, knock: { target: 'resting' } }
  assertEquals(
    await pendingItems('resting', true, false, [direct], () => {
      throw new Error('a transcript at rest must not read project news')
    }),
    [direct],
  )
  // An outside listener hears held news on its own call, between turns too.
  assertEquals(await pendingItems('outside', false, false, [], () => [news]), [
    news,
  ])
})

let operatorNews = await scene(async () => {
  let g = await fresh()
  await g.apply([
    { entity: { eid: 'project' }, project: {} },
    { entity: { eid: 'app' }, project: {}, filed: { project: 'project' } },
    { entity: { eid: 'persona' }, persona: { home: 'project' } },
    {
      entity: { eid: 'hello' },
      email: { address: 'hello@example.app' },
      filed: { project: 'app' },
    },
    ...['locus', 'chat', 'busy-chat'].flatMap((id) => [
      {
        entity: { eid: id },
        session: {
          persona: 'persona',
          operator: true,
          ...id == 'locus' ? { standing: 'project operator' } : {},
        },
      },
      {
        entity: { eid: id + '-ask' },
        entry: { session: id },
        using: {},
        content: { body: 'Hello' },
      },
      ...id == 'busy-chat' ? [] : [{
        entity: { eid: id + '-reply' },
        entry: { session: id },
        output: { source: id + '-ask' },
        content: { body: 'Hi' },
      }],
    ]),
    {
      entity: { eid: 'project-mail' },
      mail: { from: 'owner@example.app', target: 'hello' },
      doc: { title: 'Project mail' },
    },
    {
      entity: { eid: 'project-knock' },
      knock: { target: 'app' },
      doc: { body: 'Project knock' },
    },
  ], { trusted: true })
  let pass = scope()
  pass.items.add('project-mail')
  pass.items.add('project-knock')
  let lines = await due(g, pass)
  await give(g, lines)
  return {
    delivered: lines.map(({ session, item }) => [session, item.entity.eid])
      .sort(),
    repeated: (await due(g, pass)).map(({ item }) => item.entity.eid),
  }
})

test('the bus wakes the standing operator for project mail and knocks once', () =>
  assertEquals(operatorNews(), {
    delivered: [['locus', 'project-knock'], ['locus', 'project-mail']],
    repeated: [],
  }))

test('a mailbox routes its correspondent’s letters and replies to the named conversation', async () => {
  let g = bare()
  let from = 'owner@example.com', to = 'project@example.com'
  let other = 'other@example.com'
  await g.apply([
    {
      entity: { eid: 'mailbox' },
      project: {},
      email: { address: to },
      helper: { grade: 'small' },
      mail_route: { from: 'owner', session: 'conversation' },
    },
    { entity: { eid: 'owner' }, person: {}, email: { address: from } },
    { entity: { eid: 'other' }, person: {}, email: { address: other } },
    { entity: { eid: 'persona' }, persona: { home: 'mailbox' } },
    {
      entity: { eid: 'conversation' },
      session: { persona: 'persona', operator: true },
    },
    {
      entity: { eid: 'standing' },
      session: { persona: 'persona', operator: true, standing: 'standup' },
    },
    {
      entity: { eid: 'start' },
      entry: { session: 'standing' },
      using: {},
    },
    {
      entity: { eid: 'sent' },
      deliver: { to: 'owner' },
      mail: { from: to, message_id: 'sent@example.com' },
      $actor: { via: 'standing' },
    },
  ], { trusted: true })

  let receive = arrived({ graph: g, domain: 'example.com' })
  let letter = async (
    eid: string,
    sender: string,
    vouched: boolean,
    replyTo?: string,
  ) =>
    await g.apply(
      await receive({
        from: sender,
        to,
        headers: new Headers({
          From: sender,
          Subject: eid,
          'Message-ID': `<${eid}@example.com>`,
          ...replyTo ? { 'In-Reply-To': `<${replyTo}>` } : {},
        }),
      }, { eid, text: eid, vouched }),
    )
  await letter('new', from, true)
  await letter('answer', from, true, 'sent@example.com')
  await letter('unverified', from, false, 'sent@example.com')
  await letter('project-news', other, true)

  let [answer] = await g.get(['answer'], ['mail'])
  assertEquals((answer.mail as Comp).target, 'mailbox')
  assertEquals((answer.mail as Comp).reply_to, 'sent')
  let pendingIds = async (session: string) =>
    (await pending(g, session)).map(({ item }) => item.entity.eid).sort()
  assertEquals(await pendingIds('standing'), ['project-news'])
  assertEquals(await pendingIds('conversation'), ['answer', 'new'])
  let lines: string[] = []
  await hear(g, null, 'conversation', (line) => lines.push(line))
  await hear(g, null, 'conversation', (line) => lines.push(line))
  assertEquals(lines.length, 2)
  assertEquals(await pendingIds('conversation'), [])
  assertEquals(await feed(g), 1)
  assertEquals((await g.get(['unverified']))[0].routine, { project: 'mailbox' })

  await g.apply([
    {
      entity: { eid: 'chat-start' },
      entry: { session: 'conversation' },
      using: {},
      content: { body: 'Hello' },
    },
    {
      entity: { eid: 'chat-reply' },
      entry: { session: 'conversation' },
      output: { source: 'chat-start' },
      content: { body: 'Hi' },
    },
  ], { trusted: true })
  let pass = noted(scope(), await letter('another', from, true))
  assertEquals(
    (await due(g, pass)).map(({ session, item }) => [session, item.entity.eid]),
    [['conversation', 'another']],
  )
  assertEquals(await feed(g, pass), 1)
  assertEquals(await feed(g, pass), 0)
})

let operatorMail = async () => {
  let time = clock(Date.now())
  let fx = effects(vocab)
  let g = graph({
    vocab,
    storage: memory(),
    plugins: [sessions(), fx],
    clock: time,
  })
  let from = 'owner@example.com', to = 'project@example.com'
  await g.apply([
    {
      entity: { eid: 'mailbox' },
      project: {},
      email: { address: to },
      helper: { grade: 'small' },
      mail_route: { from: 'owner', session: 'old-conversation' },
    },
    { entity: { eid: 'owner' }, person: {}, email: { address: from } },
    { entity: { eid: 'persona' }, persona: { home: 'mailbox' } },
    {
      entity: { eid: 'old-conversation' },
      session: { persona: 'persona', operator: true, ended: true },
    },
    {
      entity: { eid: 'operator' },
      session: { persona: 'persona', operator: true },
    },
    { entity: { eid: 'duty' }, session: { ended: true } },
    { entity: { eid: 'previous-operator' }, session: { operator: true } },
    ...[
      ['standup', 'operator'],
      ['brief', 'duty'],
    ].map(([eid, via]) => ({
      entity: { eid },
      deliver: { to: 'owner' },
      mail: { from: to, message_id: `${eid}@example.com` },
      $actor: { via },
    })),
  ], { trusted: true })
  let receive = arrived({ graph: g, domain: 'example.com' })
  let answer = async (thread: string, text: string) => {
    let eid = `answer-${thread}`
    await g.apply(
      await receive({
        from,
        to,
        headers: new Headers({
          From: from,
          'Message-ID': `<${eid}@example.com>`,
          'In-Reply-To': `<${thread}@example.com>`,
        }),
      }, { eid, text, vouched: true }),
    )
    return eid
  }
  let readOnce = async () => {
    let lines: string[] = []
    await listen(g, { via: 'operator' }, 'operator', {
      out: (line) => lines.push(line),
      every: () =>
        Promise.reject(new Error('the reply did not reach the listener')),
      now: time.now,
      once: true,
      quiet: 0,
    })
    return lines.map((line) => line.split(': ').at(-1)).sort()
  }
  return { g, time, answer, readOnce }
}

let operatorReplies = await operatorMail()
await operate(
  operatorReplies.g,
  null,
  'operator',
  ['mailbox'],
  operatorReplies.time.now(),
)
let replies = [
  [await operatorReplies.answer('standup', 'The standup reply'), 'standup'],
  [await operatorReplies.answer('brief', 'The news brief reply'), 'brief'],
]

test('listen once prints replies to the current operator and the ended duty, and marks both', async () => {
  let { g, readOnce } = operatorReplies
  assertEquals(await readOnce(), ['The news brief reply', 'The standup reply'])
  for (let [eid, thread] of replies) {
    let [row] = await g.get([eid])
    assertEquals((row.notified as Comp).via, 'operator')
    assertEquals((row.mail as Comp).target, 'mailbox')
    assertEquals((row.mail as Comp).reply_to, thread)
    assertEquals(row.routine, undefined)
  }
  assertEquals(await hear(g, null, 'operator', () => {}), 0)
  assertEquals(await hear(g, null, 'old-conversation', () => {}), 0)
})

let writerMail = await operatorMail()
await operate(
  writerMail.g,
  null,
  'previous-operator',
  ['mailbox'],
  writerMail.time.now() - LEASE,
)
let writerReply = await writerMail.answer('standup', 'Reply to the writer')
let fallbackReply = await writerMail.answer(
  'brief',
  'Reply with no live destination',
)

test('the operator who wrote the letter hears its reply without a fresh operator lock', async () => {
  assertEquals(await writerMail.readOnce(), ['Reply to the writer'])
  let [row] = await writerMail.g.get([writerReply])
  assertEquals((row.notified as Comp).via, 'operator')
  assertEquals(
    (await pending(writerMail.g, 'old-conversation')).map(({ item }) =>
      item.entity.eid
    ),
    [fallbackReply],
  )
})

// A decision and an assigned record are correspondence even without a claim.
// Neither is a task: a person's comment on an open task is the task's to take
// up (`taken`), not its creator's.
// Seed each private graph before timing the delivery, through real provenance.
let question = {
  question: 'May the probe proceed?',
  choices: [
    { label: 'yes', description: 'Proceed' },
    { label: 'no', description: 'Stop' },
  ],
  recommended: 'yes',
}
let createdThread = async (
  store: Storage,
  mode: 'outside' | 'native' | 'ended' | 'stopped' | 'own' | 'claimed',
  agent = false,
) => {
  let g = bare(store)
  await g.apply([
    { entity: { eid: 'p' }, project: {} },
    { entity: { eid: 'elsewhere' }, project: {} },
    { entity: { eid: 'operator' }, persona: { home: 'p' } },
    { entity: { eid: 'stranger' }, persona: { home: 'elsewhere' } },
    { entity: { eid: 'owner' }, person: {}, doc: { title: 'Owner' } },
    { entity: { eid: 'agent' }, session: { id: 'agent' } },
    {
      entity: { eid: 'creator' },
      session: { id: 'creator', ...mode == 'ended' ? { ended: true } : {} },
    },
    { entity: { eid: 'next' }, session: { persona: 'operator' } },
    { entity: { eid: 'other' }, session: { persona: 'stranger' } },
    {
      entity: { eid: 'next-start' },
      entry: { session: 'next' },
      using: {},
      content: { body: 'at work' },
    },
    ...mode == 'native'
      ? [{
        entity: { eid: 'creator-start' },
        entry: { session: 'creator' },
        using: {},
        content: { body: 'at work' },
      }]
      : [],
    ...mode == 'stopped'
      ? [{
        entity: { eid: 'creator-stop' },
        entry: { session: 'creator' },
        stop: {},
      }]
      : [],
  ], { trusted: true })
  await g.apply([
    {
      entity: { eid: 'decision' },
      decision: question,
      filed: { project: 'p', assignee: 'owner' },
      ...mode == 'claimed' ? { claim: { session: 'creator' } } : {},
      $actor: { by: 'creator', via: 'creator' },
    },
    {
      entity: { eid: 'assigned' },
      doc: { title: 'Assigned' },
      filed: { project: 'p', assignee: 'owner' },
      $actor: { by: 'creator', via: 'creator' },
    },
  ])
  await g.apply(['decision', 'assigned'].map((target) => ({
    entity: { eid: `comment-${target}` },
    comment: { target },
    doc: { body: `another actor answered ${target}` },
    $actor: mode == 'own'
      ? { by: 'creator', via: 'creator' }
      : agent
      ? { by: 'agent', via: 'agent' }
      : { by: 'owner', via: 'owner' },
  })))
  return g
}
// Freeze the history's computed status and use storage's read interface, as
// the held-news fixture above does: delivery, not graph hooks, is under test.
// Each pass of the bus over it is a scene.
for (let agent of [false, true]) {
  for (
    let mode of [
      'outside',
      'native',
      'ended',
      'stopped',
      'own',
      'claimed',
    ] as const
  ) {
    let seeded = await createdThread(memory(), mode, agent)
    let rows = await seeded.read('*')
    let statuses = new Map(
      rows.filter((b) => b.session).map((b) => [
        b.entity.eid,
        statusOf(
          rows.filter((e) =>
            (e.entry as { session?: string })?.session == b.entity.eid
          ),
        ),
      ]),
    )
    let store = laid(
      rows,
      ram(vocab, {
        computed: { 'session.status': (b) => statuses.get(b.entity.eid) },
      }),
    )
    let g = bare(store)
    g.get = store.get
    g.read = (q, opts) => store.read(typeof q == 'string' ? parse(q) : q, opts)
    let inherited = mode == 'ended' || mode == 'stopped'
    let recipient = inherited ? 'next' : 'creator'
    let lines = await scene(async () =>
      mode == 'native' || inherited
        ? (await due(g)).map((b) => [b.session, b.item.entity.eid])
        : (await pending(g, recipient)).map((
          b,
        ) => [recipient, b.item.entity.eid])
    )
    test(`${agent ? 'agent' : 'person'} comments on created records for ${mode} sessions`, () => {
      assertEquals(
        lines(),
        mode == 'own' || (agent && mode != 'claimed') ? [] : [
          [recipient, 'comment-decision'],
          ...agent ? [] : [[recipient, 'comment-assigned']],
        ],
      )
    })
    if (!agent && mode == 'outside') {
      let taken = await scene(() => pending(g, 'next'))
      test('a project operator cannot take a live creator’s comments', () => {
        assertEquals(taken(), [])
      })
    }
    if (!agent && inherited) {
      let taken = await scene(() => pending(g, 'other'))
      test(`another project cannot take the ${mode} creator’s comments`, () => {
        assertEquals(taken(), [])
      })
    }
  }
}

let routedVocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  processDoc,
  docDoc,
  mailDoc,
  notifyDoc,
  personaDoc,
  projectDoc,
  taskDoc,
  sessionDoc,
  toolsDoc,
  {
    $defs: {
      costly: {
        component: true,
        type: 'object',
        properties: {
          value: { type: 'string' },
        },
      },
    },
  },
])
let routedStorage = ram(routedVocab, {
  computed: {
    'costly.value': () => {
      throw Error('candidate projected unrelated comment data')
    },
  },
})
routedStorage.tx((tx) =>
  tx.patch([
    { entity: { eid: 'creator' }, session: { id: 'creator' } },
    { entity: { eid: 'target' }, created: { via: 'creator' } },
    { entity: { eid: 'unsaid' }, comment: { target: 'target' }, costly: {} },
  ])
)
let routed = graph({ storage: routedStorage, vocab: routedVocab })
test('bus routing reads candidate destinations without projecting unrelated data', async () => {
  assertEquals(await due(routed), [])
})
