// The provider still receives exact history; status after it returns needs no old prose.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Bundle, graph, identityEid } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { mem } from '../sqlite/testing.ts'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { type Model, modelDoc, type Request } from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { contextDoc } from '@yaks/context'
import { taskDoc } from '@yaks/task/vocab'
import { effectDoc } from '@yaks/effects'
import { sessionDoc } from './comp.ts'
import { sessionDerived } from './status.ts'
import { currentStatus, react, reading, transcript } from './react.ts'
import { sessions } from './plugin.ts'
import { toolEid } from '@yaks/tools'
import { running, settle } from './run.ts'
import type { Event } from '@yaks/effects'

let vocab = loadVocab([
  sessionDoc,
  modelDoc,
  toolsDoc,
  contextDoc,
  effectDoc,
  kernelDoc,
  provenanceDoc,
  archetypeDoc,
  taskDoc,
  // What a fake provider keeps about an ask, as @yaks/openai keeps
  // `openai{response_id}`.
  {
    $defs: {
      fake: {
        component: true,
        type: 'object',
        properties: { reply: { type: 'string' } },
      },
    },
  },
], [kernelKeywords])

for (let fork of [false, true]) {
  test(`completion status sees old concurrent edits without rereading prose (fork: ${fork})`, async () => {
    let d = mem(), s = storage(d, vocab, { derived: sessionDerived(vocab) })
    let g = graph({ vocab, storage: s, plugins: [sessions()] })
    let m = identityEid('model', ['fake'])
    let old: Bundle[] = [
      { entity: { eid: m }, model: { name: 'fake' } },
      { entity: { eid: 'parent' }, session: {} },
      {
        entity: { eid: 'old' },
        entry: { session: 'parent', seq: 1 },
        content: { body: 'old exact text' },
      },
      {
        entity: { eid: 'anchor' },
        entry: { session: 'parent', seq: 2 },
        content: { body: 'anchor exact text' },
      },
      ...fork
        ? [{ entity: { eid: 'child' }, session: {}, fork: { from: 'anchor' } }]
        : [],
      {
        entity: { eid: 'input' },
        entry: { session: fork ? 'child' : 'parent', seq: 3 },
        using: { model: m },
        sending: { window: 16 },
        content: { body: 'now' },
      },
    ]
    await g.apply(old)
    let after = false, bodyReads = 0, read = g.read.bind(g)
    g.read = (q, opts) => {
      if (
        after && typeof q == 'string' && q.includes('.entry.session=') &&
        q.includes('&*')
      ) bodyReads++
      return read(q, opts)
    }
    let asked: Request[] = []
    try {
      let step = await react(g, fork ? 'child' : 'parent', {
        tools: [],
        model: async (request) => {
          asked.push(request)
          // A different writer changes even a fork ancestor during the await.
          await s.tx((tx) =>
            tx.patch([{ entity: { eid: 'old' }, content: null, stop: {} }])
          )
          after = true
          return {
            id: 'r',
            model: 'fake',
            items: [{ kind: 'assistant', text: 'done' }],
          }
        },
      })
      after = false
      assertEquals(step.status, 'settled')
      assertEquals(asked[0].items, [
        { kind: 'user', text: 'From an unknown sender:\nold exact text' },
        { kind: 'user', text: 'From an unknown sender:\nanchor exact text' },
        { kind: 'user', text: 'From an unknown sender:\nnow' },
      ])
      assertEquals((await transcript(g, fork ? 'child' : 'parent'))[0].stop, {})
      assert(
        bodyReads == 0,
        `completion reread ${bodyReads} whole transcript reads`,
      )
    } finally {
      g.read = read
    }
  })
}

for (let fork of [false, true]) {
  test(`finite model window reads selected prose, retaining exact inherited lines (fork: ${fork})`, async () => {
    let d = mem(), s = storage(d, vocab, { derived: sessionDerived(vocab) })
    let g = graph({ vocab, storage: s, plugins: [sessions()] })
    let m = identityEid('model', ['fake'])
    await g.apply([
      { entity: { eid: m }, model: { name: 'fake' } },
      { entity: { eid: 'parent' }, session: {} },
      ...Array.from({ length: 40 }, (_, i): Bundle => ({
        entity: { eid: 'e' + i },
        entry: { session: 'parent', seq: i + 1 },
        content: { body: 'exact line ' + i },
      })),
      ...fork
        ? [{ entity: { eid: 'child' }, session: {}, fork: { from: 'e39' } }]
        : [],
      {
        entity: { eid: 'input' },
        entry: { session: fork ? 'child' : 'parent', seq: 41 },
        using: { model: m },
        sending: { window: 16 },
        content: { body: 'now' },
      },
    ])
    let bodyRows = 0, read = g.read.bind(g), get = g.get.bind(g)
    g.read = async (q, opts) => {
      let rows = await read(q, opts)
      bodyRows += rows.filter((b) =>
        b.content && typeof b.content == 'object' &&
        Object.hasOwn(b.content, 'body')
      ).length
      return rows
    }
    g.get = async (ids, comps, opts) => {
      let rows = await get(ids, comps, opts)
      bodyRows += rows.filter((b) =>
        b.content && typeof b.content == 'object' &&
        Object.hasOwn(b.content, 'body')
      ).length
      return rows
    }
    let asked: Request[] = []
    let step = await react(g, fork ? 'child' : 'parent', {
      tools: [],
      model: (request) => {
        asked.push(request)
        return Promise.resolve({
          id: 'reply',
          model: 'fake',
          items: [{ kind: 'assistant', text: 'done' }],
        })
      },
    })
    assertEquals(step.status, 'settled')
    assertEquals(asked[0].items, [
      ...Array.from(
        { length: 15 },
        (_, i) => ({
          kind: 'user' as const,
          text: 'From an unknown sender:\nexact line ' + (25 + i),
        }),
      ),
      { kind: 'user', text: 'From an unknown sender:\nnow' },
    ])
    assert(bodyRows <= 16, `finite window loaded ${bodyRows} content rows`)
  })
}

test('the runner inspects finite-window status without loading old transcript prose', async () => {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] }),
    m = identityEid('model', ['fake'])
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake' } },
    { entity: { eid: 'runner' }, session: {} },
    { entity: { eid: 'worker' } },
    ...Array.from(
      { length: 40 },
      (_, i): Bundle => ({
        entity: { eid: 'r' + i },
        entry: { session: 'runner', seq: i + 1 },
        content: { body: 'old line ' + i },
      }),
    ),
    {
      entity: { eid: 'input' },
      entry: { session: 'runner', seq: 41 },
      content: { body: 'now' },
      using: { model: m },
      sending: { window: 16 },
    },
  ])
  let bodies = 0, read = g.read.bind(g)
  g.read = async (q, opts) => {
    let rows = await read(q, opts)
    if (
      typeof q == 'string' && q.includes('.entry.session=runner') &&
      q.includes('&*')
    ) bodies += rows.filter((b) => b.content).length
    return rows
  }
  await settle(g, 'runner', {
    holder: 'worker',
    tools: [],
    model: () =>
      Promise.resolve({
        id: 'reply',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'done' }],
      }),
  })
  assertEquals(bodies, 0)
})

for (let legacy of [false, true]) {
  test(`bounded body selection matches full model history for crossing calls and typed questions (legacy: ${legacy})`, async () => {
    let m = identityEid('model', ['fake'])
    let tool = toolEid('echo')
    let initial: Bundle[] = [
      { entity: { eid: m }, model: { name: 'fake' } },
      { entity: { eid: tool }, tool: { name: 'echo', description: 'echo' } },
      { entity: { eid: 'parent' }, session: {} },
      ...Array.from(
        { length: 20 },
        (_, i): Bundle => ({
          entity: { eid: 'older' + i },
          entry: { session: 'parent', ...legacy ? {} : { seq: i + 1 } },
          content: { body: 'old ' + i },
        }),
      ),
      {
        entity: { eid: 'begin' },
        entry: { session: 'parent', seq: 21 },
        content: { body: 'begin turn' },
      },
      {
        entity: { eid: 'call' },
        entry: { session: 'parent', seq: 22 },
        call: { to: tool, id: 'c', ...legacy ? {} : { source: 'begin' } },
        content: { body: '{"text":"exact arguments"}' },
      },
      {
        entity: { eid: 'during' },
        entry: { session: 'parent', seq: 23 },
        content: { body: 'input during tool' },
      },
      {
        entity: { eid: 'result' },
        entry: { session: 'parent', seq: 24 },
        result: { call: 'call' },
        content: { body: 'exact result' },
      },
      {
        entity: { eid: 'anchor' },
        entry: { session: 'parent', seq: 25 },
        content: { body: 'reply' },
        output: {},
      },
      { entity: { eid: 'child' }, session: {}, fork: { from: 'anchor' } },
      {
        entity: { eid: 'input' },
        entry: { session: 'child', seq: 26 },
        content: { body: 'typed current request' },
        using: { model: m },
        sending: { window: 5 },
        questions: {
          asked: {
            where: {
              type: 'choice',
              instructions: 'where?',
              criteria: { home: 'home', inn: 'inn' },
            },
          },
        },
      },
    ]
    let requests: Request[] = []
    for (let full of [true, false]) {
      let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
      await s.tx((tx) => tx.patch(initial))
      let g = graph({ vocab, storage: s, plugins: [sessions()] })
      await react(g, 'child', {
        tools: [{
          name: 'echo',
          description: 'echo',
          parameters: {},
          run: () => 'done',
        }],
        ...full ? { contextItems: () => Promise.resolve(new Map()) } : {},
        model: (req) => {
          requests.push(req)
          return Promise.resolve({
            id: 'reply',
            model: 'fake',
            items: [{ kind: 'assistant', text: 'done' }],
          })
        },
      })
    }
    assertEquals(requests[1].items, requests[0].items)
    assertEquals(requests[1].questions, requests[0].questions)
    assertEquals(requests[1].tools, requests[0].tools)
    assertEquals(requests[1].items, [
      { kind: 'user', text: 'From an unknown sender:\nbegin turn' },
      {
        kind: 'call',
        id: 'c',
        name: 'echo',
        args: '{"text":"exact arguments"}',
      },
      {
        kind: 'result',
        id: 'c',
        output: 'From the echo tool (call c):\nexact result',
      },
      { kind: 'user', text: 'From an unknown sender:\ninput during tool' },
      { kind: 'assistant', text: 'reply' },
      { kind: 'user', text: 'From an unknown sender:\ntyped current request' },
    ])
  })
}

// The runner that hands a step its reading holds it until the step ends, so a
// step that kept its lines there held them beside the ones it read again.
let handed = await (async () => {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] })
  let m = identityEid('model', ['fake'])
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake' } },
    { entity: { eid: 'long' }, session: {} },
    {
      entity: { eid: 'words' },
      entry: { session: 'long', seq: 1 },
      content: { body: 'first' },
      using: { model: m },
    },
  ])
  let late = false, held = -1
  let sent: unknown[] = []
  let deps: Parameters<typeof reading>[2] = {
    tools: [],
    requestItems: async () => {
      if (!late) {
        late = true
        await g.apply([{
          entity: { eid: 'late' },
          entry: { session: 'long' },
          content: { body: 'second' },
        }])
      }
      return []
    },
    model: (request) => {
      held = read.entries.length
      sent = request.items
      return Promise.resolve({
        id: 'r',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'done' }],
      })
    },
  }
  let read = await reading(g, 'long', deps)
  let before = read.entries.length
  await react(g, 'long', deps, read)
  return { before, held, sent: JSON.stringify(sent) }
})()
test('a step taken again for newer words lets go of the reading it was handed', () => {
  assertEquals([handed.before, handed.held], [1, 0])
  assert(handed.sent.includes('first') && handed.sent.includes('second'))
})

// A call run by a host that observes its steps and summarizes, as the Operator
// does: the prose it read of its transcript, and the inputs it reported.
let watched = await (async () => {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] })
  let m = identityEid('model', ['fake'])
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake' } },
    { entity: { eid: 'watched' }, session: {} },
    {
      entity: { eid: 'older' },
      entry: { session: 'watched', seq: 1 },
      content: { body: 'old words' },
      using: { model: m },
    },
    {
      entity: { eid: 'older-ask' },
      entry: { session: 'watched', seq: 2 },
      ask: { to: m, through: 'older' },
      attempt: {},
    },
    {
      entity: { eid: 'older-reply' },
      entry: { session: 'watched', seq: 3 },
      content: { body: 'old reply' },
      output: { source: 'older-ask' },
    },
    {
      entity: { eid: 'asked' },
      entry: { session: 'watched', seq: 4 },
      content: { body: 'look' },
    },
    {
      entity: { eid: 'looking' },
      entry: { session: 'watched', seq: 5 },
      ask: { to: m, through: 'asked' },
      using: { model: m },
      sending: {},
      attempt: {},
    },
    {
      entity: { eid: 'look' },
      entry: { session: 'watched', seq: 6 },
      call: { to: toolEid('look'), id: 'look', args: {}, source: 'looking' },
      tool_async: {},
    },
  ])
  let prose = 0, ran = false, inputs: string[] = []
  for (let door of ['read', 'get'] as const) {
    let through = g[door].bind(g) as (...a: unknown[]) => Promise<Bundle[]>
    ;(g as unknown as Record<string, unknown>)[door] = async (
      ...a: unknown[]
    ) => {
      let rows = await through(...a)
      if (!ran) {
        prose += rows.filter((b) =>
          b.content && Object.hasOwn(b.content as object, 'body')
        ).length
      }
      return rows
    }
  }
  let model: Model = () => Promise.reject(new Error('a call asks no model'))
  await running(g, {
    holder: 'watched',
    model,
    compactModel: { model, name: 'fake' },
    observe: (work) => {
      inputs = work.inputs.map((b) => b.entity.eid)
    },
    tools: [{
      name: 'look',
      description: 'look',
      parameters: { type: 'object', properties: {} },
      run: async () => {
        await new Promise((go) => setTimeout(go))
        ran = true
        return 'seen'
      },
    }],
  }).session_tool(
    { entity: { eid: 'look' } } as Event,
    undefined as never,
    undefined as never,
  )
  return { prose, ran, inputs }
})()
test('an observed call names the words it answers without reading prose', () => {
  assertEquals(watched, { prose: 0, ran: true, inputs: ['asked'] })
})

// `n` finished turns of `session`: an input, the ask it opened, its output.
let oldTurns = (m: string, session: string, n: number) =>
  Array.from({ length: n }, (_, i): Bundle[] => {
    let n = 1 + i * 3
    return [{
      entity: { eid: `in${n}` },
      entry: { session, seq: n },
      content: { body: 'go' },
      using: { model: m },
    }, {
      entity: { eid: `ask${n}` },
      entry: { session, seq: n + 1 },
      ask: { to: m, through: `in${n}` },
      attempt: {},
    }, {
      entity: { eid: `out${n}` },
      entry: { session, seq: n + 2 },
      content: { body: 'ok' },
      output: { source: `ask${n}` },
    }]
  }).flat()

{
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] })
  let m = identityEid('model', ['fake'])
  await g.apply([{ entity: { eid: 'holder' } }])
  await g.apply([
    { entity: { eid: 'terminal' }, session: {} },
    { entity: { eid: m }, model: { name: 'fake' } },
    ...oldTurns(m, 'terminal', 45),
    {
      entity: { eid: 'end' },
      entry: { session: 'terminal', seq: 500 },
      content: { body: 'done' },
      stop: {},
    },
  ])
  let reads = 0, read = g.read.bind(g)
  g.read = async (q, o) => {
    let found = await read(q, o)
    reads += found.length
    return found
  }
  await settle(g, 'terminal', {
    holder: 'holder',
    model: () => {
      throw new Error('terminal model asked')
    },
    tools: [],
  })
  test('a terminal runner reads a bounded part of the entry history', () => {
    assert(reads < 100, `read ${reads} rows`)
  })
}

for (let fork of [false, true]) {
  let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] })
  let m = identityEid('model', ['fake'])
  let turns = oldTurns(m, 'parent', 45)
  let owner = fork ? 'child' : 'parent'
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake' } },
    { entity: { eid: 'parent' }, session: {} },
    ...turns,
    fork
      ? {
        entity: { eid: 'child' },
        session: {},
        fork: { from: 'out130' },
      }
      : { entity: { eid: 'parent' }, dispatch: { state: 'queued' } },
    {
      entity: { eid: 'now' },
      entry: { session: owner, seq: 500 },
      content: { body: 'now' },
      using: { model: m },
    },
  ])
  let rows = 0, read = g.read.bind(g)
  g.read = async (q, o) => {
    let got = await read(q, o)
    rows += got.length
    return got
  }
  let status = await currentStatus(g, owner)
  test(
    `the status of a ${
      fork ? 'forked' : 'queued'
    } transcript reads a bounded part of it`,
    () => {
      assertEquals(status, 'pending')
      assert(rows < 100, `read ${rows} rows of a 135 line transcript`)
    },
  )
}

// A turn after an ask its model continues from is sent only what followed
// it, and reads no prose before it, whether or not the host reads prose of
// its own (`contextItems`), and though a summary came before that ask.
for (let [bodies, summary] of [[false, false], [true, false], [true, true]]) {
  test(`an anchored turn reads from its anchor on (bodies: ${bodies}, summary: ${summary})`, async () => {
    let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
    let g = graph({ vocab, storage: s, plugins: [sessions()] })
    let m = identityEid('model', ['fake'])
    await g.apply([
      { entity: { eid: m }, model: { name: 'fake' } },
      { entity: { eid: 'parent' }, session: {} },
      ...oldTurns(m, 'parent', 45),
      ...summary
        ? [
          {
            entity: { eid: 'summary' },
            entry: { session: 'parent', seq: 136 },
            checkpoint: { through: 'out10', seq: 12 },
            content: { body: 'what came before' },
            notice: {},
          },
          {
            entity: { eid: 'in137' },
            entry: { session: 'parent', seq: 137 },
            content: { body: 'go' },
          },
          {
            entity: { eid: 'ask138' },
            entry: { session: 'parent', seq: 138 },
            ask: { to: m, through: 'in137' },
            attempt: {},
            fake: { reply: 'r138' },
          },
          {
            entity: { eid: 'out139' },
            entry: { session: 'parent', seq: 139 },
            content: { body: 'ok' },
            output: { source: 'ask138' },
          },
        ]
        : [{ entity: { eid: 'ask133' }, fake: { reply: 'r133' } }],
      {
        entity: { eid: 'now' },
        entry: { session: 'parent', seq: 500 },
        content: { body: 'now' },
      },
    ])
    let prose = 0, read = g.read.bind(g), get = g.get.bind(g)
    let count = (rows: Bundle[]) =>
      prose += rows.filter((b) =>
        b.content && Object.hasOwn(b.content as object, 'body')
      ).length
    g.read = async (q, o) => {
      let rows = await read(q, o)
      count(rows)
      return rows
    }
    g.get = async (ids, comps, o) => {
      let rows = await get(ids, comps, o)
      count(rows)
      return rows
    }
    let asked: Request[] = []
    let model: Model = (req) => {
      asked.push(req)
      return Promise.resolve({
        id: 'r501',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'done' }],
      })
    }
    model.mark = (reply) => ({ fake: { reply: reply.id } })
    model.anchor = (comps) =>
      (comps.fake as { reply?: string } | undefined)?.reply
    await react(g, 'parent', {
      tools: [],
      model,
      ...bodies ? { contextItems: () => Promise.resolve(new Map()) } : {},
    })
    assertEquals(asked[0].anchor, summary ? 'r138' : 'r133')
    assertEquals(asked[0].items, [
      { kind: 'user', text: 'From an unknown sender:\nnow' },
    ])
    assert(prose <= 4, `read the prose of ${prose} lines of 136`)
  })
}

// A conversation keeps every tool answer it was given, megabytes of them, and
// a Builder stepping several at once ran out of memory (bug 31922199).
for (let left of ['elided', 'archived']) {
  let world = async (open = false) => {
    let s = storage(mem(), vocab, { derived: sessionDerived(vocab) })
    let g = graph({ vocab, storage: s, plugins: [sessions()] })
    let m = identityEid('model', ['fake'])
    let gone = left == 'archived' ? { archived: {} } : {}
    let at = (seq: number, comps: object): Bundle => ({
      entity: { eid: 'l' + seq },
      entry: { session: 's', seq },
      ...comps,
    })
    await g.apply([
      { entity: { eid: m }, model: { name: 'fake' } },
      { entity: { eid: toolEid('look') }, tool: { name: 'look' } },
      { entity: { eid: 's' }, session: {} },
      at(1, { content: { body: 'look' }, using: { model: m } }),
      at(2, { ask: { to: m, through: 'l1' }, attempt: {} }),
      at(3, {
        call: { id: 'c3', to: toolEid('look'), args: {}, source: 'l2' },
        ...gone,
      }),
      at(4, {
        result: { call: 'l3' },
        content: { body: 'what it saw' },
        ...gone,
      }),
      at(5, { ask: { to: m, through: 'l4' }, attempt: {} }),
      at(6, { output: { source: 'l5' }, content: { body: 'seen' } }),
      at(7, { content: { body: 'and now?' } }),
      at(8, {
        ask: {
          to: m,
          through: 'l7',
          ...left == 'elided' ? { elided_before: 5 } : {},
        },
        attempt: {},
      }),
      ...open
        ? [at(9, {
          call: { id: 'c9', to: toolEid('look'), args: {}, source: 'l8' },
        })]
        : [
          at(9, { output: { source: 'l8' }, content: { body: 'the same' } }),
          at(10, { content: { body: 'go on' } }),
        ],
    ], { trusted: true })
    return g
  }
  let host = { contextItems: () => Promise.resolve(new Map()) }

  test(`a turn loads no prose of a tool result it does not send (${left})`, async () => {
    let g = await world(), loaded: unknown[] = []
    let read = g.read.bind(g), get = g.get.bind(g)
    let keep = (rows: Bundle[]) => {
      loaded.push(...rows.map((b) => (b.content as { body?: string })?.body))
      return rows
    }
    g.read = async (q, o) => keep(await read(q, o))
    g.get = async (ids, comps, o) => keep(await get(ids, comps, o))
    let asked: Request[] = []
    await react(g, 's', {
      ...host,
      tools: [],
      model: (req) => {
        asked.push(req)
        return Promise.resolve({
          id: 'r',
          model: 'fake',
          items: [{ kind: 'assistant', text: 'done' }],
        })
      },
    })
    let sent = JSON.stringify(asked[0].items)
    assertEquals(
      ['seen', 'the same', 'go on'].every((words) => sent.includes(words)),
      true,
    )
    assertEquals(loaded.includes('go on'), true)
    assertEquals(loaded.includes('what it saw'), false)
  })

  test(`a tool that reads its transcript is given what requests leave out (${left})`, async () => {
    let given: Bundle[] = []
    await react(await world(true), 's', {
      ...host,
      model: () => Promise.reject(new Error('no model is asked')),
      tools: [{
        name: 'look',
        description: 'look',
        parameters: { type: 'object', properties: {} },
        run: async (_, ctx) => {
          given = await ctx!.entries()
          return 'ok'
        },
      }],
    })
    let result = given.find((b) => b.entity.eid == 'l4')
    assertEquals(result?.content, { body: 'what it saw' })
  })
}

// Rejects when `p` does not settle within `ms`: a read that waits for another
// read still to start fails here rather than hanging the run.
let atMost = <T>(ms: number, p: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error('read waited its turn')), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

test('the reads a turn makes before its window are asked together, not one after another', async () => {
  let d = mem(), s = storage(d, vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] })
  let m = identityEid('model', ['fake'])
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake' } },
    { entity: { eid: 'parent' }, session: {} },
    {
      entity: { eid: 'input' },
      entry: { session: 'parent', seq: 1 },
      using: { model: m },
      sending: { window: 16 },
      content: { body: 'now' },
    },
  ])
  let release!: () => void
  let withholdsAsked = new Promise<void>((r) => release = r)
  let step = await react(g, 'parent', {
    tools: [],
    // Waits on the withholds read, which starts beside it: were the two read
    // one after the other, this would fail instead of settling.
    readable: async () => {
      await atMost(2000, withholdsAsked)
      return undefined
    },
    withholds: () => {
      release()
      return Promise.resolve(undefined)
    },
    model: () =>
      Promise.resolve({
        id: 'r',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'done' }],
      }),
  })
  assertEquals(step.status, 'settled')
})
