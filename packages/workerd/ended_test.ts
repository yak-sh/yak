import { equal, test, throws } from '@yaks/testing'
import { Unsent } from '@yaks/host/senders'
import { CallFailed } from '@yaks/outside'
import { counted } from '@yaks/tracker/report'
import { asked, ended } from './ended.ts'

test('a failure an observer counted stays counted in the Worker that asked, and no other is', async () => {
  let crossing = (cause: unknown) =>
    asked(() =>
      ended(() =>
        Promise.reject(new Unsent('slow', undefined, undefined, { cause }))
      )
    ).then(() => undefined, counted)
  equal(await crossing(new CallFailed('503', { counted: true })), true)
  equal(await crossing(new Error('503')), false)
})

test('a transport failure other than a hold or eviction is not reclassified', async () => {
  let fault = new Error('the last response said this Worker is held')
  equal(await throws(() => asked(() => Promise.reject(fault))), fault)
})
