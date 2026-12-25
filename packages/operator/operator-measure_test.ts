import { equal, ok, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { recordTurns, turnsEnded } from './operator-measure.ts'
import type { Part, Turn } from './operator-timing.ts'

let queue = () => {
  let sent: Bundle[][] = []
  let send = (rows: Bundle[]) => Promise.resolve(void sent.push(rows))
  return { sent, env: { ERRORS: { send } } }
}
let turnsOf = (n: number): Turn[] =>
  Array.from({ length: n }, () => ({ turn: mint(), space: mint() }))
let at = Date.parse('2026-12-25T16:34:19Z')
let measured = (turns: Turn[], ...parts: Part[]): [Turn, Part[]][] =>
  turns.map((turn) => [turn, parts])

test('a slow step serving five turns is sent once, its slowness one occurrence', () => {
  let { sent, env } = queue()
  recordTurns(
    env,
    measured(turnsOf(5), { phase: 'context', at, ms: 6768, key: 'context|a' }),
  )
  equal(sent.length, 1)
  equal(sent[0].filter((row) => row.turn_part).length, 5)
  equal(sent[0].filter((row) => row.error).length, 1)
})

test('turns that end together are sent once, without one whose start is unknown', () => {
  let { sent, env } = queue()
  let [a, b, c] = turnsOf(3)
  turnsEnded(env, [[a, at], [b, NaN], [c, at - 5]], at + 10)
  equal(
    sent.map((rows) => rows.map((row) => (row.turn_part as Part).ms)),
    [[10, 15]],
  )
})

test('parts past what one queue message holds go in several, none lost', () => {
  let count = (rows: Bundle[][]) =>
    new Set(rows.flat().map((row) => row.entity.eid)).size
  let many = queue()
  recordTurns(many.env, measured(turnsOf(130), { phase: 'model', at, ms: 1 }))
  equal(many.sent.map((rows) => rows.length), [100, 30])
  equal(count(many.sent), 130)
  let big = queue()
  recordTurns(
    big.env,
    measured(turnsOf(5), {
      phase: 'model',
      at,
      ms: 1,
      stages: 'x'.repeat(50_000),
    }),
  )
  ok(big.sent.every((rows) => JSON.stringify(rows).length <= 120_000))
  equal(count(big.sent), 5)
})
