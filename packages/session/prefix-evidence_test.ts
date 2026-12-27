import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { fingerprint } from '@yaks/model'
import { prefixEvidence } from './prefix-evidence.ts'

test('a handover compares the actual preceding ask, not the worker or aggregate usage', async () => {
  let body = JSON.stringify({ model: 'test', system: 'same', messages: [] })
  let prefix = await fingerprint(body, 'serialized', 'messages')
  let parent: Bundle = {
    entity: { eid: 'parent' },
    using: { account: 'account' },
    prefix_evidence: { worker: 'old', attempts: [{ prefix }] },
  }
  let child: Bundle = { entity: { eid: 'child' }, using: parent.using }
  let result = await prefixEvidence(
    { get: () => Promise.resolve([parent]) },
    child,
    parent,
    [
      { prefix, message: 'one', usage: { cached_tokens: 10 } },
      { message: 'two', usage: { cached_tokens: 20 } },
    ],
  )
  assertEquals(result.before, 'parent')
  assertEquals(result.worker == 'old', false)
  assertEquals(
    (result.attempts as Record<string, unknown>[]).map((
      a,
    ) => [a.comparison, a.usage]),
    [
      [{ relation: 'identical', marksChanged: false }, { cached_tokens: 10 }],
      [{ relation: 'unknown' }, { cached_tokens: 20 }],
    ],
  )
})
