// The watchdog ping (watchdog.ts): when a unit asks for it, and a failing ping
// told once.
import { equal, test } from '@yaks/testing'
import { forget, pulse, stalled } from './pulse.ts'
import { watchdog } from './watchdog.ts'

// Starts a watchdog over `env`, with pings answering `answers` in turn, and
// stops it once each has been asked. Says how many pings and what was told.
let run = (
  env: Record<string, string>,
  ...answers: boolean[]
) => runStalled(env, () => [], ...answers)

let runStalled = async (
  env: Record<string, string>,
  late: () => string[],
  ...answers: boolean[]
) => {
  let pings = 0, told: string[] = []
  let asked = Promise.withResolvers<void>()
  let stop = watchdog(
    (name) => env[name],
    () => {
      let ok = answers[pings++] ?? true
      if (pings == answers.length) asked.resolve()
      return Promise.resolve(ok)
    },
    (e) => told.push((e as Error).message),
    late,
  )
  if (answers.length) await asked.promise
  stop()
  await Promise.resolve()
  return { pings: Math.min(pings, answers.length), told }
}

let unit = { WATCHDOG_USEC: '3000', NOTIFY_SOCKET: '/run/notify' }

test('a unit with a watchdog is pinged at once and again', async () => {
  equal(await run(unit, true, true), { pings: 2, told: [] })
})

test('without a watchdog or a socket, nothing pings', async () => {
  equal(await run({}), { pings: 0, told: [] })
  equal(await run({ WATCHDOG_USEC: '3000' }), { pings: 0, told: [] })
})

test('a ping systemd refuses is told once', async () => {
  equal(await run(unit, false, false, true), {
    pings: 3,
    told: ['systemd-notify did not take a watchdog ping'],
  })
})

test('a loop that stopped turning stops the pings, told once', async () => {
  let looks = 0
  // Stalled for the first two looks, turning again after.
  let late = () => looks++ < 2 ? ['the pool'] : []
  equal(await runStalled(unit, late, true), {
    pings: 1,
    told: [
      'the pool stopped turning: the watchdog stops pinging, so systemd restarts this process',
    ],
  })
})

test('the watchdog takes one live snapshot when a loop stalls', async () => {
  forget()
  let at = 0, snapshots = 0, step = 'reading the effect queue'
  let beat = pulse('the pool', 100, () => at, () => {
    snapshots++
    return step
  })
  try {
    beat()
    step = 'writing effect claims'
    let looks = 0
    let outcome = await runStalled(unit, () => {
      at = ++looks < 3 ? 101 : 0
      return stalled(at)
    }, true)
    equal(snapshots, 1)
    equal(outcome, {
      pings: 1,
      told: [
        'the pool stopped turning: the watchdog stops pinging, so systemd restarts this process\n' +
        'the pool: writing effect claims',
      ],
    })
  } finally {
    forget()
  }
})

test('a loop is stalled once it goes its bound without a beat', () => {
  forget()
  let at = 0
  let beat = pulse('the pool', 100, () => at)
  equal(stalled(50), [])
  beat()
  equal(stalled(100), [])
  equal(stalled(101), ['the pool'])
  at = 200
  beat()
  equal(stalled(250), [])
  forget()
})
