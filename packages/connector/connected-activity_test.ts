import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import {
  type Activity,
  activity,
  ACTIVITY_AGE,
  ACTIVITY_BYTES,
  answerActivity,
  binding,
  operatorLink,
  RUNNING_AGE,
  stepOutcome,
} from './connected-activity.ts'
import { activityWire } from './connected-activity-wire.ts'

let person = mint()
let connection = mint()
let session = mint()
let tool = {
  name: 'app_files',
  title: 'Read or write app files',
  step: { doing: 'Reading %{path}', done: 'Read %{path}' },
}

test('conversation bindings are scoped and expose neither the reference nor the transport', () => {
  let ref = 'secret-opaque-value'
  let chosen = binding(person, connection, ref, session)
  equal(chosen, binding(person, connection, ref, mint()))
  equal(chosen.kind, 'conversation')
  equal(chosen.group.includes(ref), false)
  equal(chosen.group == binding(person, mint(), ref, session).group, false)
  equal(chosen.group == binding(mint(), connection, ref, session).group, false)
  equal(
    binding(person, connection, 'https://example.com/thread', session).kind,
    'session',
  )
  equal(binding(person, connection, undefined).kind, 'unavailable')
})

test('the Wire retains bounded completions, handles reordered starts, and clears on erasure', async () => {
  let data = new Map<string, unknown>()
  let keys = {
    get: <T>(key: string) => Promise.resolve(data.get(key) as T | undefined),
    put: (key: string, value: unknown) =>
      Promise.resolve(void data.set(key, value)),
    delete: (key: string) => Promise.resolve(data.delete(key)),
  }
  let now = Date.now()
  let clock = { arm: () => Promise.resolve() }
  let wire = activityWire(keys, clock, () => now)
  let start = activity(
    mint(),
    now,
    '名'.repeat(120),
    binding(person, connection, null, session),
    tool,
    {
      path: 'secret-path',
    },
  )
  let ended: Activity = {
    ...start,
    ended: now + 1,
    outcome: 'Finished',
    operator: operatorLink(mint(), mint()),
  }
  await wire.start(start)
  equal(data.size, 0)
  equal(stepOutcome((await wire.snapshot())[0], now), 'Running')
  equal(stepOutcome(start, now + RUNNING_AGE), 'Outcome unavailable')
  await wire.finish(ended)
  let reopened = activityWire(keys, clock, () => now)
  await reopened.start(start)
  let [step] = await reopened.snapshot()
  equal(step.outcome, 'Finished')
  equal(JSON.stringify(step).includes('secret-path'), false)
  equal(
    new TextEncoder().encode(JSON.stringify(step)).length <= ACTIVITY_BYTES,
    true,
  )
  now += ACTIVITY_AGE
  equal(await reopened.expire(), null)
  equal(data.size, 0)
  let late = { ...ended, at: now, ended: now + 1 }
  await reopened.erase()
  wire = activityWire(keys, clock, () => now)
  await wire.finish(late)
  equal(await wire.snapshot(), [])
})

test('only result counts enter a graph query summary', () => {
  equal(
    answerActivity('graph_query', [{
      entity: { eid: mint() },
      doc: { body: 'private' },
    }]),
    '1 row returned',
  )
  equal(
    answerActivity('graph_query', [{
      entity: { eid: mint() },
      output: { value: { count: 3 } },
    }]),
    '3 matched',
  )
})
