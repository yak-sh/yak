// A connector call can return a running task without stopping its work.
import { clock, equal, ok, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import type { Reply } from '@yaks/model'
import { statusOf } from '@yaks/session'
import { preparedPlatform as platform } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { calls } from '../../packages/operator/testing-kernel.ts'
import { historyIn } from '@yaks/operator/operator-host'
import { calledOf } from '@yaks/operator/operator-calling'
import { entry } from './defects-runtime.ts'

let operatorService = await hostedOperatorService()

let fixture = async (name: string) => {
  let time = clock(Date.now()), errors: Bundle[] = []
  let p = platform(name, {
    CLOCK: time,
    ERRORS: {
      send: (rows) => {
        errors.push(...rows.filter((row) => row.error))
        return Promise.resolve()
      },
    },
  })
  let person = mint()
  let space = await p.dir.mint(person, name, name, {
    'x-yak-person': person,
    'x-yak-role': 'owner',
  })
  let began = Promise.withResolvers<void>()
  let reply = Promise.withResolvers<Reply>()
  let service = operatorService(p.env, { person, space, role: 'owner' }, {
    directory: () => p.dir,
    ...operatorModel(() => {
      began.resolve()
      return reply.promise
    }),
  })
  let at = (await p.dir.at(space))!
  // The directory's own alarm stays armed on this clock.
  await p.settled()
  let idle = time.pending()
  let who = { person, role: 'owner' as const }
  let run = (say: string) =>
    entry(
      p.env,
      'Builder fetch',
      () => calls(service.binding, at, who, 'operator_chat', { say }),
      new Request('https://builder/api/apply', { method: 'POST' }),
    )
  let read = (task: string) =>
    historyIn(service.store, { person, space }, { task })
  let finish = () =>
    reply.resolve({
      id: mint(),
      model: 'test-model',
      items: [{ kind: 'assistant', text: 'Finished the work.' }],
      cost: 0.001,
    })
  return { time, idle, errors, began, service, run, read, finish }
}

type Run = Record<'task' | 'session' | 'text' | 'status', string> & {
  cost: number
}
let ran = async (response: Response) => calledOf(await response.json()) as Run

let slow = await fixture('operator-slow-run')
let answered = false
let pending = slow.run('Do the work.')
  .then((response) => (answered = true, response))
await slow.began.promise
test('a long connector run answers with its task while work continues and its final reply remains readable', async () => {
  try {
    await slow.time.advance(24_999)
    equal(answered, false)
    await slow.time.advance(1)
    await slow.time.advance(0)
    equal(answered, true)
    let response = await pending
    equal(response.status, 200)
    let progress = await ran(response)
    equal(progress.status, 'running')
    equal(progress.cost, 0)
    ok(progress.text.includes('operator_read'))
    ok(progress.text.includes(progress.task))
    ok(!progress.text.includes('ended without an answer'))
    await slow.time.advance(60_000)
    equal(slow.errors, [])
    slow.finish()
    await slow.service.drain()
    let read = await slow.read(progress.task)
    equal(read.sessions![0].entity.eid, progress.session)
    equal(statusOf(read.entries!), 'settled')
    ok(
      read.entries!.some((row: Bundle) =>
        row.output &&
        (row.content as { body?: string })?.body == 'Finished the work.'
      ),
    )
  } finally {
    slow.finish()
    await pending
    await slow.service.drain()
  }
})

let quick = await fixture('operator-quick-run')
quick.finish()
let response = await quick.run('Do the work.')
let result = await ran(response)
test('a quick connector run still returns its final reply and cancels its response timer', async () => {
  equal(result.text, 'Finished the work.')
  equal(result.status, 'settled')
  equal(result.cost, 0.001)
  equal(quick.time.pending(), quick.idle)
  await quick.time.advance(60_000)
  equal(quick.errors, [])
})
