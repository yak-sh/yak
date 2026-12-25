import { clock, equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { Observation } from '@yaks/outside'
import { opRun } from './op.ts'

let encode = (s: string) => new TextEncoder().encode(s)
let failed = {
  success: false,
  stdout: encode('private output'),
  stderr: encode('dial tcp private address'),
}

test('an op read retries an interrupted transport; its observations contain no values', async () => {
  let time = clock()
  let events: Observation[] = []
  let reads = 0
  let run = opRun(
    undefined,
    {
      clock: time,
      observe: (event) => {
        events.push(event)
      },
    },
    () => Promise.resolve(++reads == 1 ? failed : { ...failed, success: true }),
  )
  let read = run(['read', 'op://private/path'])
  await time.advance(250)
  equal((await read).stdout, failed.stdout)
  equal(reads, 2)
  equal(events, [
    {
      service: '1password',
      operation: 'read',
      at: 0,
      reportAfter: 900_000,
      kind: 'attempt-failed',
      attempt: 1,
      transient: true,
    },
    {
      service: '1password',
      operation: 'read',
      at: 250,
      reportAfter: 900_000,
      kind: 'answered',
    },
  ])
})

test('an op write whose acceptance is unknown goes once and its error contains no values', async () => {
  let time = clock()
  let events: Observation[] = []
  let writes = 0
  let run = opRun(undefined, {
    clock: time,
    observe: (event) => {
      events.push(event)
    },
  }, () => Promise.resolve((writes++, failed)))
  let result = assertRejects(
    () => run(['item', 'edit', 'private item'], 'private input'),
    Error,
  )
  await time.advance(30_000)
  let error = await result
  equal(writes, 1)
  equal(error.message, '1Password command failed')
  equal(error.cause, undefined)
  equal(events.map(({ kind, operation }) => [kind, operation]), [[
    'attempt-failed',
    'write',
  ]])
})
