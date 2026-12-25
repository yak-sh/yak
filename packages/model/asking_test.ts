// How often a provider is asked, and what a caller is told when it fails.
import { system } from '@yaks/fp'
import type { Observation } from '@yaks/outside'
import { clock as fake, equal, test } from '@yaks/testing'
import { asking, READ, refusedBy } from './asking.ts'
import { ModelError } from './mod.ts'

let failing = async (
  error: Error,
  operation: Partial<Parameters<typeof asking>[0]> = {},
) => {
  let sends = 0, waits: number[] = [], heard: Observation[] = []
  let thrown = await asking(
    { service: 'p', name: 'ask', ...operation },
    () => (sends++, Promise.reject(error)),
    {
      clock: { ...system, pause: (ms) => (waits.push(ms), Promise.resolve()) },
      observe: (event) => void heard.push(event),
    },
  ).catch((e) => e)
  return { sends, waits, heard, thrown }
}

test('a generation is sent once, its own error thrown and counted', async () => {
  let busy = refusedBy(503, 'down')
  let { sends, heard, thrown } = await failing(busy)
  equal([sends, heard.length, thrown === busy], [1, 1, true])
  equal([thrown.code, thrown.counted], ['http_503', true])
})

test('a read is sent once more, after the wait the provider names', async () => {
  let { sends, waits, heard } = await failing(refusedBy(503, 'down'), READ)
  equal([sends, waits, heard.length], [2, [500], 2])
  let named = await failing(new ModelError('busy', '', { after: 3000 }), READ)
  equal([named.sends, named.waits], [2, [3000]])
  let long = await failing(new ModelError('busy', '', { after: 60_000 }), READ)
  equal([long.sends, long.waits], [1, []])
})

test('a refusal is sent once and counted against nobody', async () => {
  let { sends, heard, thrown } = await failing(refusedBy(400, 'no'), READ)
  equal([sends, thrown.counted, thrown.retry], [1, undefined, undefined])
  equal(heard.map((e) => 'transient' in e && e.transient), [false])
})

test('an attempt out of time is a transport failure that may pass', async () => {
  let time = fake()
  let asked = asking(
    { service: 'p', name: 'ask', attemptTimeout: 50 },
    () => new Promise<ModelError>(() => {}),
    { clock: time },
  ).catch((e) => e)
  await time.advance(50)
  let error = await asked
  equal([error.name, error.code, error.retry], ['ModelError', 'transport', {
    after: 0,
  }])
})
