import { equal, test } from '@yaks/testing'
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
