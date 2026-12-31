// The door a store opens for its workers, and the look that rings again
// (./hires.ts).
import { effectDoc, effects } from '@yaks/effects'
import { remoteGraph } from '@yaks/effects/remote-graph'
import { filled, remote, worker } from '@yaks/effects/work'
import { graph } from '@yaks/graph'
import { resolvers } from '@yaks/fp'
import { ram } from '@yaks/ram'
import { clock, equal, ok, test, tick } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools'
import { Interrupted } from '@yaks/tools/errors'
import { loadVocab } from '@yaks/vocab'
import { doorOf, LOOK, ringing, rouse } from './hires.ts'

let vocab = loadVocab([effectDoc, toolsDoc, {
  $defs: {
    letter: { component: true, properties: { to: { type: 'string' } } },
    posted: { component: true, properties: { to: { type: 'string' } } },
    letter_post: { effect: true, created: ['letter'] },
  },
}])

let opened = (gone?: (holder: string) => boolean) => {
  let fx = effects(vocab, {
    gone,
    owes: 'declared',
    write: (b) => g.apply(b, { trusted: true }),
  })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  let door = doorOf(() => ({ graph: g, fx }))
  let go = async (path: string, init?: RequestInit) =>
    await door(new Request(`http://store${path}`, init))
  return { g, fx, go, store: remote(go, { vocab }) }
}

test('a worker takes a run through the door and its write lands', async () => {
  let { g, store } = opened()
  await g.apply([{ entity: { eid: 'l1' }, letter: { to: 'ada' } }])
  let took = await worker(store, {
    letter_post: async ({ entity }, tx, write) => {
      let [row] = await tx.get([entity.eid])
      let { to } = row.letter as { to: string }
      await write([{ entity: { eid: entity.eid }, posted: { to } }])
    },
  }).work()
  let [row] = await g.get(['l1'])
  equal([took, row.posted, await g.read('.effect')], [1, { to: 'ada' }, []])
})

test('a worker with claims parked is sent runs as they are written, and leaves', async () => {
  let { g, fx, store } = opened()
  // The worker hears no ring here, so what it runs was sent to it or found as
  // another run ended.
  fx.hire({
    workers: { letters: ['letter_post'] },
    ring: () => {},
    graph: () => g,
  })
  let stop = new AbortController()
  let ran: string[] = []
  let both = resolvers<void>()
  let done = worker(store, {
    letter_post: ({ entity }) => {
      if (ran.push(entity.eid) == 2) both.resolve()
    },
  }, { parks: true, max: Infinity }).work(stop.signal)
  await tick()
  await g.apply([{ entity: { eid: 'l1' }, letter: { to: 'ada' } }])
  await g.apply([{ entity: { eid: 'l2' }, letter: { to: 'bo' } }])
  await both.promise
  stop.abort()
  equal([await done, ran.sort()], [2, ['l1', 'l2']])
})

test('a run sent to a parked claim whose worker is gone is ready again', async () => {
  let { g, fx, store } = opened((holder) => holder == 'killed')
  fx.hire({
    workers: { letters: ['letter_post'] },
    ring: () => {},
    graph: () => g,
  })
  let sent = store.claim({
    handlers: ['letter_post'],
    owner: 'killed',
    park: 60_000,
  })
  await tick()
  await g.apply([{ entity: { eid: 'l1' }, letter: { to: 'ada' } }])
  equal((await sent).length, 1)
  await tick()
  let next = await store.claim({ handlers: ['letter_post'], owner: 'w' })
  equal(next.map((c) => c.effect.attempts), [1])
})

test('a worker lands its tool result with a receipt of the committed write', async () => {
  let { g, go, store } = opened()
  await g.apply([
    { entity: { eid: 'l1' }, letter: { to: 'ada' } },
    { entity: { eid: 'c1' }, call: { name: 'send' } },
  ])
  let [claim] = await store.claim({
    handlers: ['letter_post'],
    owner: 'worker',
  })
  let over = remoteGraph(go, { vocab, claim })
  let written = await over.apply([
    { entity: { eid: '$posted' }, posted: { to: 'ada' } },
    { entity: { eid: 'r1' }, result: { call: 'c1' } },
  ], { receipt: () => [] })
  let eid = written.find((b) => b.posted)!.entity.eid
  ok(eid != '$posted')
  let [result, posted] = await g.get(['r1', eid])
  let { body } = result.content as { body: string }
  let receipt = JSON.parse(body) as typeof written
  equal(receipt.find((b) => b.posted)?.entity.eid, eid)
  equal(posted.posted, { to: 'ada' })
})

test('realtime workers start with their owner, and one failing stops no other', async () => {
  let rung: string[] = []
  let errors: unknown[] = []
  await rouse(
    {
      workers: {
        broken: { realtime: true, plugins: [] },
        letters: { realtime: true, plugins: [] },
        git: { plugins: [] },
      },
    },
    {
      process: {
        ring: (name) => {
          rung.push(name)
          if (name == 'broken') throw new Error('no such module')
        },
      },
    },
    (error) => void errors.push(error),
  )
  equal([rung, errors.length], [['broken', 'letters'], 1])
})

test('the store rings again when a run is due, and looks when none is', async () => {
  let time = clock(0)
  let stop = new AbortController()
  let looks: number[] = []
  let errors: unknown[] = []
  let due = [1000, null]
  let going = ringing(
    {
      ring: () => {
        looks.push(time.now())
        if (looks.length == 3) return Promise.reject(new Error('busy'))
        return Promise.resolve(due.shift() ?? null)
      },
    },
    stop.signal,
    (error) => void errors.push(error),
    time,
  )
  await time.advance(1000)
  await time.advance(LOOK)
  await time.advance(LOOK)
  stop.abort()
  await going
  equal([looks, errors.length], [
    [0, 1000, 1000 + LOOK, 1000 + 2 * LOOK],
    1,
  ])
})

test('a run a leaving store puts off is soon rung for by the one that stays', async () => {
  let time = clock(1_000_000)
  let stop = new AbortController()
  let storage = ram(vocab)
  let rung: number[] = []
  let errors: unknown[] = []
  let opened = (ring: () => void) => {
    let fx = effects(vocab, { owes: 'declared', clock: time })
    let g = graph({ storage, vocab, plugins: [fx] })
    fx.hire({
      workers: { letters: ['letter_post'] },
      ring,
      graph: () => g,
    })
    return { fx, g }
  }
  let old = opened(() => {})
  let next = opened(() => void rung.push(time.now()))
  await old.g.apply([{ entity: { eid: 'l3' }, letter: { to: 'cy' } }])
  let door = old.fx.door(old.g)
  let [held] = await door.claim({ handlers: ['letter_post'], owner: 'old' })
  let going = ringing(
    next.fx,
    stop.signal,
    (error) => void errors.push(error),
    time,
  )
  // The one that stays has just looked, and found the run held.
  await time.advance(10)
  equal(rung, [])
  await door.answer(held.run, held.token, { defer: { ms: 1 } })
  let due = time.now() + 1
  for (let i = 0; i < 60 && !rung.length; i++) await time.advance(100)
  stop.abort()
  await going
  equal([rung.length, errors], [1, []])
  ok(rung[0] - due <= 1_000)
})

for (
  let [stopBeforeReject, error, reported] of [
    [true, new Interrupted('the reader closed', 'signal'), false],
    [false, new Interrupted('the reader closed', 'signal'), true],
    [true, new Error('read failed'), true],
  ] as const
) {
  test(`worker ring ${error.name} ${stopBeforeReject ? 'during shutdown' : 'while running'}`, async () => {
    let time = clock(0)
    let stop = new AbortController()
    let read = Promise.withResolvers<number | null>()
    let errors: unknown[] = []
    let going = ringing(
      { ring: () => read.promise },
      stop.signal,
      (error) => void errors.push(error),
      time,
    )
    if (stopBeforeReject) stop.abort()
    read.reject(error)
    await time.advance(0)
    stop.abort()
    await going
    equal(errors.map((err) => err === error), reported ? [true] : [])
  })
}

test('a worker that filled up has its store look for what it left', async () => {
  let rung: string[] = []
  let over = Promise.withResolvers<void>()
  let fx = effects(vocab, { owes: 'declared' })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  await g.apply([{ entity: { eid: 'l2' }, letter: { to: 'bea' } }])
  fx.hire({
    workers: { letters: ['letter_post'] },
    ring: (name) => {
      rung.push(name)
      over.resolve()
    },
    graph: () => g,
  })
  let door = doorOf(() => ({ graph: g, fx }))
  await filled(async (path, init) =>
    await door(new Request(`http://store${path}`, init))
  )
  await over.promise
  equal(rung, ['letters'])
})
