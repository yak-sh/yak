// The watchdog ping (watchdog.ts): when a unit asks for it, and a failing ping
// told once.
import { equal, test } from '@yaks/testing'
import { watchdog } from './watchdog.ts'

// Starts a watchdog over `env`, with pings answering `answers` in turn, and
// stops it once each has been asked. Says how many pings and what was told.
let run = async (env: Record<string, string>, ...answers: boolean[]) => {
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
