import { equal, test, throws } from '@yaks/testing'
import { deferred } from './deferred.ts'

class Base {
  constructor(readonly ctx: string) {}
}

type Said = Record<string, (name?: string) => Promise<string>>

// A loader that counts its loads and the objects its class makes, and fails
// as many times as it is told to first.
let loader = (failing = 0) => {
  let seen = { loads: 0, made: [] as unknown[][] }
  let load = () => {
    seen.loads++
    if (failing-- > 0) return Promise.reject(Error('not loaded'))
    return Promise.resolve((...args: unknown[]) => {
      seen.made.push(args)
      return {
        hello: (name: string) => `hello ${name}`,
        later: () => Promise.resolve('later'),
      }
    })
  }
  return { seen, load }
}

test('a deferred object is made once, on its first call, from its arguments', async () => {
  let { seen, load } = loader()
  let Lazy = deferred(Base, load, ['hello', 'later'])
  let o = new Lazy('ctx', 'env') as Base & Said
  equal([o.ctx, seen.loads, seen.made], ['ctx', 0, []])
  equal(await o.hello('ada'), 'hello ada')
  equal(await o.later(), 'later')
  new Lazy('other')
  equal([seen.loads, seen.made], [1, [['ctx', 'env']]])
})

test('a load that fails is tried again by the next call', async () => {
  let { seen, load } = loader(1)
  let o = new (deferred(Base, load, ['hello']))('ctx') as Said
  await throws(() => o.hello('ada'), 'not loaded')
  equal(await o.hello('ada'), 'hello ada')
  equal(seen.loads, 2)
})

test('each call runs inside around, given the constructor arguments', async () => {
  let { load } = loader()
  let runs: unknown[] = []
  let Lazy = deferred(
    Base,
    load,
    ['hello'],
    async (args, method, call, given) => {
      runs.push([args, method, given])
      return `(${await call()})`
    },
  )
  let o = new Lazy('ctx', 'env') as Said
  equal(await o.hello('ada'), '(hello ada)')
  equal(runs, [[['ctx', 'env'], 'hello', ['ada']]])
})

test('a cold alarm is set again if the object still cannot load on the last retry', async () => {
  let at: number | undefined
  let state = {
    storage: {
      setAlarm: (next: number) => Promise.resolve(void (at = next)),
    },
  }
  let loads = 0, rings = 0
  let load = () => {
    if (++loads <= 2) return Promise.reject(new Error('not loaded'))
    return Promise.resolve(() => ({
      alarm: () => {
        rings++
      },
    }))
  }
  let failures: unknown[] = []
  let Lazy = deferred(Base, load, ['alarm'], undefined, undefined, (error) => {
    failures.push(error)
  })
  let o = new Lazy(state) as {
    alarm(info: { retryCount: number }): Promise<void>
  }
  await throws(() => o.alarm({ retryCount: 5 }), 'not loaded')
  equal(at, undefined)
  let now = Date.now()
  await o.alarm({ retryCount: 6 })
  equal(rings, 0)
  equal(failures.map((error) => (error as Error).message), ['not loaded'])
  equal(at! >= now + 60_000 && at! <= Date.now() + 60_000, true)
  await o.alarm({ retryCount: 0 })
  equal([loads, rings], [3, 1])
})

test('a loaded alarm keeps its own failure, even on the last retry', async () => {
  let state = {
    storage: {
      setAlarm: () => Promise.reject(new Error('rearmed')),
    },
  }
  let load = () =>
    Promise.resolve(() => ({
      alarm: () => {
        throw new Error('alarm handler failed')
      },
    }))
  let Lazy = deferred(Base, load, ['alarm'])
  let o = new Lazy(state) as {
    alarm(info: { retryCount: number }): Promise<void>
  }
  await throws(() => o.alarm({ retryCount: 6 }), 'alarm handler failed')
})
