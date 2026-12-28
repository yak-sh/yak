import { equal, ok } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import {
  answer,
  type Answered,
  answered,
  ASSISTANT,
  attemptOf,
  grade,
  type Item,
  judging,
  rows,
  sample,
  score,
  tally,
  USER,
  writing,
} from './recall.ts'

let item = (o: Partial<Item> = {}): Item => ({
  question_id: 'q1',
  question_type: 'multi-session',
  question: 'How many bikes do I own?',
  question_date: '2023/05/30 (Tue) 23:40',
  answer: 3,
  haystack_dates: ['2023/05/20 (Sat) 02:21', '2023/05/22 (Mon) 10:00'],
  haystack_sessions: [
    [{ role: 'user', content: 'I bought a road bike.' }, {
      role: 'assistant',
      content: 'Nice!',
    }],
    [{ role: 'user', content: 'Now I have three bikes.' }],
  ],
  ...o,
})

let ran = (id: string, type: string, o: Partial<Answered> = {}): Answered => ({
  question_id: id,
  question_type: type,
  question: '?',
  answer: 'a',
  hypothesis: 'a',
  calls: [],
  requests: 2,
  input_tokens: 100,
  output_tokens: 10,
  cached_tokens: 50,
  dollars: 0.01,
  ms: 1,
  ...o,
})

let e = (o: Record<string, unknown>) =>
  ({ entity: { eid: '' }, ...o }) as Bundle

Deno.test('history sessions become transcripts said by the user and the assistant', () => {
  let written = rows(item())
  let sessions = written.filter((b) => b.session)
  let entries = written.filter((b) => b.entry)
  equal(sessions.map((b) => b.$at), [
    '2023-05-20T02:21:00.000Z',
    '2023-05-22T10:00:00.000Z',
  ])
  equal(
    entries.map((b) => [
      (b.entry as Comp).session == sessions[0].entity.eid ? 0 : 1,
      (b.entry as Comp).seq,
      b.$actor!.by == USER ? 'user' : b.$actor!.by == ASSISTANT && 'assistant',
      !!b.output,
    ]),
    [[0, 1, 'user', false], [0, 2, 'assistant', true], [
      1,
      1,
      'user',
      false,
    ]],
  )
  equal(rows(item()), written, 'the same question writes the same rows')
})

Deno.test('a transcript answers with its newest reply, its calls and its spend', () => {
  let a = answered(item(), [
    e({ content: { body: 'q' } }),
    e({
      ask: {},
      usage: { input_tokens: 10, output_tokens: 2 },
      cost: { dollars: 0.5 },
    }),
    e({ call: { name: 'search', args: { words: 'bike' } } }),
    e({ content: { body: 'three' }, output: {} }),
  ], 7)
  equal(
    [a.hypothesis, a.calls, a.requests, a.input_tokens, a.dollars, a.error],
    [
      'three',
      [{ name: 'search', args: { words: 'bike' } }],
      1,
      10,
      0.5,
      undefined,
    ],
  )
  equal(
    answered(item(), [e({ exception: {}, content: { body: 'boom' } })], 0)
      .error,
    'boom',
  )
  let note = e({ content: { body: 'Looking.' }, output: {} })
  let cut = e({ exception: {}, content: { body: 'no room' } })
  let last = e({ content: { body: 'three' }, output: {} })
  equal(answered(item(), [note, cut], 0).error, 'no room')
  equal(answered(item(), [note, cut, last], 0).error, undefined)
})

Deno.test('a request that failed is an error, never the answer', () => {
  let cut = e({
    notice: {},
    output: {},
    content: { body: 'Response interrupted: no room' },
  })
  let of = (...rows: Parameters<typeof answered>[1]) => {
    let a = answered(item(), rows, 0)
    return [a.hypothesis, a.error]
  }
  equal(of(cut), ['', 'Response interrupted: no room'])
  let said = e({ content: { body: 'three' }, output: {} })
  equal(of(said, cut), ['three', 'Response interrupted: no room'])
  equal(of(cut, said), ['three', undefined])
})

Deno.test("the judge is asked the grader's prompt for the question's kind", () => {
  let asks = (id: string, type: string, lead: string) =>
    ok(judging(ran(id, type)).startsWith(lead))
  asks(
    'q_abs',
    'temporal-reasoning',
    'I will give you an unanswerable question',
  )
  asks('q', 'single-session-preference', 'I will give you a question, a rubric')
  ok(judging(ran('q', 'temporal-reasoning')).includes('off-by-one'))
  ok(judging(ran('q', 'knowledge-update')).includes('updated answer'))
  ok(judging(ran('q', 'multi-session')).endsWith('Answer yes or no only.'))
})

Deno.test('a sample takes the first few of each type', () => {
  let items = ['a', 'b', 'a', 'a', 'b'].map((t, i) =>
    item({ question_id: String(i), question_type: t })
  )
  equal(sample(items, 2).map((i) => i.question_id), ['0', '1', '2', '4'])
  equal(sample(items).length, 5)
})

Deno.test("a tally sets ours beside the paper's on the same questions", () => {
  let t = tally(
    [
      ran('1', 'multi-session'),
      ran('2', 'multi-session'),
      ran('3', 'knowledge-update'),
    ],
    [
      { question_id: '1', verdict: 'yes', passed: true },
      { question_id: '2', verdict: 'no', passed: false },
      { question_id: '3', verdict: 'no', passed: false },
    ],
    {
      sol: {
        dollars: 500,
        input_tokens: 0,
        output_tokens: 0,
        requests: 0,
        failed: ['3'],
      },
    },
  )
  equal([t.passed, t.total, t.by_type], [1, 3, {
    'multi-session': 0.5,
    'knowledge-update': 0,
  }])
  equal(t.spent.dollars, 0.03)
  equal(t.paper.sol.passed, 2)
  equal(t.paper.sol.dollars, 3)
  equal(t.paper.sol.missed, ['2'])
})

Deno.test('an attempt is kept as a writing and read back as its answer', () => {
  let setup = {
    variant: 'v',
    model: 'm',
    tools: ['search'],
    commit: 'c',
    run: 1,
  }
  let a = ran('q1', 'multi-session', {
    answer: '3',
    question: item().question,
    calls: [{ name: 'search', args: { words: 'bike' } }],
  })
  let w = writing(item(), setup, a)
  equal(answer(item(), w), a)
  equal(w.entity.eid, attemptOf(item(), setup))
  ok(attemptOf(item(), { ...setup, model: 'n' }) != w.entity.eid)
  ok(attemptOf(item(), { ...setup, commit: 'd' }) != w.entity.eid)
  equal(grade(w.entity.eid, 'j', 'Yes.').grade, {
    attempt: w.entity.eid,
    model: 'j',
    passed: true,
    said: 'Yes.',
  })
})

Deno.test("a run's score is its graded questions and their spend, on the round's attempt", () => {
  let setup = {
    variant: 'v',
    model: 'm',
    tools: ['search'],
    commit: 'c',
    run: 2,
  }
  let s = score('planned', setup, [
    ran('1', 'multi-session', { ms: 3 }),
    ran('2', 'knowledge-update', { ms: 4 }),
  ], [
    { question_id: '1', verdict: 'yes', passed: true },
    { question_id: '2', verdict: 'no', passed: false },
  ])
  let w = s.writing as Comp
  equal(s.entity.eid, 'planned')
  equal([w.model, w.commit, w.ms, w.output], ['m', 'c', 7, {
    passed: 1,
    total: 2,
    by_type: { 'multi-session': 1, 'knowledge-update': 0 },
  }])
  equal(s.usage, { input_tokens: 200, output_tokens: 20, cached_tokens: 100 })
  equal(s.cost, { dollars: 0.02, reported: true })
})
