// Outside services' failures from several processes, as intake and grouping
// meet them: counted each time, and one bug once an outage lasts.
import { equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Observation } from '@yaks/outside'
import { fixture } from './fixture_test.ts'
import { groupAll } from './group.ts'
import { ingest } from './intake.ts'
import { comp } from './model.ts'
import { health } from './outside.ts'

let start = Date.now() - 3 * 3_600_000
let MINUTE = 60_000
let named = (minute: number, scope?: string) => ({
  service: 'dns',
  operation: 'lookup',
  ...scope ? { scope } : {},
  reportAfter: 10 * MINUTE,
  at: start + minute * MINUTE,
})
let failed = (minute: number, scope?: string): Observation => ({
  kind: 'attempt-failed',
  attempt: 1,
  transient: true,
  ...named(minute, scope),
})
let answered = (minute: number): Observation => ({
  kind: 'answered',
  ...named(minute),
})
// Each observation from a process of its own, unless `watch` is shared.
let sent = (event: Observation, watch = health()) => watch(event, {})
let take = async (g: ReturnType<typeof fixture>, rows: Bundle[]) => {
  await ingest(g, rows)
  await groupAll(g, rows.filter((r) => r.error).map((r) => r.entity.eid))
}
let met = async (...batches: Bundle[][]) => {
  let g = fixture()
  for (let rows of batches) await take(g, rows)
  return g
}
let hits = async (g: ReturnType<typeof fixture>) =>
  (await g.read('.bug *')).map((b) => comp(b, 'bug').hits)
let warnings = async (g: ReturnType<typeof fixture>) =>
  (await g.read('.error.level=warning')).length

test('an outage opens one bug at the failure that finds it lasted, and later ones join', async () => {
  let g = await met(...[0, 4, 9].map((m) => sent(failed(m))))
  equal([await hits(g), await warnings(g)], [[], 3])
  await take(g, sent(failed(10)))
  await take(g, sent(failed(11)))
  equal([await hits(g), await warnings(g)], [[2], 5])
})
test('an answer between failures, even one that arrives late, keeps them warnings', async () => {
  let g = await met(
    sent(failed(0)),
    sent(failed(9)),
    sent(answered(5)),
    sent(failed(12)),
  )
  equal(await hits(g), [])
})
test('an old answer arriving last does not undo a newer one', async () => {
  let g = await met(
    sent(failed(2)),
    sent(answered(6)),
    sent(failed(7)),
    sent(answered(1)),
    sent(failed(13)),
  )
  equal(await hits(g), [])
})
test('a failure delivered again counts once', async () => {
  let last = sent(failed(10))
  let g = await met(sent(failed(0)), last, last)
  equal([await hits(g), await warnings(g)], [[1], 2])
})
test('an answer ends the outage and not its bug, and the next outage starts over', async () => {
  let g = await met(
    sent(failed(0)),
    sent(failed(10)),
    sent(answered(11)),
    sent(failed(20)),
    sent(failed(22)),
  )
  equal(await hits(g), [1])
  equal(comp((await g.read('.bug *'))[0], 'bug').status, 'open')
  await take(g, sent(failed(31)))
  equal(await hits(g), [2])
})
test('scopes fail apart', async () => {
  equal(await hits(await met(sent(failed(0, 'a')), sent(failed(10, 'b')))), [])
})
test('an answer a process held back is allowed for', async () => {
  let watch = health()
  let first = sent(answered(0), watch), second = sent(answered(0.9), watch)
  equal(second, [])
  let g = await met(first, sent(failed(0.5)), sent(failed(10.6)))
  equal(await hits(g), [])
})
test('a healthy stream of calls sends one row a beat', () => {
  let watch = health(), rows = 0
  for (let i = 0; i < 1000; i++) rows += sent(answered(i / 100), watch).length
  equal(rows, 10)
})
test('a failure that is not transient is left to its catch', () => {
  equal(sent({ ...failed(0), transient: false } as Observation), [])
})
test('what is sent names the operation', () => {
  let [row, service] = sent(failed(0))
  equal(comp(row, 'unanswered').outside, service.entity.eid)
  ok(!row.exception)
})
test('a failure keeps the status and request id its service gave', () => {
  let [row] = sent(
    { ...failed(0), status: 503, request: 'req_01234567' } as Observation,
  )
  let tags = comp(row, 'error').tags as Record<string, unknown>
  equal([tags.status, tags.upstream_request], [503, 'req_01234567'])
})
