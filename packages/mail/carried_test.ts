import { equal, test } from '@yaks/testing'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { taking } from './carried.ts'
import { clubhouse } from './testing.ts'

let ana = 'p-ana', desk = 'desk'
let letter = (id: string, more: Comp = {}): Bundle => ({
  entity: { eid: mint() },
  doc: { title: 'Soup', body: 'Is there soup?' },
  mail: {
    from: 'ana@books.example',
    to: 'desk@elsewhere.example',
    message_id: id,
    // Ids of the graph it came from, which name nothing here.
    target: 'theirs',
    reply_to: 'theirs',
    ...more,
  },
})
let club = clubhouse()
await club.g.apply([
  {
    entity: { eid: ana },
    person: { name: 'Ana' },
    email: { address: 'ana@books.example' },
  },
  { entity: { eid: desk }, email: { address: 'desk@elsewhere.example' } },
])
let take = taking({ graph: club.g }, { domain: 'books.example' })
let kept = async (row: Bundle) => {
  let bundles = await take(row)
  if (bundles?.length) await club.g.apply(bundles, { trusted: true })
  return bundles
}
let first = letter('one', { verified: true })
await kept(first)
let again = await kept(letter('one', { verified: true }))
let second = letter('two', { in_reply_to: '<one>' })
await kept(second)
let [one, two] = await club.g.get([first.entity.eid, second.entity.eid])
let mail = (b: Bundle) => b.mail as Comp

test('a carried letter is for whoever has its address here, threaded and kept once', () => {
  equal([mail(one).target, mail(one).reply_to ?? null], [desk, null])
  equal([mail(two).target, mail(two).reply_to], [desk, first.entity.eid])
  equal(again, [])
})

test("a carried letter is its author's only where it was vouched for", () => {
  let by = (b: Bundle) => (b.created as Comp | undefined)?.by ?? null
  equal([by(one), by(two)], [ana, null])
})

test("a row that is no arrival is not mail's to say", async () => {
  equal(await take({ entity: { eid: mint() }, doc: { title: 'x' } }), undefined)
  equal(
    await take({ ...letter('three'), deliver: { to: ana } }),
    undefined,
  )
})
