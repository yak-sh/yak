import { clock, equal, test, tick } from '@yaks/testing'
import { host, type State } from './host_testing.ts'

test('a name reaches one object, and each namespace keeps its own', async () => {
  await using h = host()
  let make = (_ctx: State, name: string) => {
    let calls = 0
    return { count: () => `${name} ${++calls}` }
  }
  let a = h.namespace(make), b = h.namespace(make, { prefix: 'b ' })
  equal(
    [
      await a.get('x').count(),
      await a.get('x').count(),
      await a.get('y').count(),
      await b.get('x').count(),
    ],
    ['x 1', 'x 2', 'y 1', 'x 1'],
  )
})

test('an evicted object starts again on the storage it had', async () => {
  await using h = host()
  let make = (ctx: State) => {
    let seen = 0
    return {
      seen: async () => {
        let kept = await ctx.storage.getAlarm()
        return [++seen, kept]
      },
      arm: () => ctx.storage.setAlarm(Date.now() + 60_000_000),
    }
  }
  let one = h.namespace(make).get('x')
  await one.arm()
  let [first, at] = await one.seen() as [number, number]
  h.evict('x')
  equal(await one.seen(), [first, at])
})

test('an abort stops the code that asked and fails every call under way in its words', async () => {
  await using h = host()
  let made = 0, went: string[] = []
  let ns = h.namespace((ctx) => {
    made++
    return {
      slow: () => new Promise<string>(() => {}),
      restart: () => {
        ;(ctx.abort as (reason: string) => void)('new code')
        went.push('past the abort')
      },
      made: () => made,
    }
  })
  let one = ns.get('x')
  let words = (e: Error) => e.message
  let slow = one.slow().catch(words)
  await tick()
  equal(
    [await one.restart().catch(words), await slow, await one.made(), went],
    ['new code', 'new code', 2, []],
  )
})

test('a caller letting go of an answer does not fail when that aborts the object', async () => {
  await using h = host()
  let one = h.namespace((ctx) => ({
    fetch: () =>
      new Response(
        new ReadableStream({ cancel: () => void ctx.abort() }, {
          highWaterMark: 0,
        }),
      ),
  })).get('x')
  await (await one.fetch()).body!.cancel()
  equal(h.states.get('x')!.pitr.aborts, 1)
})

test('an alarm rings when its clock reaches it, and settling follows those it arms', async () => {
  let time = clock(), rang: number[] = []
  await using h = host({ clock: () => time })
  let start = time.now()
  h.place('x', (ctx) => ({
    alarm: async () => {
      rang.push(time.now() - start)
      if (rang.length < 3) await ctx.storage.setAlarm(time.now())
    },
  }))
  await h.states.get('x')!.storage.setAlarm(start + 1000)
  await h.settled()
  equal(rang, [])
  await time.advance(1000)
  await h.settled()
  equal(rang, [1000, 1000, 1000])
})

test("an alarm still running holds back no other object's", async () => {
  let time = clock(), rang: string[] = []
  await using h = host({ clock: () => time })
  let release = Promise.withResolvers<void>()
  h.place('stuck', () => ({
    alarm: () => {
      rang.push('stuck')
      return release.promise
    },
  }))
  h.place('due', () => ({ alarm: () => void rang.push('due') }))
  await h.states.get('stuck')!.storage.setAlarm(time.now())
  let stuck = h.ring()
  await tick()
  await h.states.get('due')!.storage.setAlarm(time.now())
  await h.ring()
  equal(rang, ['stuck', 'due'])
  release.resolve()
  await stuck
})

test('closing waits for work an object left running, and throws what failed', async () => {
  let h = host(), work = Promise.withResolvers<void>(), closed = false
  h.place('x', (ctx) => {
    ctx.waitUntil(work.promise)
    return {}
  })
  h.hold(Promise.reject(new Error('a handler failed')))
  let closing = h[Symbol.asyncDispose]().then(
    () => 'closed',
    (e: Error) => e.message,
  ).finally(() => closed = true)
  await tick()
  equal(closed, false)
  work.resolve()
  equal(await closing, 'a handler failed')
})
