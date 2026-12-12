import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { ram } from '@yaks/ram'
import { graph } from './graph.ts'
import { guarded } from './guard.ts'
import { Refused } from './errors.ts'
import { mint } from './mint.ts'
import { books, slow } from './testing.ts'

for (let async of [false, true]) {
  let storage = async ? slow(ram(books)) : ram(books)
  let mode = async ? 'async' : 'sync'
  let g = graph({ storage, vocab: books })
  let entity = { eid: mint() }
  let create = (pages: number) => ({
    entity,
    book: { pages },
    $was: { entity: { eid: null } },
  })

  test(`a stale creation leaves the whole batch unwritten (${mode})`, async () => {
    let other = { eid: mint() }
    equal(await guarded(g, [create(7)]), true)
    equal(await guarded(g, [{ entity: other, book: {} }, create(8)]), false)
    equal((await g.get([entity.eid, other.eid])).map((b) => b.book), [{
      pages: 7,
    }])
  })

  test(`a malformed guard still rejects the write (${mode})`, async () => {
    await assertRejects(() =>
      guarded(g, [{
        entity,
        $was: { book: { unknown: null } },
      }]), Refused)
  })
}
