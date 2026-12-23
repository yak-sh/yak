import { equal, test } from '@yaks/testing'
import { alarmKills, MARK, marked } from './alarm-logs.ts'

test('a killed alarm names only jobs still active in its own request', async () => {
  let request = (requestId: string) => ({ requestId, traceId: requestId })
  let timestamp = Date.parse('2026-11-23T17:00:58Z')
  let event = {
    timestamp,
    $metadata: request('killed'),
    $workers: {
      durableObjectId: 'store',
      outcome: 'exceededMemory',
      scriptVersion: { id: 'version' },
    },
  }
  let mark = (
    requestId: string,
    job: string,
    phase: 'start' | 'end' = 'start',
    id = job,
  ) => ({
    timestamp,
    $metadata: request(requestId),
    source: { message: MARK, job, mark: id, phase },
  })
  let answers = [[event], [
    mark('killed', 'effects'),
    mark('retry', 'versions'),
    mark('killed', 'wakes', 'end'),
    mark('killed', 'wakes'),
    mark('killed', 'effects', 'end', 'other batch'),
  ]]
  let kills = await alarmKills({
    account: 'account',
    script: 'yak',
    token: 'token',
    since: '2026-11-23T17:00:00Z',
    until: '2026-11-23T17:02:00Z',
  }, () =>
    Promise.resolve(Response.json({
      success: true,
      result: { events: { events: answers.shift() } },
    })))
  equal(kills, [{
    object: 'store',
    minute: Date.parse('2026-11-23T17:00:00Z'),
    version: 'version',
    status: 'exceededMemory',
    jobs: ['effects'],
    trace: 'killed',
  }])
})

test('both marks of a job say what it ran for, even when it fails', async () => {
  let said: unknown[] = []
  let failed = await marked(
    'remake',
    () => Promise.reject(new Error('no')),
    ({ mark: _, ...rest }) => said.push(rest),
    { row: 'r', app: 'a' },
  ).catch((e) => e.message)
  equal(failed, 'no')
  let mark = { message: MARK, job: 'remake', row: 'r', app: 'a' }
  equal(said, [{ ...mark, phase: 'start' }, { ...mark, phase: 'end' }])
})
