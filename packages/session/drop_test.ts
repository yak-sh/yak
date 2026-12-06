// A session marks lines of its own context it no longer needs (`drop`), and
// the runner leaves them out where that costs least: a cold request, or before
// a summary falls due while warm.
import { equal, test, throws } from '@yaks/testing'
import { graph, identityEid } from '@yaks/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { effectDoc } from '@yaks/effects'
import { type Model, modelDoc, type Reply, type Request } from '@yaks/model'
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
    entries,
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
  let context = { session: 's', call: { entity: { eid: 'running' } }, entries }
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
// shrinks the window before the second turn, so a summary falls due.
let turns = async (expires: string, context?: number) => {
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
    { entity: { eid: m }, model: { name: 'fake-1' } },
    { entity: { eid: toolEid('echo') }, tool: { name: 'echo' } },
    { entity: { eid: toolEid('drop') }, tool: { name: 'drop' } },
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
      items: [{ kind: 'call', id: 'c2', name: 'drop', args: '{"ids":["c1"]}' }],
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
    return Promise.resolve(replies.shift()!)
  }
  model.mark = (reply) => ({
    fake: { reply: reply.id, cache_expires_at: expires },
  })
  let run = () =>
    settle(g, 's', {
      holder: 'runner',
      model,
      tools: [echo, dropTool(g)],
      compactModel: { model: summarizer, name: 'fake-1' },
    })
  await run()
  if (context) await g.apply([{ entity: { eid: m }, model: { context } }])
  await g.apply([{
    entity: { eid: 'again' },
    entry: { session: 's' },
    content: { body: 'and once more' },
  }])
  await run()
  let sent = asked.map((r) => JSON.stringify(r.items).includes('echo: hi'))
  let entries = await transcript(g, 's')
  return {
    sent,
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
