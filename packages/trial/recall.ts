/**
 * A recall score: LongMemEval's questions (https://arxiv.org/abs/2410.10813)
 * answered by a native session over its history, held as our own transcripts,
 * with nothing but our own read tools. This module is the pure part: a
 * question's history as transcript rows, what the session is told and asked,
 * the benchmark's own judge prompts, and the tallies. `./recall-run.ts` runs
 * it.
 *
 * A history session is a `session` whose turns are entries: what the user
 * said is an input, `content{body}`, and what the assistant said is
 * `content{body}` with `output`, each stamped at the moment the benchmark
 * dates it, so `created.at` says when it was said, as it does in our graph.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { rows } from '@yaks/trial/recall'
 *
 * let written = rows({
 *   question_id: 'q1',
 *   question_type: 'single-session-user',
 *   question: 'What degree did I graduate with?',
 *   question_date: '2023/05/30 (Tue) 23:40',
 *   answer: 'Business Administration',
 *   haystack_dates: ['2023/05/20 (Sat) 02:21'],
 *   haystack_sessions: [[
 *     { role: 'user', content: 'I graduated in Business Administration.' },
 *     { role: 'assistant', content: 'Congratulations!' },
 *   ]],
 * })
 * equal(written.filter((b) => b.entry).map((b) => [b.$at, !!b.output]), [
 *   ['2023-05-20T02:21:01.000Z', false],
 *   ['2023-05-20T02:21:02.000Z', true],
 * ])
 * ```
 *
 * @module
 */
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

/** One turn of a history session, as the benchmark writes it. */
export type Turn = { role: string; content: string }

/** One LongMemEval question and the history it is asked over. */
export type Item = {
  question_id: string
  question_type: string
  question: string
  question_date: string
  answer: string | number
  haystack_dates: string[]
  haystack_sessions: Turn[][]
}

/** What one question's session answered, and what it took. */
export type Answered = {
  question_id: string
  question_type: string
  question: string
  answer: string
  hypothesis: string
  /** The tool calls the session made, by name, in order. */
  calls: { name: string; args: unknown }[]
  requests: number
  input_tokens: number
  output_tokens: number
  cached_tokens: number
  /** List price of its requests, as the provider reported it. */
  dollars: number
  ms: number
  /** Why it has no answer, where it failed. */
  error?: string
}

/** A judge's verdict on one answer. */
export type Graded = { question_id: string; verdict: string; passed: boolean }

/** The question types, in the order a tally lists them. */
export let TYPES: string[] = [
  'single-session-user',
  'single-session-assistant',
  'single-session-preference',
  'multi-session',
  'knowledge-update',
  'temporal-reasoning',
]

/** The read tools a question's session is offered, and nothing else. */
export let TOOLS: string[] = [
  'search',
  'graph_query',
  'graph_show',
  'memory_around',
]

/** What every question's session is told: the variant's instructions, then
 * the recall case's own (`case.body` of the suite's `recall` case, the
 * paper's prompt naming our tools and rows). */
/// told('Be brief.', 'Use search.') -> 'Be brief.\n\nUse search.'
/// told('', 'Use search.') -> 'Use search.'
export let told = (variant: string, kase: string): string =>
  [variant, kase].filter((s) => s.trim()).join('\n\n')

/** What a question's session is asked, as the paper asks it. */
export let asked = (item: Item): string =>
  `Current date: ${item.question_date}\n\nQuestion: ${item.question}`

/** The benchmark's date, `2023/05/20 (Sat) 02:21`, as an instant. */
/// instant('2023/05/20 (Sat) 02:21') -> '2023-05-20T02:21:00.000Z'
export let instant = (date: string): string => {
  let m = date.match(/^(\d+)\/(\d+)\/(\d+) \(\w+\) (\d+):(\d+)$/)
  if (!m) throw new Error(`not a LongMemEval date: ${date}`)
  let [y, mo, d, h, mi] = m.slice(1).map(Number)
  return new Date(Date.UTC(y, mo - 1, d, h, mi)).toISOString()
}

/** Who said the user's turns, and who the assistant's. */
export let USER: string = derivedEid('recall: the user')
export let ASSISTANT: string = derivedEid('recall: the assistant')

/** A question's history as transcript rows, for a trusted write: the user
 * and the assistant, then each session and its turns, a second apart from
 * the session's date. */
export let rows = (item: Item): Bundle[] => [
  { entity: { eid: USER }, person: {}, doc: { title: 'User' } },
  { entity: { eid: ASSISTANT }, doc: { title: 'Assistant' } },
  ...item.haystack_sessions.flatMap((turns, i) => {
    let session = derivedEid(`recall ${item.question_id} session ${i}`)
    let at = Date.parse(instant(item.haystack_dates[i]))
    let stamp = (n: number) => new Date(at + n * 1000).toISOString()
    return [
      { entity: { eid: session }, session: {}, $at: stamp(0) },
      ...turns.map((turn, n) => ({
        entity: { eid: derivedEid(`recall ${item.question_id} ${i} ${n}`) },
        entry: { session, seq: n + 1 },
        content: { body: turn.content },
        ...turn.role == 'assistant' ? { output: { source: session } } : {},
        $at: stamp(n + 1),
        $actor: { by: turn.role == 'assistant' ? ASSISTANT : USER },
      })),
    ]
  }),
]

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp
let total = (rows: Bundle[], of: string, key: string) =>
  rows.reduce((n, b) => n + (Number(comp(b, of)[key]) || 0), 0)

// What the model said. A request that failed leaves a notice in its reply's
// place, which holds the error and is no reply.
let spoken = (b: Bundle) => !!b.output && !!b.content && !b.notice
let broken = (b: Bundle) =>
  !!b.exception || !!b.refusal || !!b.output && !!b.notice

/** A transcript's newest reply, or nothing where it made none. */
export let reply = (entries: Bundle[]): string =>
  String(comp(entries.findLast(spoken), 'content').body ?? '')

/** What a question's transcript says it answered and spent: its newest reply,
 * its tool calls, and the usage and cost its requests recorded. A failure after
 * that reply is its `error`: what it had said by then is no answer. */
export let answered = (
  item: Item,
  entries: Bundle[],
  ms: number,
): Answered => {
  let paid = entries.filter((b) => b.usage || b.cost)
  let said = reply(entries)
  let last = entries.findLast((b) => broken(b) || spoken(b))
  let failed = last && broken(last) ? last : undefined
  return {
    question_id: item.question_id,
    question_type: item.question_type,
    question: item.question,
    answer: String(item.answer),
    hypothesis: said,
    calls: entries.filter((b) => b.call).map((b) => ({
      name: String(comp(b, 'call').name),
      args: comp(b, 'call').args,
    })),
    requests: entries.filter((b) => b.ask).length,
    input_tokens: total(paid, 'usage', 'input_tokens'),
    output_tokens: total(paid, 'usage', 'output_tokens'),
    cached_tokens: total(paid, 'usage', 'cached_tokens'),
    dollars: total(paid, 'cost', 'dollars'),
    ms,
    ...failed
      ? { error: String(comp(failed, 'content').body ?? 'failed') }
      : {},
  }
}

/** The judge's prompt for one answer: LongMemEval's own, word for word, from
 * the paper's grader (benchmarks/longmemeval-v1/grader.py `judge_prompt`). */
export let judging = (a: Answered): string => {
  let { question: q, answer, hypothesis: h } = a
  if (a.question_id.endsWith('_abs')) {
    return 'I will give you an unanswerable question, an explanation, and a response from a model. ' +
      'Please answer yes if the model correctly identifies the question as unanswerable. ' +
      'The model could say that the information is incomplete, or some other information is given ' +
      'but the asked information is not.\n\n' +
      `Question: ${q}\n\n` +
      `Explanation: ${answer}\n\n` +
      `Model Response: ${h}\n\n` +
      'Does the model correctly identify the question as unanswerable? Answer yes or no only.'
  }
  if (a.question_type == 'single-session-preference') {
    return 'I will give you a question, a rubric for desired personalized response, and a response from a model. ' +
      'Please answer yes if the response satisfies the desired response. Otherwise, answer no. ' +
      'The model does not need to reflect all the points in the rubric. The response is correct as long as ' +
      "it recalls and utilizes the user's personal information correctly.\n\n" +
      `Question: ${q}\n\n` +
      `Rubric: ${answer}\n\n` +
      `Model Response: ${h}\n\n` +
      'Is the model response correct? Answer yes or no only.'
  }
  let lead =
    'I will give you a question, a correct answer, and a response from a model. ' +
    'Please answer yes if the response contains the correct answer. Otherwise, answer no. '
  let tail = `Question: ${q}\n\n` +
    `Correct Answer: ${answer}\n\n` +
    `Model Response: ${h}\n\n` +
    'Is the model response correct? Answer yes or no only.'
  if (a.question_type == 'temporal-reasoning') {
    return lead +
      'If the response is equivalent to the correct answer or contains all the intermediate steps ' +
      'to get the correct answer, you should also answer yes. If the response only contains a subset ' +
      'of the information required by the answer, answer no. In addition, do not penalize off-by-one ' +
      'errors for the number of days. If the question asks for the number of days/weeks/months, etc., ' +
      "and the model makes off-by-one errors (e.g., predicting 19 days when the answer is 18), the model's " +
      'response is still correct.\n\n' + tail
  }
  if (a.question_type == 'knowledge-update') {
    return lead +
      'If the response contains some previous information along with an updated answer, the response ' +
      'should be considered as correct as long as the updated answer is the required answer.\n\n' +
      tail
  }
  return lead +
    'If the response is equivalent to the correct answer or contains all the intermediate steps ' +
    'to get the correct answer, you should also answer yes. If the response only contains a subset ' +
    'of the information required by the answer, answer no.\n\n' + tail
}

/** A verdict passes as the grader reads it: it begins with yes. */
/// passes('Yes.') -> true
/// passes('no') -> false
export let passes = (verdict: string): boolean =>
  verdict.trim().toLowerCase().startsWith('yes')

/** The first `few` questions of each type, in the dataset's order; all of
 * them without `few`. */
export let sample = (items: Item[], few?: number): Item[] => {
  if (!few) return items
  let seen = new Map<string, number>()
  return items.filter((item) => {
    let n = seen.get(item.question_type) ?? 0
    seen.set(item.question_type, n + 1)
    return n < few
  })
}

/** The benchmark and split a case comes from. */
export let NAME: string = 'longmemeval_s'

/** The round every recall run is written in. */
export let ROUND: string = derivedEid(`recall round ${NAME}`)

/** What a run varies: the variant (its instructions and model), the model
 * asked, the tools offered, the code's commit, and which repeat it is. */
export type Setup = {
  variant: string
  model: string
  tools: string[]
  commit?: string
  run: number
}

/** The round each question's attempt is written in, the detail behind the
 * scores: one per run of the suite's `recall` case. */
export let detail = (): Bundle => ({
  entity: { eid: ROUND },
  round: {},
  doc: { title: 'Recall: LongMemEval-S, question by question' },
})

/** A question as a trial case: what the session is asked, and the
 * benchmark's id, type and answer. */
export let caseOf = (item: Item): Bundle => ({
  entity: { eid: derivedEid(`recall case ${NAME} ${item.question_id}`) },
  case: { body: asked(item) },
  doc: { title: item.question },
  benchmark: {
    name: NAME,
    id: item.question_id,
    type: item.question_type,
    answer: String(item.answer),
  },
})

/** The eid of one setup's attempt at one question, the same each time it is
 * run again, so a run carries on where it stopped. */
export let attemptOf = (item: Item, s: Setup): string =>
  derivedEid(
    [
      'recall attempt',
      caseOf(item).entity.eid,
      s.variant,
      s.model,
      s.tools.join(','),
      s.commit ?? '',
      s.run,
    ].join('|'),
  )

/** What a session answered, as its attempt: a `writing` with its usage and
 * list price. */
export let writing = (item: Item, s: Setup, a: Answered): Bundle => ({
  entity: { eid: attemptOf(item, s) },
  writing: {
    round: ROUND,
    case: caseOf(item).entity.eid,
    variant: s.variant,
    model: s.model,
    run: s.run,
    tools: s.tools,
    ...s.commit ? { commit: s.commit } : {},
    at: new Date().toISOString(),
    ms: a.ms,
    reply: a.hypothesis,
    trace: { actions: a.calls, requests: a.requests },
  },
  usage: {
    input_tokens: a.input_tokens,
    output_tokens: a.output_tokens,
    cached_tokens: a.cached_tokens,
  },
  cost: { dollars: a.dollars, reported: true },
})

/** An attempt read back as what its session answered. */
export let answer = (item: Item, b: Bundle): Answered => {
  let w = comp(b, 'writing')
  let trace = (w.trace ?? {}) as {
    actions?: Answered['calls']
    requests?: number
  }
  let u = comp(b, 'usage')
  return {
    question_id: item.question_id,
    question_type: item.question_type,
    question: item.question,
    answer: String(item.answer),
    hypothesis: String(w.reply ?? ''),
    calls: trace.actions ?? [],
    requests: trace.requests ?? 0,
    input_tokens: Number(u.input_tokens ?? 0),
    output_tokens: Number(u.output_tokens ?? 0),
    cached_tokens: Number(u.cached_tokens ?? 0),
    dollars: Number(comp(b, 'cost').dollars ?? 0),
    ms: Number(w.ms ?? 0),
  }
}

/** A judge's verdict on an attempt, one per attempt and judging model. */
export let grade = (attempt: string, model: string, said: string): Bundle => ({
  entity: { eid: derivedEid(`recall grade ${attempt} ${model}`) },
  grade: { attempt, model, passed: passes(said), said },
})

/** A run's score on the suite's `recall` case, written on the attempt its
 * round planned (`eid`): how many of its questions the judge passed of how
 * many, by type, and what they spent together, so the suite's tally and
 * verdict count it beside the behavior cases. */
export let score = (
  eid: string,
  s: Setup,
  ran: Answered[],
  grades: Graded[],
): Bundle => {
  let t = tally(ran, grades, {})
  return {
    entity: { eid },
    writing: {
      model: s.model,
      tools: s.tools,
      ...s.commit ? { commit: s.commit } : {},
      at: new Date().toISOString(),
      ms: ran.reduce((n, a) => n + a.ms, 0),
      output: { passed: t.passed, total: t.total, by_type: t.by_type },
    },
    usage: {
      input_tokens: t.spent.input_tokens,
      output_tokens: t.spent.output_tokens,
      cached_tokens: t.spent.cached_tokens,
    },
    cost: { dollars: t.spent.dollars, reported: true },
  }
}

/** A published run of the paper's: what it spent, and the questions its
 * judge failed (./recall-paper.json). */
export type Published = {
  dollars: number
  input_tokens: number
  output_tokens: number
  requests: number
  failed: string[]
}

/** How many passed of how many, and the share. */
export type Score = { passed: number; total: number; accuracy: number }

/** A run's score beside the paper's runs on the same questions. */
export type Tally = Score & {
  by_type: Record<string, number>
  spent: {
    dollars: number
    input_tokens: number
    cached_tokens: number
    output_tokens: number
    requests: number
    tool_calls: number
    errors: number
  }
  paper: Record<
    string,
    Score & {
      by_type: Record<string, number>
      dollars: number
      missed: string[]
    }
  >
}

/** Share passed, out of one. */
let share = (passed: number, of: number) => of ? passed / of : 0

/** The score of a run beside each of the paper's on the same questions: ours
 * and theirs by type, what ours spent, and each question one of theirs
 * passed that ours failed. */
export let tally = (
  ran: Answered[],
  grades: Graded[],
  paper: Record<string, Published>,
): Tally => {
  let passed = new Map(grades.map((g) => [g.question_id, g.passed]))
  let graded = ran.filter((a) => passed.has(a.question_id))
  let score = (ok: (a: Answered) => boolean, of = graded): Score => {
    let n = of.filter(ok).length
    return { passed: n, total: of.length, accuracy: share(n, of.length) }
  }
  let ours = (a: Answered) => !!passed.get(a.question_id)
  let by = (ok: (a: Answered) => boolean) =>
    Object.fromEntries(
      TYPES.flatMap((t) => {
        let of = graded.filter((a) => a.question_type == t)
        return of.length ? [[t, score(ok, of).accuracy]] : []
      }),
    )
  let sum = (key: keyof Answered) =>
    ran.reduce((n, a) => n + (Number(a[key]) || 0), 0)
  return {
    ...score(ours),
    by_type: by(ours),
    spent: {
      dollars: sum('dollars'),
      input_tokens: sum('input_tokens'),
      cached_tokens: sum('cached_tokens'),
      output_tokens: sum('output_tokens'),
      requests: sum('requests'),
      tool_calls: ran.reduce((n, a) => n + a.calls.length, 0),
      errors: ran.filter((a) => a.error).length,
    },
    paper: Object.fromEntries(
      Object.entries(paper).map(([model, run]) => {
        let failed = new Set(run.failed)
        let theirs = (a: Answered) => !failed.has(a.question_id)
        return [model, {
          ...score(theirs),
          by_type: by(theirs),
          // Their spend on all 500, scaled to as many questions as these.
          dollars: run.dollars * graded.length / 500,
          missed: graded.filter((a) => theirs(a) && !ours(a))
            .map((a) => a.question_id),
        }]
      }),
    ),
  }
}
