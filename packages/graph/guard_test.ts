import { assertRejects } from '@std/assert'
import { equal } from '@yaks/testing'
import { graph } from './graph.ts'
import { guarded } from './guard.ts'
import { Refused } from './errors.ts'
import { mint } from './mint.ts'
import { books, graphTests, slow } from './testing.ts'

await graphTests(async ({ test, store, adapter }) => {
  for (
    let async of adapter == 'ram' || adapter == 'sqlite'
      ? [false, true]
      : [adapter == 'd1']
  ) {
    let base = await store()
    let storage = async && adapter != 'd1' ? slow(base) : base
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
})
