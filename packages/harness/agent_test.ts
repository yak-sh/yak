// The runner lent a graph and nothing else: no shell, no checkout, no lock, no
// instruction files, no file of its own. What a Worker lends the agent is this
// much (D1 is the same SQL), and a transcript still runs to the end.
import { census } from '@yaks/fp/census'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { type Comp, identityEid } from '@yaks/graph'
import { type Model, ModelError } from '@yaks/model'
import { listing, OPENAI } from '@yaks/openai'
import { statusOf } from '@yaks/session'
import { agent, lend } from './agent.ts'
import { memory } from './memory.ts'

let echo: Model = (req) =>
  Promise.resolve({
    id: 'r1',
    model: req.model,
    items: [{ kind: 'assistant', text: 'heard' }],
  })

let host = () => {
  let { g, fx, vocab, me, close } = memory()
  return { h: { g, fx, vocab, me }, release: close }
}

test('a request reuses context during refresh and calls only its current binding', async () => {
  let { h, release } = host()
  let persona = identityEid('persona', ['test context'])
  let session = identityEid('session', ['test context'])
  let first = Promise.withResolvers<void>()
  let change = Promise.withResolvers<void>()
  first.resolve()
  let pending = first.promise
  let value = 'first', scope = 'owner'
  let retained: Promise<void>[] = []
  let runner = lend({
    h,
    model: echo,
    name: 'echo',
    resultText: () => Promise.resolve(''),
    cachePrefix: { persona, key: 'context', retention: 300 },
    reuseContext: {
      scope: () => scope,
      retain: (work) => void retained.push(work),
    },
    instructions: async () => (await pending, value),
    remote: async () => {
      let binding = value
      await pending
      return [{
        name: 'lookup',
        binding,
        description: 'Look up the current value.',
        parameters: { type: 'object', properties: {} },
        run: () => binding,
      }]
    },
  })
  let asked = (boundary = session) =>
    runner.toolSnapshot!('ask', session, boundary, [])
  let said = () => runner.requestInstructions!(session)
  try {
    await runner.warmContext(session)
    pending = change.promise
    value = 'second'
    let boundary = identityEid('entry', ['warm context'])
    let [tools, words] = await Promise.all([asked(boundary), said()])
    assertEquals(tools[0].binding, 'first')
    assertEquals(words.instructions, 'first')
    let called = runner.toolSnapshot!('call', session, boundary, [])
      .then(([tool]) => tool.run({}))
    called.catch(() => {})
    change.resolve()
    await assertRejects(() => called, Error, 'changed since it was offered')
    await Promise.all(retained)
    assertEquals((await asked())[0].binding, 'second')
    assertEquals((await said()).instructions, 'second')
    let older = Promise.withResolvers<void>()
    let newer = Promise.withResolvers<void>()
    try {
      pending = older.promise
      value = 'older refresh'
      assertEquals((await asked())[0].binding, 'second')
      let olderSaved = retained.at(-1)!
      pending = newer.promise
      value = 'newer refresh'
      assertEquals((await asked())[0].binding, 'second')
      older.resolve()
      await olderSaved
      assertEquals((await asked())[0].binding, 'older refresh')
    } finally {
      older.resolve()
      newer.resolve()
      await Promise.all(retained)
    }
    scope = 'reader'
    value = 'reader'
    assertEquals((await asked())[0].binding, 'reader')
    assertEquals((await said()).instructions, 'reader')
  } finally {
    change.resolve()
    release()
  }
})

test('a cold runner offers the tools and instructions its host kept, and calls only the current binding', async () => {
  let { h, release } = host()
  let persona = identityEid('persona', ['kept context'])
  let session = identityEid('session', ['kept context'])
  let kept = new Map<string, string>(), writes = 0
  let value = 'first', scope = 'owner'
  let pending = Promise.resolve()
  let retained: Promise<void>[] = []
  let runner = () =>
    lend({
      h,
      model: echo,
      name: 'echo',
      resultText: () => Promise.resolve(''),
      cachePrefix: { persona, key: 'context', retention: 300 },
      reuseContext: {
        scope: () => scope,
        retain: (work) => void retained.push(work),
        kept: {
          get: (s, part) => kept.get(`${part} ${s}`),
          set: (s, part, v) => void (writes++, kept.set(`${part} ${s}`, v)),
        },
      },
      instructions: async () => (await pending, value),
      remote: async () => {
        let binding = value
        await pending
        return [{
          name: 'lookup',
          binding,
          description: 'Look up the current value.',
          parameters: { type: 'object', properties: {} },
          run: () => binding,
        }]
      },
    })
  try {
    await runner().warmContext(session)
    await Promise.all(retained)
    // Another isolate reading the same again writes nothing.
    assertEquals(writes, 2)
    await runner().warmContext(session)
    await Promise.all(retained)
    assertEquals(writes, 2)
    // A new isolate, its servers slow and changed: it offers what was kept.
    let change = Promise.withResolvers<void>()
    pending = change.promise
    value = 'second'
    let cold = runner()
    let [tools, words] = await Promise.all([
      cold.toolSnapshot!('ask', session, session, []),
      cold.requestInstructions!(session),
    ])
    assertEquals(tools[0].binding, 'first')
    assertEquals(words.instructions, 'first')
    let called = cold.toolSnapshot!('call', session, session, [])
      .then(([tool]) => tool.run({}))
    called.catch(() => {})
    change.resolve()
    await assertRejects(() => called, Error, 'changed since it was offered')
    await Promise.all(retained)
    // Another scope never stands on what was kept for this one.
    scope = 'reader'
    value = 'reader'
    pending = Promise.resolve()
    let other = runner()
    assertEquals(
      (await other.toolSnapshot!('ask', session, session, []))[0].binding,
      'reader',
    )
  } finally {
    release()
  }
})

// A runner whose remote server offers one tool, bound to what `at` says now.
let serving = (
  h: Parameters<typeof lend>[0]['h'],
  at: { value: string },
  reuse = false,
) =>
  lend({
    h,
    model: echo,
    name: 'echo',
    resultText: () => Promise.resolve(''),
    ...reuse
      ? { reuseContext: { scope: () => 'owner', retain: () => {} } }
      : {},
    remote: () => {
      let binding = at.value
      return Promise.resolve([{
        name: 'lookup',
        binding,
        description: 'Look up the current value.',
        parameters: { type: 'object', properties: {} },
        run: () => binding,
      }])
    },
  })

test('sessions offered the same tool hold one declaration of it', async () => {
  let { h, release } = host()
  let sessions = ['one', 'two'].map((n) => identityEid('session', [n]))
  let runner = serving(h, { value: 'first' }, true)
  try {
    for (let s of sessions) await runner.warmContext(s)
    let [[one], [two]] = await Promise.all(
      sessions.map((s) => runner.toolSnapshot!('ask', s, s, [])),
    )
    assertEquals(one.binding, 'first')
    assertEquals(one.parameters === two.parameters, true)
  } finally {
    release()
  }
})

test('a session keeps what it was offered until a model step settles it', async () => {
  let { h, release } = host()
  let session = identityEid('session', ['settling'])
  let at = { value: 'first' }
  let runner = serving(h, at)
  let called = async () =>
    (await runner.toolSnapshot!('call', session, session, []))[0].binding
  try {
    let was = census()['tool offers'].offers
    await runner.toolSnapshot!('ask', session, session, [])
    assertEquals(census()['tool offers'].offers, was + 1)
    at.value = 'second'
    await runner.each!({ did: 'asked', status: 'running', added: [] }, session)
    assertEquals(await called(), 'first')
    await runner.each!({ did: 'asked', status: 'settled', added: [] }, session)
    assertEquals(await called(), 'second')
  } finally {
    release()
  }
})

test('sessions on different providers are each summarized by their own', async () => {
  let { h, release } = host()
  let names = ['one', 'two']
  let answers = (name: string): Model => (req) =>
    Promise.resolve({
      id: name,
      model: req.model,
      items: [{ kind: 'assistant', text: `${name} read ${req.model}` }],
    })
  let runner = lend({
    h,
    providers: Object.fromEntries(names.map((n) => [n, answers(n)])),
    defaultUsing: () => Promise.resolve({ grade: 'strong', work: 'code' }),
  })
  let compactModel = runner.compactModel
  try {
    await h.g.apply(
      names.flatMap((n) => {
        let provider = identityEid('provider', [n])
        let model = identityEid('model', [`${n}-model`])
        let session = identityEid('session', [n])
        return [
          { entity: { eid: provider }, provider: { name: n } },
          { entity: { eid: model }, model: { name: `${n}-model` } },
          {
            entity: { eid: identityEid('serves', [n]) },
            edge: { from: provider, to: model },
            serves: { name: `${n}-model` },
          },
          { entity: { eid: session }, session: {} },
          {
            entity: { eid: identityEid('entry', [n]) },
            entry: { session },
            using: { provider, model },
            content: { body: 'ping' },
          },
        ]
      }),
      { trusted: true },
    )
    if (typeof compactModel != 'function') throw new Error('one for all')
    // Both are chosen before either is asked, as overlapping steps choose.
    let chosen = []
    for (let n of names) {
      chosen.push(await compactModel(identityEid('session', [n])))
    }
    let said = await Promise.all(
      chosen.map(async ({ model, name }) =>
        (await model({ model: name, items: [], tools: [] })).items
      ),
    )
    assertEquals(
      said,
      names.map((n) => [{ kind: 'assistant', text: `${n} read ${n}-model` }]),
    )
    assertEquals(
      chosen.map((c) => c.provider),
      names.map((n) => identityEid('provider', [n])),
    )
  } finally {
    release()
  }
})

test('the runner needs a graph and a model, nothing of a machine', async () => {
  let { h, release } = host()
  let released = false
  let a = agent({
    h,
    model: echo,
    release: () => {
      released = true
      release()
    },
  })
  let s = await a.start('ping')
  await a.idle(s)
  let entries = await a.transcript(s)
  assertEquals(statusOf(entries), 'settled')
  assertEquals(a.line(entries[0]).includes('ping'), true)
  await a.close()
  assertEquals(released, true)
  await assertRejects(() => a.send(s, 'again'), Error, 'Agent is closing')
})

test('what a caller says is signed with them, through the transcript', async () => {
  let { h, release } = host()
  let a = agent({ h, model: echo, release })
  try {
    let [caller] = await h.g.apply([
      { entity: { eid: '$c' }, session: { id: 'caller' } },
    ])
    let by = caller.entity.eid
    let s = await a.start('ping', { by })
    await a.idle(s)
    await a.send(s, 'again', by)
    await a.idle(s)
    let said = (await a.transcript(s)).filter((b) => b.content && !b.output)
    assertEquals(
      said.map((b) => [(b.created as Comp).by, (b.created as Comp).via]),
      [[by, s], [by, s]],
    )
  } finally {
    await a.close()
  }
})

test('a new session opens with what its host found for it', async () => {
  let a = agent({
    ...host(),
    model: echo,
    opening: () =>
      Promise.resolve({
        home: { cwd: '/work' },
        files: [{ body: 'be brief', source: '/work/AGENTS.md', revision: 'r' }],
      }),
  })
  let s = await a.start('ping')
  await a.idle(s)
  let [prompt, first] = await a.transcript(s)
  assertEquals(prompt.prompt, {
    scope: 'shared',
    source: '/work/AGENTS.md',
    revision: 'r',
  })
  assertEquals(first.content, { body: 'ping' })
  assertEquals(((await a.h.g.read('.session&*'))[0].home as Comp).cwd, '/work')
  await a.close(new Error('gone'))
  await assertRejects(() => a.start('pong'), Error, 'gone')
})

// Run independent real native sessions before registering outcome assertions.
// Each scenario owns and closes its host; tests only read immutable snapshots.
let nativeDiscovery = await (async () => {
  let outcomes = []
  for (let outage of [1, Infinity]) {
    let { h, release } = host()
    let calls = 0
    let pauses: number[] = []
    let reports: { error: unknown; phase: string }[] = []
    let fake: Model = (req) => echo(req)
    fake.list = () =>
      listing(
        { token: 'secret', base: OPENAI },
        () => {
          calls++
          return Promise.resolve(
            calls <= outage
              ? new Response('', {
                status: 429,
                headers: { 'Retry-After': '2' },
              })
              : Response.json({ data: [{ id: 'metadata-model' }] }),
          )
        },
        undefined,
        {},
        {
          pause: (ms) => {
            pauses.push(ms)
            return Promise.resolve()
          },
        },
      )
    let a = agent({
      h,
      model: fake,
      name: 'metadata-model',
      report: (error, where) => reports.push({ error, phase: where.phase }),
    })
    try {
      // Only an unconfirmed model needs discovery. Confirmed models lacking
      // prices used to list on every turn, including all resumed sessions.
      await h.g.apply([{
        entity: { eid: identityEid('model', ['metadata-model']) },
        pending: {},
      }])
      let sessions = await Promise.all(
        Array.from({ length: 5 }, () => a.start('ping')),
      )
      await Promise.all(sessions.map((s) => a.idle(s)))
      let statuses = await Promise.all(
        sessions.map(async (s) => statusOf(await a.transcript(s))),
      )
      let firstCalls = calls
      let firstPauses = Object.freeze([...pauses])
      let phases = Object.freeze(reports.map((r) => r.phase))
      let retryable = reports.length
        ? reports[0].error instanceof ModelError
        : undefined
      await Promise.all(sessions.map((s) => a.send(s, 'again')))
      await Promise.all(sessions.map((s) => a.idle(s)))
      outcomes.push(Object.freeze({
        statuses: Object.freeze(statuses),
        firstCalls,
        pauses: firstPauses,
        phases,
        retryable,
        followupCalls: calls,
        followupStatuses: Object.freeze(
          await Promise.all(
            sessions.map(async (s) => statusOf(await a.transcript(s))),
          ),
        ),
      }))
    } finally {
      await a.close()
      release()
    }
  }
  return Object.freeze(outcomes)
})()

test('native metadata listing retries 429 then 200 before concurrent turns settle', () => {
  assertEquals(nativeDiscovery[0].statuses, Array(5).fill('settled'))
  assertEquals(nativeDiscovery[0].firstCalls, 2)
  assertEquals(nativeDiscovery[0].pauses, [2000])
  assertEquals(nativeDiscovery[0].phases, [])
})

test('native metadata exhaustion reaches its reporter without failing concurrent turns', () => {
  assertEquals(nativeDiscovery[1].statuses, Array(5).fill('settled'))
  assertEquals(nativeDiscovery[1].firstCalls, 3)
  assertEquals(nativeDiscovery[1].pauses, [2000, 4000])
  assertEquals(nativeDiscovery[1].phases, ['model-metadata'])
  assertEquals(nativeDiscovery[1].retryable, true)
})

test('native followup turns do not rediscover successful or exhausted metadata', () => {
  for (let outcome of nativeDiscovery) {
    assertEquals(outcome.followupCalls, outcome.firstCalls)
    assertEquals(outcome.followupStatuses, Array(5).fill('settled'))
  }
})
