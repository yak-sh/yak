import { equal, test, throws } from '@yaks/testing'
import { asker } from '@yaks/graph/asker'
import { timedFirst } from './first_write.ts'

// What a first write of `ms` reports, begun 3 s into its process.
let told = (ms: number, write: () => unknown) => {
  let errors: Error[] = [], at = [3000, 3000 + ms]
  let spent = [{ cpu: 0, wait: 0 }, { cpu: 1000, wait: 500 }]
  let run = timedFirst(write, (e) => errors.push(e), {
    now: () => at.shift()!,
    read: () => spent.shift(),
  })
  return { run, errors }
}

test('a slow first write says what it waited for, and a quick one says nothing', async () => {
  let write = () => {
    asker()?.locked?.(16_000)
    return 'done'
  }
  let quick = told(4999, write)
  equal(await quick.run, 'done')
  equal(quick.errors, [])

  let slow = told(18_000, write)
  equal(await slow.run, 'done')
  let [error] = slow.errors
  equal([error.name, error.message, (error.cause as Error).message], [
    'SlowFirstWrite',
    "the process's first write took 18.0 s",
    'it waited 16.0 s for the write lock; in 18.0 s its thread ran 1.0 s on ' +
    'a CPU, waited 0.5 s for one and was off one 16.5 s; the process had ' +
    'been up 3.0 s when it began',
  ])
})

test('a first write that fails is still timed, and its failure thrown', async () => {
  let { run, errors } = told(60_000, () => {
    throw new Error('locked')
  })
  await throws(() => run, 'locked')
  equal(
    (errors[0].cause as Error).message.split(';')[0],
    'it never got the write lock',
  )
})
