// A session marks lines of its own context it no longer needs (`drop`), or
// that its own summary stands in for (`summarize`), and the runner leaves them
// out where that costs least: a cold request, or before a summary falls due
// while warm.
import { equal, test, throws } from '@yaks/testing'
import { graph, identityEid } from '@yaks/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { effectDoc } from '@yaks/effects'
import {
  type Model,
  modelDoc,
  type Price,
  type Reply,
  type Request,
} from '@yaks/model'
import { executionComputed, toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { contextDoc } from '@yaks/context'
import { taskDoc } from '@yaks/task/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { attemptComputed } from './attempt.ts'
import { seedIdentities } from './testing.ts'
import { settle } from './run.ts'
import { transcript } from './transcript.ts'
import { dropTool } from './drop.ts'
import { pruneTool } from './prune.ts'
import { expandTool, summarizeTool } from './summarize.ts'
import { contextCall } from './context-management.ts'
import { archivedOf, drop } from './dropping.ts'
import { kindOf } from './state.ts'

let fakeDoc: VocabDoc = {
  $defs: {
    fake: {
      component: true,
      type: 'object',
      properties: {
        reply: { type: 'string' },
        cache_expires_at: { type: 'string' },
      },
    },
  },
}
let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  { $defs: { provisional: effectDoc.$defs!.provisional } },
  sessionDoc,
  toolsDoc,
  modelDoc,
  fakeDoc,
  contextDoc,
  taskDoc,
  edgeDoc,
  docDoc,
], [kernelKeywords, edgeKeywords])
let world = () => {
  let g = graph({
    storage: ram(vocab, {
      computed: { ...attemptComputed, ...executionComputed },
    }),
    vocab,
    plugins: [sessions()],
  })
  seedIdentities(g, 'runner', 'here')
  return g
}

let line = (eid: string, seq: number, comps: object, session = 's') => ({
  entity: { eid },
  entry: { session, seq },
  ...comps,
})

// A transcript with one of everything a drop is asked about.
let lines = [
  line('words', 1, { content: { body: 'Jeff: look into it' } }),
  line('old', 2, { call: { id: 'c0' } }),
  line('old-result', 3, { result: { call: 'old' } }),
  line('summary', 4, {
    checkpoint: { through: 'old-result', seq: 3 },
    content: { body: 'looked' },
  }),
  line('shot', 5, { call: { id: 'c1' } }),
  line('shot-progress', 6, { tool_progress: { call: 'shot' } }),
  line('shot-result', 7, { result: { call: 'shot' } }),
  line('long', 8, { call: { id: 'c2' } }),
  line('long-result', 9, { result: { call: 'long' } }),
  line('knock', 10, {
    attention: { worker: 'other' },
    content: { body: 'done' },
  }),
  line('reply', 11, { output: {}, content: { body: 'It is fixed.' } }),
  line('running', 12, { call: { id: 'c3' } }),
  line('theirs', 1, { call: { id: 'c4' } }, 'other'),
  line('their-result', 2, { result: { call: 'theirs' } }, 'other'),
]

let dropping = async (ids: string[]) => {
  let g = world()
  await g.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'other' }, session: {} },
    ...lines,
  ])
  let entries = await transcript(g, 's')
  let said = await dropTool(g).run({ ids }, {
    session: 's',
    call: { entity: { eid: 'running' } },
    entries: () => Promise.resolve(entries),
  })
  let marked = (await g.get(lines.map((b) => b.entity.eid), ['droppable']))
    .filter((b) => b.droppable).map((b) => b.entity.eid).sort()
  return { said: String(said), marked, g }
}

test('a finished call drops with every answer to it, by the id it carries or any of its lines; a report by its line', async () => {
  let { marked, said } = await dropping(['c1', 'long-result', 'knock'])
  equal(marked, [
    'knock',
    'long',
    'long-result',
    'shot',
    'shot-progress',
    'shot-result',
  ])
  equal(
    said,
    'Dropping c1 (its result is line shot-result), long-result (its result is line long-result), knock. They leave your context at the next moment that costs no extra cache.',
  )
})

test('dropping and leaving out a line are signed by the persona the session wears', async () => {
  let g = world()
  let persona = identityEid('fixture', ['persona'])
  await g.apply([
    { entity: { eid: persona }, doc: { title: 'Shep' } },
    { entity: { eid: 's' }, session: { persona } },
    { entity: { eid: 'other' }, session: {} },
    ...lines,
  ])
  let by = async () => {
    let [row] = await g.get(['shot'], ['updated'])
    let { by, via } = row.updated as { by?: string; via?: string }
    return { by, via }
  }
  await dropTool(g).run({ ids: ['c1'] }, {
    session: 's',
    call: { entity: { eid: 'running' } },
    entries: () => transcript(g, 's'),
  })
  equal(await by(), { by: persona, via: 's' })
  await drop(g, 's', undefined)
  equal(await by(), { by: persona, via: 's' })
})

test('words, replies, running calls, lines summarized and lines of another session stay, and say why', async () => {
  let { marked, said } = await dropping([
    'c1',
    'words',
    'reply',
    'c3',
    'c0',
    'c4',
    'nope',
  ])
  equal(marked, ['shot', 'shot-progress', 'shot-result'])
  equal(
    said.split('\n')[1],
    "Not dropped: words (a person's words and your replies stay), reply (a person's words and your replies stay), c0 (already summarized), c4 (not a line of this session), nope (not a line of this session), c3 (still running).",
  )
})

test('naming nothing that drops is refused, and so is a line already dropped', async () => {
  let { g } = await dropping(['c1'])
  let entries = await transcript(g, 's')
  let context = {
    session: 's',
    call: { entity: { eid: 'running' } },
    entries: () => Promise.resolve(entries),
  }
  await throws(
    () => dropTool(g).run({ ids: ['words', 'c3'] }, context),
    'nothing dropped',
  )
  await throws(() => dropTool(g).run({ ids: ['c1'] }, context), 'already')
})

let COLD = '2026-01-01T00:00:00.000Z', WARM = '2999-01-01T00:00:00.000Z'
let m = identityEid('model', ['fake-1'])
let echo = {
  name: 'echo',
  description: 'say it back',
  parameters: { type: 'object', properties: { text: { type: 'string' } } },
  run: (args: Record<string, unknown>) =>
    `echo: ${String(args.text)}` + ' and on'.repeat(2000),
}

// A session whose first turn echoes, then drops the echo and replies; then a
// second input, on a provider whose cache expires at `expires`. `context`
// shrinks the window before the second turn, so a summary falls due; `limit`
// sets where it compacts instead, the window left wide.
let turns = async (
  expires: string,
  context?: number,
  second: { name: string; args: string } = {
    name: 'drop',
    args: '{"ids":["c1"]}',
  },
  summarizes = true,
  { limit, again = 'and once more', price, used = [], when }: {
    limit?: number
    again?: string
    price?: Price
    /** the input tokens the provider counts for each request */
    used?: number[]
    /** what the session chooses of its prune, beside its second call */
    when?: 'now' | 'stay'
  } = {},
) => {
  let g = world()
  let summaries = 0
  let summarizer: Model = () => {
    summaries++
    return Promise.resolve({
      id: 'summary',
      model: 'fake-1',
      items: [{ kind: 'assistant', text: 'It echoed.' }],
    })
  }
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake-1' }, ...price && { price } },
    { entity: { eid: toolEid('echo') }, tool: { name: 'echo' } },
    ...['drop', 'summarize', 'prune'].map((name) => ({
      entity: { eid: toolEid(name) },
      tool: { name },
    })),
    { entity: { eid: 's' }, session: {} },
    {
      entity: { eid: 'first' },
      entry: { session: 's' },
      content: { body: 'echo hi, then say done' },
      using: { model: m },
    },
  ])
  let replies: Reply[] = [
    {
      id: 'r1',
      model: 'fake-1',
      items: [{ kind: 'call', id: 'c1', name: 'echo', args: '{"text":"hi"}' }],
    },
    {
      id: 'r2',
      model: 'fake-1',
      items: [
        { kind: 'call', id: 'c2', ...second },
        ...when
          ? [{
            kind: 'call' as const,
            id: 'c3',
            name: 'prune',
            args: JSON.stringify({ when }),
          }]
          : [],
      ],
    },
    ...['done', 'done again'].map((text, i): Reply => ({
      id: 'r' + (i + 3),
      model: 'fake-1',
      items: [{ kind: 'assistant', text }],
    })),
  ]
  let asked: Request[] = []
  let model: Model = (req) => {
    asked.push(req)
    let input_tokens = used[asked.length - 1]
    return Promise.resolve({
      ...replies.shift()!,
      ...input_tokens ? { usage: { input_tokens } } : {},
    })
  }
  model.mark = (reply) => ({
    fake: { reply: reply.id, cache_expires_at: expires },
  })
  let run = () =>
    settle(g, 's', {
      holder: 'runner',
      model,
      tools: [echo, dropTool(g), summarizeTool(g), pruneTool()],
      ...summarizes
        ? { compactModel: { model: summarizer, name: 'fake-1' } }
        : {},
    })
  await run()
  if (context) await g.apply([{ entity: { eid: m }, model: { context } }])
  if (limit) {
    await g.apply([{ entity: { eid: m }, model: { compact_at: limit } }])
  }
  await g.apply([{
    entity: { eid: 'again' },
    entry: { session: 's' },
    content: { body: again },
  }])
  await run()
  let sent = asked.map((r) => JSON.stringify(r.items).includes('echo: hi'))
  let summary = asked.map((r) => JSON.stringify(r.items).includes('I echoed'))
  let entries = await transcript(g, 's')
  return {
    sent,
    summary,
    summaries,
    archived: entries.filter((b) => b.archived).map(kindOf),
  }
}

test('while the cache is warm, a marked line is still sent', async () => {
  let { sent, archived } = await turns(WARM)
  equal(sent, [false, true, true, true])
  equal(archived, [])
})

test('a request after the cache has gone cold leaves the marked lines out, in a session that does not drop', async () => {
  let { sent, archived } = await turns(COLD)
  equal(sent, [false, true, false, false])
  equal(archived, ['call', 'result'])
})

test('where a summary falls due while warm, the marked lines leave first and no summary is written', async () => {
  let { sent, archived, summaries } = await turns(WARM, 3000)
  equal([sent.at(-1), summaries], [false, 0])
  equal(archived, ['call', 'result'])
})

test('with no summarizer, marked lines leave a warm request at the limit only once they free enough to pay for the cache write', async () => {
  let at = async (again?: string) => {
    let { sent, archived } = await turns(WARM, undefined, undefined, false, {
      limit: 3000,
      again,
    })
    return [sent.at(-1), archived]
  }
  equal(await at(), [false, ['call', 'result']])
  equal(await at('and more '.repeat(8000)), [true, []])
})

// A model that bills a request over 3,000 input tokens at twice its rates. The
// echo weighs about 3,500, so dropping it from 4,000 pays after 2 requests.
let long: Price = {
  input: 2,
  cached: 0.1,
  cache_write: 2.5,
  output: 10,
  long: { above: 3000, input: 4, cached: 0.2, cache_write: 5, output: 15 },
}
let billed = (o: { used: number[]; when?: 'now' | 'stay'; price?: Price }) =>
  turns(WARM, undefined, undefined, false, { price: long, ...o })

test('while warm, marked lines leave once as many long requests were made as make the prune pay', async () => {
  let { sent, archived } = await billed({ used: [1000, 4000, 4000, 1000] })
  equal(sent, [false, true, true, false])
  equal(archived, ['call', 'result'])
})

test('a session that chose to stay keeps its long context past that point', async () => {
  let { sent } = await billed({ used: [1000, 4000, 4000, 4000], when: 'stay' })
  equal(sent, [false, true, true, true])
})

test('a session that chose to stay is not held to a compact_at set to keep it under the line', async () => {
  let at = async (when?: 'stay') => {
    let { sent, summaries } = await turns(WARM, undefined, undefined, true, {
      limit: 3000,
      price: long,
      used: [1000, 4000, 4000, 4000],
      when,
    })
    return [sent.at(-1), summaries]
  }
  equal(await at(), [false, 0])
  equal(await at('stay'), [true, 0])
})

test('a session that chose now drops what it marked at its next request, at any price', async () => {
  let used = [1000, 1000, 1000, 1000]
  equal((await billed({ used, when: 'now' })).sent, [false, true, false, false])
  let flat = { input: 2, output: 10 }
  let { sent } = await billed({ used, when: 'now', price: flat })
  equal(sent, [false, true, false, false])
})

let summarizing = async (args: Record<string, unknown>) => {
  let w = world()
  await w.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'other' }, session: {} },
    ...lines,
    line('sum', 13, { call: { id: 'c9', name: 'summarize' } }),
  ])
  let context = {
    session: 's',
    call: (await w.get(['sum']))[0],
    entries: () => transcript(w, 's'),
  }
  let said = String(await summarizeTool(w).run(args, context))
  let marked = (await w.get(lines.map((b) => b.entity.eid), ['summarized']))
    .filter((b) => (b.summarized as { call?: string })?.call == 'sum')
    .map((b) => b.entity.eid)
  return { said, marked, w, context }
}

test('a summary stands in for every line of its stretch, words and replies too, and a call goes with its answers', async () => {
  let { said, marked } = await summarizing({
    from: 'c1',
    through: 'reply',
    summary: 'Took a shot, read a long listing, and said it is fixed.',
  })
  equal(marked, [
    'shot',
    'shot-progress',
    'shot-result',
    'long',
    'long-result',
    'knock',
    'reply',
  ])
  equal(
    said,
    'Summarizing 7 lines. They leave your context at the next moment that costs no extra cache; expand c9 reads them again.',
  )
})

test('without a start, a summary starts after the one in force; a call still running stays', async () => {
  let { said, marked } = await summarizing({
    through: 'c3',
    summary: 'all of it',
  })
  equal(marked, [
    'shot',
    'shot-progress',
    'shot-result',
    'long',
    'long-result',
    'knock',
    'reply',
  ])
  equal(said.split('\n')[1], 'Still running, so kept: c3.')
})

test('naming neither end, a summary stands in for everything since the one in force but this call and what runs', async () => {
  let { said, marked } = await summarizing({ summary: 'all of it' })
  equal(marked.length, 7)
  equal(said.split('\n')[1], 'Still running, so kept: c3.')
})

test('a stretch already summarized, reversed or of another session is refused', async () => {
  for (
    let [args, why] of [
      [{ from: 'c0', through: 'old-result' }, 'nothing to summarize'],
      [{ from: 'reply', through: 'c1' }, 'comes after'],
      [{ through: 'c4' }, 'not a line of this session'],
    ] as const
  ) {
    await throws(
      () => summarizing({ ...args, summary: 'x' }),
      why,
    )
  }
})

test('expand reads back the lines a summary stands in for, in order', async () => {
  let { w, context } = await summarizing({
    from: 'knock',
    through: 'reply',
    summary: 'done',
  })
  equal(
    await expandTool().run({ id: 'c9' }, {
      ...context,
      entries: () => transcript(w, 's'),
    }),
    'Said to you: done\n\nYou said: It is fixed.',
  )
})

let summarized = (expires: string, context?: number, summarizes = true) =>
  turns(expires, context, {
    name: 'summarize',
    args: '{"through":"c1","summary":"I echoed hi."}',
  }, summarizes)

test('a request after the cache has gone cold sends the summary in place of its lines', async () => {
  let { sent, summary, archived } = await summarized(COLD)
  equal(sent, [false, true, false, false])
  equal(summary, [false, false, true, true])
  equal(archived, ['input', 'call', 'result'])
})

test("where a summary falls due while warm, the model's own summary leaves its lines first and none is written", async () => {
  let { sent, summaries } = await summarized(WARM, 3000)
  equal([sent.at(-1), summaries], [false, 0])
})

test('with no summarizer, a request past the limit while warm still leaves the summarized lines out', async () => {
  let { sent, summary, archived } = await summarized(WARM, 3000, false)
  equal([sent.at(-1), summary.at(-1)], [false, true])
  equal(archived, ['input', 'call', 'result'])
})

test('with no summarizer and room under the limit, a warm request keeps the summarized lines', async () => {
  let { sent, archived } = await summarized(WARM, undefined, false)
  equal([sent.at(-1), archived], [true, []])
})

// A harness that runs its own loop calls the same tools by its own call ids,
// and is told by them what leaves once its drop comes.
let harness = async (tool: string, args: Record<string, unknown>) => {
  let w = world()
  await w.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'other' }, session: {} },
    ...lines,
    line('sum', 13, { call: { id: 'c9', name: tool } }),
  ])
  let counts: number[] = []
  let said = await contextCall(
    w,
    's',
    'c9',
    tool,
    args,
    (count) => counts.push(count),
  )
  equal(counts, [13])
  await drop(w, 's', undefined)
  return { said, left: await archivedOf(w, 's') }
}

test("a harness's summary leaves with its stretch, named by the summarize call; a drop by its calls", async () => {
  let summed = await harness('summarize', { from: 'c1', summary: 'it' })
  equal(summed.said.startsWith('Summarizing 7 lines.'), true)
  equal(summed.left, { calls: ['c1', 'c2'], summaries: ['c9'] })
  let dropped = await harness('drop', { ids: ['c2'] })
  equal(dropped.left, { calls: ['c2'], summaries: [] })
})

test('a harness is refused a tool that is no context tool, and a call not read yet', async () => {
  let w = world()
  await w.apply([
    { entity: { eid: 's' }, session: {} },
    { entity: { eid: 'other' }, session: {} },
    ...lines,
  ])
  await throws(() => contextCall(w, 's', 'c1', 'fork', {}), 'no context tool')
  await throws(() => contextCall(w, 's', 'c8', 'drop', {}), 'no call')
})
