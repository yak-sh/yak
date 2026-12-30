// What a finished run leaves: how long it waited and ran, by handler and hour.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { clock, equal, test } from '@yaks/testing'
import { effects } from './registry.ts'
import { pooledBlog } from './testing.ts'
import { HOURS, KEPT, times } from './times.ts'

let post = { entity: { eid: 'p1' }, post: { title: 'Hello' } }
let hour = 3_600_000

let stores = {
  ram: () => ram(pooledBlog),
  sqlite: () => {
    let s = storage(open(':memory:'), pooledBlog)
    s.install()
    return s
  },
}
for (let [kind, kept] of Object.entries(stores)) {
  let store = (realtime: string[] = []) => {
    let time = clock(hour)
    let errors: string[] = []
    let causes: string[] = []
    let fx = effects(pooledBlog, {
      singleOwner: true,
      defer: true,
      clock: time,
      report: (e) => {
        let { message, cause } = e as Error
        errors.push(message)
        if (cause instanceof Error) causes.push(cause.message)
      },
    })
    let g = graph({ storage: kept(), vocab: pooledBlog, plugins: [fx] })
    let hire = () =>
      fx.hire({
        workers: { notes: ['post_note'] },
        realtime,
        ring: () => {},
        graph: () => g,
      })
    let hours = async () => (await g.read('.effect_hour')).map((b) => b[HOURS])
    return { g, fx, time, errors, causes, hire, hours }
  }

  let drained = store()
  test(`a drain leaves its runs' times in one row an hour (${kind})`, async () => {
    let { g, fx, time, hours } = drained
    fx.handle({ post_note: () => time.advance(200) })
    await g.apply([post, { entity: { eid: 'p2' }, post: { title: 'Two' } }])
    await time.advance(7_000)
    await fx.work(g, undefined, { passes: 1 })
    await g.apply([{ entity: { eid: 'p3' }, post: { title: 'Three' } }])
    await fx.work(g, undefined, { passes: 1 })
    equal(await g.read('.effect'), [])
    let [row, ...rest] = await hours() as Record<string, unknown>[]
    equal(rest, [])
    equal(row.handler, 'post_note')
    equal(row.hour, new Date(hour).toISOString())
    equal(row.waited, { '10ms': 1, '30s': 2 })
    equal(
      Object.values(row.ran as Record<string, number>)
        .reduce((a, b) => a + b, 0),
      3,
    )
  })

  for (let realtime of [[], ['notes']]) {
    let what = realtime.length ? 'reported, for a person waits' : 'only counted'
    let { g, fx, time, errors, causes, hire, hours } = store(realtime)
    hire()
    test(`a worker's late run is ${what} (${kind})`, async () => {
      await g.apply([post])
      await time.advance(6_000)
      let door = fx.door(g)
      let [c] = await door.claim({ handlers: ['post_note'], owner: 'w' })
      await door.answer(c.run, c.token, { ran: 50 })
      equal(await hours(), [{
        handler: 'post_note',
        hour: new Date(hour).toISOString(),
        waited: { '30s': 1 },
        ran: { '100ms': 1 },
      }])
      equal(
        errors,
        realtime.length
          ? ['post_note waited 6 s to start, and a person waits on it']
          : [],
      )
      let due = new Date(hour).toISOString()
      let asked = new Date(hour + 6_000).toISOString()
      equal(
        causes,
        realtime.length
          ? [
            `due ${due}; its worker asked ${asked}; claims left by dead ` +
            'workers took 0 ms, reading what is owed 0 ms, taking runs 0 ms',
          ]
          : [],
      )
    })
  }

  let backed = store(['notes'])
  backed.hire()
  test(`a queue that is behind says so once a wait (${kind})`, async () => {
    let { g, fx, time, errors } = backed
    let door = fx.door(g)
    let behind = async (from: number, seconds: number) => {
      await g.apply([0, 1, 2, 3].map((i) => ({
        entity: { eid: `b${from + i}` },
        post: { title: 'Hello' },
      })))
      await time.advance(seconds * 1000)
      for (let n of [2, 2]) {
        for (
          let c of await door.claim({ handlers: ['post_note'], owner: 'w', n })
        ) await door.answer(c.run, c.token, {})
      }
    }
    let said = (n: number) =>
      `post_note waited ${n} s to start, and a person waits on it`
    await behind(0, 6)
    await behind(4, 30)
    equal(errors, [said(6)])
    await time.advance(60_000)
    await behind(8, 7)
    equal(errors, [said(6), said(7)])
  })

  let shared = store()
  test(`two processes add to one hour, and old hours go (${kind})`, async () => {
    let { g, time, errors, hours } = shared
    let one = () =>
      times({ now: time.now, report: (e) => void errors.push(String(e)) })
    let a = one(), b = one()
    a.count('ran', 'x', 5)
    b.count('ran', 'x', 5)
    await Promise.all([a.save(g), b.save(g)])
    equal((await hours() as { ran: unknown }[])[0].ran, { '10ms': 2 })
    await time.advance(KEPT + 2 * hour)
    a.count('ran', 'x', 5)
    await a.save(g)
    equal((await hours() as { ran: unknown }[]).map((h) => h.ran), [{
      '10ms': 1,
    }])
    equal(errors, [])
  })
}
