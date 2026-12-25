import { equal, test } from '@yaks/testing'
import { listing } from './listing.ts'
import { clubhouse } from './testing.ts'

let mine = 'club@books.example'
let { g } = clubhouse()
await g.apply([{ entity: { eid: 'ana' }, email: { address: 'ana@x.example' } }])
let written: [string, object][] = [
  ['arrived', { mail: { from: 'ana@x.example' } }],
  ['went', { mail: { from: mine }, deliver: { to: 'ana' } }],
  ['draft', { mail: { from: mine } }],
]
for (let [i, [title, letter]] of written.entries()) {
  await g.apply([{
    entity: { eid: title },
    doc: { title },
    ...letter,
    created: { at: `2026-01-0${i + 1}T00:00:00Z` },
  }], { trusted: true })
}

let titles = async (direction: string, limit?: number) =>
  (await g.read(listing(direction, mine, limit)!)).map((b) =>
    (b.doc as { title: string }).title
  )

// The store plans its first read when the file loads, not in the case.
await titles('all')

test('a mailbox side is asked for by name, newest first, and a draft is in neither', async () => {
  equal(await titles('all'), ['draft', 'went', 'arrived'])
  equal(await titles('sent'), ['went'])
  equal(await titles('received'), ['arrived'])
  equal(await titles('all', 1), ['draft'])
  equal(listing('sideways', mine), null)
})
