import { equal, test } from '@yaks/testing'
import { burn, letter } from './burn.ts'

let now = Date.parse('2026-12-27T18:00:00Z')
let task = (eid: string, created: string, rest: object = {}) => ({
  entity: { eid },
  created: { at: created },
  ...rest,
})

test('a day ends when it does in the zone named', () => {
  // 03:00Z on the 27th is still the 26th in Detroit.
  let rows = [task('a', '2026-12-27T03:00:00Z')]
  equal(burn(rows, now, { days: 2 }).plot.bars[0].values, [0, 1])
  equal(
    burn(rows, now, { days: 2, zone: 'America/Detroit' }).plot.bars[0].values,
    [1, 0],
  )
})

test("the open line is each day's end, back from what is open now", () => {
  let { plot } = burn(
    [
      task('old', '2026-11-01T12:00:00Z'),
      task('a', '2026-12-25T12:00:00Z', {
        completed: { at: '2026-12-26T12:00:00Z' },
      }),
      task('b', '2026-12-26T12:00:00Z', {
        cancelled: { at: '2026-12-27T12:00:00Z' },
      }),
      task('c', '2026-12-27T12:00:00Z'),
    ],
    now,
    { days: 3 },
  )
  equal(plot.bars.map((s) => s.values), [[1, 1, 1], [0, 1, 0], [0, 0, 1]])
  equal(plot.line?.values, [2, 2, 2])
  equal(plot.unfinished, true)
})

test("a person's own tasks and decisions are said apart, and proposals left out", () => {
  let made = burn(
    [
      task('theirs', '2026-12-26T12:00:00Z'),
      task('ask', '2026-12-26T12:00:00Z', {
        filed: { assignee: 'jeff' },
        decision: { question: 'Which?' },
      }),
      task('chore', '2026-12-20T12:00:00Z', { filed: { assignee: 'jeff' } }),
      task('did', '2026-12-20T12:00:00Z', {
        filed: { assignee: 'jeff' },
        completed: { at: '2026-12-27T12:00:00Z' },
      }),
      task('idea', '2026-12-26T12:00:00Z', { proposed: {} }),
      task('taken', '2026-12-26T12:00:00Z', {
        proposed: {},
        decided: { verdict: 'approved' },
      }),
    ],
    now,
    { days: 2, person: 'jeff' },
  )
  equal(made.plot.bars[0].values, [2, 0])
  equal(made.plot.line?.values, [2, 2])
  equal(made.proposals, 1)
  equal(
    made.own,
    '2 waiting (1 decisions, 1 tasks); yesterday 1 new and 0 finished; today so far 0 new and 1 finished.',
  )
  let text = letter(made, 'https://c.test/chart.png', 'Jeff')
  equal(text.startsWith('![Tasks filed'), true)
  equal(
    text.includes('(https://c.test/chart.png?t=Tasks&d=2026-12-26&u=1&s='),
    true,
  )
  equal(text.includes('1 proposals nobody has accepted'), true)
  equal(text.includes('Assigned to Jeff, counted apart: 2 waiting'), true)
})
