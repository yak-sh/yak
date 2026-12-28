import type { Model } from '@yaks/model'
import { equal, test } from '@yaks/testing'
import { pinned } from './behavior-run.ts'

test('a pinned model asks on its account and stops when that has no room', async () => {
  let asked: unknown[] = []
  let model: Model = (req) => {
    asked.push(req.account)
    return Promise.resolve({ id: 'r', model: 'm', items: [] })
  }
  let req = { model: 'm', items: [], tools: [] } as never
  await pinned(model, '/a', () => Promise.resolve({ home: '/a' }))(req)
  equal(asked, ['/a'])
  for (
    let signed of [
      { home: '/b' },
      { spent: 'full' },
      { home: '/a', over: { account: 'a', points: 1 } },
    ]
  ) {
    let error = await pinned(model, '/a', () => Promise.resolve(signed))(req)
      .then(() => undefined, (e) => e)
    // A failure that may pass leaves the attempt owed rather than scored.
    equal([error?.code, error?.retry], ['limit', {}])
  }
  equal(asked, ['/a'])
})
