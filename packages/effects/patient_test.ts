import { equal, test } from '@yaks/testing'
import { retryOf } from './perform.ts'
import { OUTAGE, patient } from './patient.ts'

let AT = Date.parse('2030-01-01T00:00:00Z')
let hint = async (message: string, owed: number) => {
  let run = patient(
    () => Promise.reject(new Error(message)),
    (e) => (e as Error).message == 'silent',
    { clock: { now: () => AT + owed, after: () => () => {} } },
  )
  let event = { at: new Date(AT).toISOString(), entity: { eid: 'a' } }
  try {
    await run(event as never, null as never, null as never)
  } catch (error) {
    return retryOf(error)
  }
}

test('a run waits out a silent service until the silence is an outage', async () => {
  equal(await hint('silent', 0), { defer: true, after: 60_000 })
  equal(await hint('silent', OUTAGE), undefined)
  equal(await hint('broken', 0), undefined)
})
