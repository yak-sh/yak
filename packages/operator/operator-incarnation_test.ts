// When an incarnation of a space's Operator takes up the work it owes.
import { RETRY } from '@yaks/durable-object/alarm'
import { equal, test } from '@yaks/testing'
import {
  alarmed,
  followed,
  incarnation,
  OWED,
  standing,
} from './operator-incarnation.ts'

let owing = (stands = true) => {
  let held: Promise<unknown>[] = []
  let ran = 0
  let life = incarnation({
    stands: () => Promise.resolve(stands),
    hold: (work) => void held.push(work),
    report: (e) => {
      throw e
    },
  })
  life.owe(() => void ran++)
  let settled = async () => {
    for (let i = 0; i < held.length; i++) await held[i]
    return ran
  }
  let wake = () => {
    let leave = life.enter(true)
    let answer = life.wake(() => Promise.resolve())
    leave()
    return answer.status
  }
  return { life, settled, wake }
}

test('wakes that arrive together take up owed work once', async () => {
  let o = owing()
  equal([o.wake(), o.wake(), await o.settled()], [204, 204, 1])
})

test('a wake beside an answer under way leaves the work to the wake behind it', async () => {
  let o = owing()
  let answered = o.life.enter(false)
  o.wake()
  equal([await o.settled(), o.life.owes()], [0, true])
  answered()
  o.wake()
  equal(await o.settled(), 1)
})

test('a wake starts nothing the Operator of a space gone owes', async () => {
  let o = owing(false)
  o.wake()
  equal(await o.settled(), 0)
})

test('a write on an object still answering arms a slice on and runs on the wake', async () => {
  let o = owing()
  o.life.forget()
  let armed: number[] = [], driven = 0
  let nudge = (working: boolean) =>
    o.life.nudge({
      working,
      drive: () => void driven++,
      arm: (at) => armed.push(at),
      slice: 10,
      now: () => 100,
    })
  let answered = o.life.enter(false)
  nudge(false)
  equal([armed, driven, o.life.owes()], [[110], 0, true])
  nudge(true)
  answered()
  o.wake()
  await o.settled()
  equal([armed, driven], [[110, 100], 2])
})

let alarm = async (
  { name, kept, space, fails, revived }: {
    name?: string
    kept?: string
    space?: { trashed?: boolean } | null
    fails?: boolean
    revived?: boolean
  },
) => {
  let did: unknown[] = [], revivals = 0
  await alarmed({
    revivals: () => revivals,
    stands: () =>
      standing({
        name,
        kept: () => (did.push('opened'), Promise.resolve(kept)),
        at: () => {
          if (revived) revivals++
          return fails
            ? Promise.reject(new Error('Durable Object is overloaded'))
            : Promise.resolve(space)
        },
        arm: (at) => did.push(at),
        report: () => {},
        now: () => 1000,
      }),
    ring: () => Promise.resolve(void did.push('rang')),
    clear: () => did.push('cleared'),
  })
  return did
}

test('an alarm rings while its space stands and is dropped once it is gone', async () => {
  equal([
    await alarm({ name: 'sp', space: {} }),
    await alarm({ name: 'sp', space: null }),
    await alarm({ kept: 'sp', space: { trashed: true } }),
    await alarm({ name: 'sp', space: null, revived: true }),
  ], [['rang'], ['cleared'], ['opened', 'cleared'], []])
})

test('a directory failure leaves a delayed alarm', async () => {
  equal(await alarm({ name: 'sp', fails: true }), [1000 + RETRY])
})

test('an answer that owes work wakes its object once it is had', async () => {
  let wakes = async (init: ResponseInit, body: BodyInit | null = 'ok') => {
    let woke = 0
    let had = await followed(new Response(body, init), () => woke++)
    let before = woke
    await had.body?.cancel()
    return [before, woke]
  }
  let headers = { [OWED]: '1' }
  equal([
    await wakes({}),
    await wakes({ headers }),
    await wakes({
      headers: { ...headers, 'content-type': 'text/event-stream' },
    }),
    await wakes({ headers, status: 204 }, null),
  ], [[0, 0], [1, 1], [1, 1], [1, 1]])
})
