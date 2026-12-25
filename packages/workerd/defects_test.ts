// A service that did not answer for now is answered 503, not 500: its caller asks again.
import { clock, equal, ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { call, type Operation } from '@yaks/outside'
import { caught, observed, responding, within } from './defects.ts'

test('a service that did not answer for now answers 503, so its caller asks again', async () => {
  let busy = Object.assign(new Error('The phone company is slow.'), {
    name: 'Busy',
  })
  let answer = await responding(() => Promise.reject(busy), {})
  equal(answer.status, 503)
})

let outside: Operation = {
  service: 'dns',
  name: 'lookup',
  transient: (failure) => failure.error instanceof TypeError,
}
let asking = (
  answer: () => Promise<unknown>,
  send = () => Promise.resolve(),
) => {
  let queued: Bundle[][] = [], retained: Promise<void>[] = []
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => {
        queued.push(rows)
        return send()
      },
    },
  }
  let done = within(
    env,
    {},
    () =>
      call(outside, answer, { observe: observed }).catch((error) => {
        caught(error, {})
        return 'fallback'
      }),
    clock(),
    { retain: (work) => void retained.push(work) },
  )
  return { queued, retained, done }
}

test('a transient outside failure is counted once, though its caller reports it too', async () => {
  let { queued, done } = asking(() => Promise.reject(new TypeError('reset')))
  equal(await done, 'fallback')
  equal(queued.flat().filter((row) => row.error).length, 1)
  ok(queued.flat().some((row) => row.unanswered))
})
test('a permanent outside failure is reported at once', async () => {
  let { queued, done } = asking(() => Promise.reject(new RangeError('no')))
  await done
  equal(
    queued.flat().map((row) => (row.error as { level: string }).level),
    ['error'],
  )
})
test('an answer never waits for its health to be sent', async () => {
  let stuck = asking(() => Promise.resolve('ok'), () => new Promise(() => {}))
  equal(await stuck.done, 'ok')
  equal([stuck.queued.length, stuck.retained.length], [1, 1])
})
