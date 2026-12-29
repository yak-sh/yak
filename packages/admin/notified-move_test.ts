import { type Bundle, graph } from '@yaks/graph'
import { mailDoc } from '@yaks/mail'
import { type Line, line as ql } from '@yaks/query'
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
  to('shown', { email: { address: 'shown@example.com', private: false } }),
  { entity: { eid: 'f' }, form: { notify: ['organizer', 'staff', 'shown'] } },
  { entity: { eid: 'empty' }, form: { notify: [] } },
])
let move = async () => {
  let rows = await g.read(notifiedRule.find)
  let read = (line: Line) => g.storage.tx((tx) => tx.read(line)) as Bundle[]
  await g.apply(rows.flatMap((row) => notifiedRule.move(row, read)))
  let ids = async (q: Line) => (await g.read(q)).map((r) => r.entity.eid)
  return [await ids(ql`.recipient`), await ids(ql`.email.private=true`)]
}

test('an address a form already notifies is kept once, a staff row by its address alone, and an unnamed or public one is not', async () => {
  let kept = [['organizer'], ['staff']]
  equal([await move(), await move()], [kept, kept])
})
