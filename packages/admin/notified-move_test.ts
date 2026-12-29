import { type Bundle, graph } from '@yaks/graph'
import { mailDoc } from '@yaks/mail'
import type { Line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { notifiedRule } from './notified-move.ts'

let vocab = loadVocab([mailDoc, {
  $defs: {
    individual: { component: true, type: 'object' },
    form: {
      component: true,
      type: 'object',
      properties: { notify: { type: 'array', items: { type: 'string' } } },
    },
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
let to = (eid: string, more: Partial<Bundle> = {}): Bundle => ({
  entity: { eid },
  email: { address: `${eid}@example.com` },
  ...more,
})
await g.apply([
  to('organizer'),
  to('staff', { individual: {} }),
  to('unnamed'),
  { entity: { eid: 'f' }, form: { notify: ['organizer', 'staff'] } },
  { entity: { eid: 'empty' }, form: { notify: [] } },
])
let move = async () => {
  let rows = await g.read(notifiedRule.find)
  let read = (line: Line) => g.storage.tx((tx) => tx.read(line)) as Bundle[]
  await g.apply(rows.flatMap((row) => notifiedRule.move(row, read)))
  return (await g.read('.recipient')).map((r) => r.entity.eid)
}

test('an address a form already notifies is marked once, and a staff row or an unnamed address is not', async () => {
  equal([await move(), await move()], [['organizer'], ['organizer']])
})
