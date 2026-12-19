// A phone provider slow to answer is reported only once it stays slow for
// SLOW, as one bug, and an answer ends its run (phone-slow.ts).
import { equal, test } from '@yaks/testing'
import { Unsent } from '@yaks/host/senders'
import { fresh } from './probe.ts'
import { within } from '@yaks/workerd/defects'
import { noted, SLOW, tally } from './phone-slow.ts'
import type { Env } from './env.ts'

let env!: Env
let k = await fresh({}, (e) => {
  env = e
})
let now = Date.now()
let slow = new Unsent('voip.ms is slow to answer getSubAccounts right now')
let minutes = (n: number) => void (now += n * 60_000)
// Each note in an invocation of its own, as each pass and call is.
let note = (via: string, error?: Unsent) =>
  within(env, {}, () => noted(env, via, error, now))
let told = async (via: string) => {
  await k.flushReports()
  return k.reported.filter((r) =>
    JSON.stringify(r).includes(`${via} slow for `) && 'error' in r
  ).length
}

let hours = SLOW / 3_600_000
// A slow note each hour, as the upkeep makes them, `n` times.
let hourly = async (via: string, n: number) => {
  for (let i = 0; i < n; i++) {
    minutes(60)
    await note(via, slow)
  }
}

test('a provider slow for SLOW is reported once, and not before', async () => {
  await note('slowpoke', slow)
  await hourly('slowpoke', hours - 1)
  equal(await told('slowpoke'), 0)
  await hourly('slowpoke', 2)
  equal(await told('slowpoke'), 1)
})

test('an answer ends the run, so slowness after it starts the hour again', async () => {
  await note('flaky', slow)
  minutes(50)
  await note('flaky')
  minutes(20)
  await note('flaky', slow)
  equal(await told('flaky'), 0)
})

test('a pass is slow only where its provider answered none of it', async () => {
  let met = tally()
  met.slow('mixed', slow)
  met.answered('mixed')
  met.slow('mixed', slow)
  met.slow('down', slow)
  await within(env, {}, () => met.settle(env, now))
  for (let i = 0; i < hours; i++) {
    minutes(60)
    let again = tally()
    again.slow('mixed', slow)
    again.slow('down', slow)
    await within(env, {}, () => again.settle(env, now))
  }
  equal([await told('mixed'), await told('down')], [0, 1])
})

test('a callback the provider was too slow to fill in is answered 503 for it to call again, reporting nothing', async () => {
  let { slowly } = await import('./number-door.ts')
  let answer = await within(
    env,
    {},
    () => slowly(env, 'laggard', () => Promise.reject(slow)),
  )
  equal(answer.status, 503)
  equal(await told('laggard'), 0)
  let ok = await slowly(
    env,
    'laggard',
    () => Promise.resolve(new Response('ok')),
  )
  equal(await ok.text(), 'ok')
})
