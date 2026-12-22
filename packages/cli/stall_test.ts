// The stall watch (stall.ts) over ticks: which held main threads it reports.
import { equal, ok, test } from '@yaks/testing'
import { how, since, type Spent, stalls } from './stall.ts'

// Each step is a tick `<ms> <cpu> <wait>` after the one before, with what the
// thread spent between them (in s), or `<ms>` where the platform does not
// say. Says what was reported and what was noted.
let ticks = (...steps: string[]) => {
  let clock = 0, spent: Spent | undefined = { cpu: 0, wait: 0 }
  let said: string[] = [], fire = () => {}
  stalls({
    report: (e) =>
      said.push(`${e.name}: ${e.message} (${(e.cause as Error).message})`),
    note: (line) => said.push(`note: ${line}`),
    now: () => clock,
    read: () => spent,
    tick: (fn) => {
      fire = fn
      return () => {}
    },
  })
  for (let step of steps) {
    let [ms, cpu, wait] = step.split(' ').map(Number)
    clock += ms
    spent = wait == null ? undefined : {
      cpu: (spent?.cpu ?? 0) + cpu * 1000,
      wait: (spent?.wait ?? 0) + wait * 1000,
    }
    fire()
  }
  return said
}

test('a main thread held by its own work or a blocking call is reported', () => {
  equal(ticks('1000 0 0', '1003 0.1 0.1', '5900 0.2 0.1'), [])
  equal(ticks('1000 0 0', '6800 5.5 0.2'), [
    'Stalled: the main thread was held 5.8 s (in 6.8 s the main thread ran ' +
    '5.5 s on a CPU, waited 0.2 s for one and was off one 1.1 s)',
  ])
  equal(ticks('7000'), [
    'Stalled: the main thread was held 6.0 s (the platform does not say how ' +
    'the main thread spent 7.0 s)',
  ])
})

test('a main thread the box kept waiting for a CPU is a line, not a report', () => {
  equal(ticks('7000 1 5'), [
    'note: the main thread was held 6.0 s, by the box: in 7.0 s the main ' +
    'thread ran 1.0 s on a CPU, waited 5.0 s for one and was off one 1.0 s',
  ])
})

test('a held report carries stacks sampled during the gap', async () => {
  let at = 0, fire = () => {}
  let reported = Promise.withResolvers<Error>()
  stalls({
    now: () => at,
    read: () => undefined,
    tick: (fn) => {
      fire = fn
      return () => {}
    },
    sample: (ms, held) => {
      equal([ms, held], [7000, true])
      return Promise.resolve('at serialize (web.ts:10:3)')
    },
    report: reported.resolve,
  })
  at = 7000
  fire()
  let error = await reported.promise
  ok((error.cause as Error).message.includes('at serialize (web.ts:10:3)'))
})

test('a wait is told with the turns it was spread over', () => {
  let spent = since(
    { cpu: 100, wait: 200, turns: 1000 },
    { cpu: 700, wait: 5600, turns: 99_000 },
  )
  equal(
    how('a read worker', 10_000, spent),
    'in 10.0 s a read worker ran 0.6 s on a CPU, waited 5.4 s for one over ' +
      '98000 turns and was off one 4.0 s',
  )
})
