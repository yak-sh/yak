/// <reference lib="deno.ns" />
// The runtime's clock waits a delay longer than one of its timers holds.

import { equal, test } from '@yaks/testing'
import { system } from './mod.ts'

test('a wait longer than one runtime timer holds does not end at once', async () => {
  let fired = false
  let stop = system.after(2 ** 31 + 1, () => fired = true)
  // A timer past its limit is cut to a millisecond.
  await new Promise((on) => setTimeout(on, 5))
  stop()
  equal(fired, false)
})
