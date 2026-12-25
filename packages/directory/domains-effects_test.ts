// The domain effects ask their host, and heed when it says to ask again.
import type { Attempt, Handler } from '@yaks/effects'
import { equal, test } from '@yaks/testing'
import { ended } from '@yaks/workerd/ended'
import { effects } from './domains-effects.ts'

// Run `register_domain` over a host whose work is `work`: what it threw, and
// how often it kept its tries.
let ran = async (work: () => Promise<unknown>) => {
  let kept = 0
  let run = effects(null, { domains: { domain: () => ended(work) } })
    .register_domain
  let args = [
    { kind: 'created', entity: { eid: crypto.randomUUID() }, name: '' },
    {},
    () => Promise.resolve([]),
    { progressed: () => Promise.resolve(void kept++) } as unknown as Attempt,
  ] as unknown as Parameters<Handler>
  try {
    await run(...args)
    return { kept }
  } catch (error) {
    let { message, retry } = error as Error & { retry?: unknown }
    return { kept, message, retry }
  }
}

test('a registration still running keeps its tries and the wait it asked for', async () => {
  equal(
    await ran(() =>
      Promise.reject(
        Object.assign(new Error('ada.com is pending'), {
          retry: { after: 3_600_000 },
        }),
      )
    ),
    { kept: 1, message: 'ada.com is pending', retry: { after: 3_600_000 } },
  )
})

test('a failure that asks for no wait spends a try', async () => {
  equal(await ran(() => Promise.reject(new Error('broken'))), {
    kept: 0,
    message: 'broken',
    retry: undefined,
  })
})

test('work that ends well ends the run', async () => {
  equal(await ran(() => Promise.resolve()), { kept: 0 })
})
