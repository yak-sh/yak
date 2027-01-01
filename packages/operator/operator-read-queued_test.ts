import { equal, test } from '@yaks/testing'
import { valueIn } from '@yaks/tools/value'
import { type Operating, runs } from './operator-tools.ts'

test('operator_read of a queued run keeps what was said to it', async () => {
  let capacity = { text: 'Waiting for capacity.' }
  let entries = [{ content: { body: 'Make a draft.' } }]
  let host = {
    space: () =>
      Promise.resolve({
        space: { eid: 's', slug: 'home' },
        who: { role: 'owner' },
      }),
    read: () => Promise.resolve({ entries, capacity }),
  } as unknown as Operating
  let answer = await runs(null, { reach: { operators: host } }).operator_read(
    { entity: { eid: 'c' }, call: { args: { task: 't' } } },
    null as never,
  )
  let [said] = answer as Parameters<typeof valueIn>[0]
  equal(said.content, { body: '' })
  equal(valueIn([said]), { capacity, entries })
})
