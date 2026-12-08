// The recall case run end to end on a round, with a stand-in model: each
// question answered and graded, and the score written on the round's
// attempt, where the tally's verdict reads it.
import { equal, test } from '@yaks/testing'
import { compose } from '@yaks/cli/host'
import * as fs from '@yaks/file/io'
import type { Bundle, Comp } from '@yaks/graph'
import type { Model } from '@yaks/model'
import { gather, load } from './round.ts'
import type { Item } from './recall.ts'
import { recall } from './recall-run.ts'
import suite from './suites/standing.json' with { type: 'json' }
import { verdictTally } from './verdict.ts'

let item = (id: string, type: string): Item => ({
  question_id: id,
  question_type: type,
  question: `How many bikes in ${id}?`,
  question_date: '2023/05/30 (Tue) 23:40',
  answer: 3,
  haystack_dates: ['2023/05/20 (Sat) 02:21'],
  haystack_sessions: [[{ role: 'user', content: 'I have three bikes.' }]],
})

// Answers "three" under the recall case's instructions when the question is
// its user's own, as a persona that weighs who asks would; as the judge,
// passes only the answers to `q1`, or every answer the `next` variant gave.
let standin: Model = (req) => {
  let theirs = JSON.stringify(req.items).includes('From User')
  let text = req.instructions?.includes('Use search, graph_query')
    ? !theirs
      ? 'not for an unknown sender'
      : req.instructions.includes('Be next.')
      ? 'three!'
      : 'three'
    : JSON.stringify(req.items).includes('three!') ||
        JSON.stringify(req.items).includes('in q1?')
    ? 'yes'
    : 'no'
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: req.model,
    items: [{ kind: 'assistant', text }],
    usage: { input_tokens: 10, output_tokens: 1 },
  })
}

test("a round's recall attempts are scored and counted in its verdict", async () => {
  let dir = await fs.makeTempDir()
  let dataset = `${dir}/longmemeval.json`
  await fs.writeTextFile(
    dataset,
    JSON.stringify([
      item('q1', 'multi-session'),
      item('q2', 'multi-session'),
      item('q3', 'knowledge-update'),
    ]),
  )
  let host = await compose(
    {
      db: ':memory:',
      plugins: [
        '@yaks/kernel',
        '@yaks/provenance',
        '@yaks/id',
        '@yaks/key',
        '@yaks/alias',
        '@yaks/doc',
        '@yaks/session',
        '@yaks/model',
        '@yaks/persona',
        '@yaks/harness',
        '@yaks/trial',
      ],
    },
    ['graph'],
    undefined,
    { process: false },
  )
  try {
    let recallCase = suite.cases.find((c) => c.key == 'recall')!
    let { round } = await load(host.graph, {
      key: 'r',
      title: 'R',
      skill: 'standing',
      output: ['behavior'],
      behavior: true,
      using: { provider: 'standin', model: 'm' },
      bar: { against: 'now', drop: 0.1, rise: 0.2 },
      variants: [
        { key: 'now', title: 'Now', body: '' },
        { key: 'next', title: 'Next', body: 'Be next.' },
      ],
      cases: [{
        key: 'recall',
        title: 'Recall',
        body: recallCase.body,
        benchmark: { name: 'longmemeval_s', few: 1 },
      }],
      plan: { variants: ['now', 'next'], cases: ['recall'], personas: [false] },
    })
    let scored = await recall(host, round, {
      dataset,
      judging: 'standin',
      providers: { standin: standin },
    })
    equal(
      scored.map((s) => [s.variant, s.passed, s.total, s.left]),
      [['now', 1, 2, 0], ['next', 2, 2, 0]],
    )
    let all = await gather(host.graph, round)
    let attempts = all.filter((b) => b.writing)
    equal(
      attempts.map((b) => [
        (b.writing as Comp).output,
        (b.usage as Comp).input_tokens,
      ]).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1),
      [
        [{
          passed: 1,
          total: 2,
          by_type: { 'multi-session': 1, 'knowledge-update': 0 },
        }, 20],
        [{
          passed: 2,
          total: 2,
          by_type: { 'multi-session': 1, 'knowledge-update': 1 },
        }, 20],
      ],
    )
    let head = all.find((b) => b.entity.eid == round)!
    let title = (e: string) =>
      String((all.find((b) => b.entity.eid == e)?.doc as Bundle)?.title ?? e)
    equal(
      verdictTally(head, all, title).split('\n')[1],
      "Next — passes can't tell: 2/2 against 1/2, difference -27% to 91%; about 5 attempts each would tell",
    )
    equal(await recall(host, round, { dataset }), [], 'nothing is owed again')
  } finally {
    await host.close()
    await fs.remove(dir, { recursive: true })
  }
})
