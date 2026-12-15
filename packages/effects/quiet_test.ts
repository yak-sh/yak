// A single-owner pool over SQLite that found no run to start reads nothing
// more until a write to its table could owe one, and runs what that write
// owes, however it was written.
import type { Bundle, Storage } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { mem } from '@yaks/sqlite/testing'
import { equal, test } from '@yaks/testing'
import { effects } from './registry.ts'
import { pooledBlog } from './testing.ts'

let pool = () => {
  let base = storage(mem(), pooledBlog, { number: true })
  let reads = 0
  let store: Storage = Object.assign(Object.create(base), {
    rows: (...a: Parameters<Storage['rows']>) => (reads++, base.rows(...a)),
    read: (...a: Parameters<Storage['read']>) => (reads++, base.read(...a)),
  })
  let ran: string[] = []
  let fx = effects(pooledBlog, {
    singleOwner: true,
    defer: true,
    write: (b) => g.apply(b, { trusted: true }),
    report: (e) => {
      throw e
    },
  })
  let g = graph({ storage: store, vocab: pooledBlog, plugins: [fx] })
  fx.handle({ post_note: (e) => void ran.push(e.entity.eid) })
  // What one drain reads, and the runs it starts.
  let drain = async () => {
    reads = 0
    ran.length = 0
    await fx.work(g)
    return { reads, ran: [...ran] }
  }
  return { g, drain }
}

let post = (eid: string): Bundle => ({ entity: { eid }, post: { title: eid } })

test('a single-owner pool that found nothing to start reads nothing until its table is written', async () => {
  let { g, drain } = pool()
  await g.apply([post('p1')])
  equal((await drain()).ran, ['p1'])
  equal(await drain(), { reads: 0, ran: [] })
  // A write elsewhere owes nothing.
  await g.apply([{ entity: { eid: 'sub' }, subscriber: { email: 'a@b.c' } }])
  equal(await drain(), { reads: 0, ran: [] })
  await g.apply([post('p2')])
  equal((await drain()).ran, ['p2'])
})

test('a single-owner pool runs a run written past its own commits after finding none', async () => {
  let { g, drain } = pool()
  await g.apply([post('p1')])
  await drain()
  await drain()
  await g.apply([{
    entity: { eid: 'kept' },
    effect: {
      handler: 'post_note',
      target: 'p1',
      comp: 'post',
      kind: 'created',
      state: 'pending',
      attempts: 0,
      at: new Date(0).toISOString(),
      generation: 0,
    },
  }], { trusted: true })
  equal((await drain()).ran, ['p1'])
})
