// Who made what a problem is about: the yak.sh session behind a yak CLI call.
import { working } from '@yaks/operator/operator-work'
import { makerOf } from '@yaks/operator/operator-maker'
import { equal, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { operatorMemory } from './operator-testing.ts'

let NOW = Date.parse('2026-12-24T12:00:00Z')
let store = operatorMemory()
let { g } = store
let [person, run, chat, other] = Array.from({ length: 4 }, () => mint())
await g.apply([{ entity: { eid: person }, person: {} }], { trusted: true })
let made = async (title: string, from?: string) => {
  let out = await working(
    store,
    { person, member: true },
    'task_new',
    { title },
    {
      agent: from ? 'yak CLI' : 'ChatGPT',
      conversation: mint(),
      ...from ? { run: from } : {},
    },
  )
  return out.find((b: Bundle) => b.task)!.entity.eid
}
let ferns = await made('water the made-up ferns', run)
let hymnals = await made('order the hymnals')
let words = (session: string, by?: string) => ({
  entity: { eid: mint() },
  entry: { session },
  intake: { source: '' },
  content: { body: 'Put this on my list' },
  ...by ? { yak_run: { id: by } } : {},
})
await g.apply([
  { entity: { eid: chat }, session: {} },
  { entity: { eid: other }, session: {} },
], { trusted: true })
await g.apply([words(chat, run)], { trusted: true })
await g.apply([words(other, run)], { trusted: true })
await g.apply([words(other)], { trusted: true })
let who = (text: string, session?: string) => makerOf(g, { text, session }, NOW)

test('a report naming a task finds the yak.sh session that made it', async () => {
  let [row] = await g.get([ferns])
  equal(await who(`T-${row.entity.num} has no notice`), run)
  equal(await who(`${ferns} has no notice`), run)
})
test('a report on what no yak.sh session made names none', async () => {
  equal(await who(`${hymnals} has no notice`), undefined)
  equal(await who('app_deploy lost a file'), undefined)
})
test('a report made while answering a yak.sh session names it', async () => {
  equal(await who('the tool refused', chat), run)
})
test('a conversation a person has taken up again names none', async () => {
  equal(await who('the tool refused', other), undefined)
})
