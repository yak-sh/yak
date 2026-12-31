import { equal, test, throws } from '@yaks/testing'
import {
  CUT,
  evaluator,
  type Loader,
  type Outbound,
  type Repls,
  type ScriptHold,
} from './worker-loader.ts'
import type { Evaluate } from './mod.ts'

type Bridge = Parameters<Evaluate>[1]
let bridge: Bridge = {
  call: () => Promise.resolve({ content: [] }),
  read: (id) => Promise.resolve({ id }),
  prepare: (work) => work(),
}
let kept: ScriptHold = {
  release: () => Promise.resolve(true),
  estimate: () => Promise.resolve(true),
  stopped: () => Promise.resolve(true),
}
let fixture = (run: (bridge: Bridge) => Promise<string>) => {
  let disposed = 0
  let loader: Loader = {
    load: () => ({
      getDurableObjectClass: () => undefined,
      getEntrypoint: () => ({
        run: (bridge) =>
          Object.assign(run(bridge as Bridge), {
            [Symbol.dispose]: () => disposed++,
          }),
      }),
    }),
  }
  return {
    evaluate: evaluator(loader, (bridge) => bridge, { pause: async () => {} }),
    disposed: () => disposed,
  }
}

test('evaluator runs through non-disposable loader handles and disposes the RPC call', async () => {
  let f = fixture(async (bridge) =>
    JSON.stringify(await bridge.call('a', 'b', '{}'))
  )
  let abort = new AbortController()
  equal(await f.evaluate({}, bridge, abort.signal), '{"content":[]}')
  equal(f.disposed(), 1)
  abort.abort()
  equal(f.disposed(), 1)
})

test('evaluator forwards kept result reads through its scoped bridge', async () => {
  let f = fixture(async (bridge) => JSON.stringify(await bridge.read('result')))
  equal(
    await f.evaluate({}, bridge, new AbortController().signal),
    '{"id":"result"}',
  )
})

test('evaluator disposes the pending RPC on abort and removes its listener', async () => {
  let reject!: (reason: Error) => void
  let f = fixture(() => new Promise((_, no) => reject = no))
  let abort = new AbortController()
  let result = f.evaluate({}, bridge, abort.signal)
  abort.abort()
  equal(f.disposed(), 1)
  reject(new Error('RPC canceled'))
  await throws(() => result, 'execution has ended')
  equal(f.disposed(), 2)
})

let reset = (flags: Record<string, boolean>) =>
  Object.assign(
    new Error('Durable Object reset because its code was updated.'),
    flags,
  )

test('evaluator sends again a run the runtime reset before it started', async () => {
  let runs = 0
  let f = fixture(() =>
    ++runs < 3
      ? Promise.reject(reset({ retryable: true }))
      : Promise.resolve('done')
  )
  equal(await f.evaluate({}, bridge, new AbortController().signal), 'done')
  equal([runs, f.disposed()], [3, 3])
})

test('evaluator tells the caller a run a reset cut off may have changed state, and runs it once', async () => {
  let runs = 0
  let f = fixture(() => {
    runs++
    return Promise.reject(reset({ retryable: true, remote: true }))
  })
  await throws(() => f.evaluate({}, bridge, new AbortController().signal), CUT)
  equal(runs, 1)
})

test('evaluator runs a script killed for its CPU once, though the runtime calls it overloaded', async () => {
  let runs = 0
  let f = fixture(() => {
    runs++
    return Promise.reject(
      Object.assign(new Error('Worker exceeded CPU time limit.'), {
        overloaded: true,
      }),
    )
  })
  let error = await f.evaluate({}, bridge, new AbortController().signal)
    .catch((e) => e)
  equal([error.code, error.message, runs], [
    'script',
    'Worker exceeded CPU time limit.',
    1,
  ])
})

test('evaluator ends the hold of a run a reset cut off, and says one that ran has stopped', async () => {
  let ended: string[] = []
  let running = (run: () => Promise<string>) =>
    evaluator(
      { load: () => ({}) as never },
      (b) => b,
      {
        repls: () => ({
          once: () => {
            throw new Error('a cell is not run once')
          },
          stop: () => Promise.resolve(),
          run: () => Object.assign(run(), { [Symbol.dispose]: () => {} }),
        }),
        permit: () =>
          Promise.resolve({
            release: () => (ended.push('release'), Promise.resolve(true)),
            estimate: () => (ended.push('estimate'), Promise.resolve(true)),
            stopped: () => (ended.push('stopped'), Promise.resolve(true)),
          }),
      },
    )({}, bridge, new AbortController().signal, {
      bill: { call: 'a call' },
      repl: 'r',
    })
  equal(await running(() => Promise.resolve('done')), 'done')
  await throws(
    () => running(() => Promise.reject(new Error('memory limit'))),
    'memory limit',
  )
  equal(ended, ['stopped', 'stopped'])
  await throws(
    () => running(() => Promise.reject(reset({ remote: true }))),
    CUT,
  )
  equal(ended, ['stopped', 'stopped', 'estimate'])
})

test("evaluator holds a run's budget as the host's work, before the script runs", async () => {
  let order: string[] = []
  let loader: Loader = {
    load: () => ({
      getDurableObjectClass: () => undefined,
      getEntrypoint: () => ({
        run: () => {
          order.push('script')
          return Object.assign(Promise.resolve('done'), {
            [Symbol.dispose]: () => {},
          })
        },
      }),
    }),
  }
  let evaluate = evaluator(loader, (bridge) => bridge, {
    permit: () => {
      order.push('hold')
      return Promise.resolve(kept)
    },
  })
  let timed: Bridge = {
    ...bridge,
    prepare: async (work) => {
      order.push('prepare')
      let out = await work()
      order.push('prepared')
      return out
    },
  }
  equal(
    await evaluate({}, timed, new AbortController().signal, {
      bill: { call: 'a call' },
    }),
    'done',
  )
  equal(order, ['prepare', 'hold', 'prepared', 'script'])
})

test('evaluator refuses an expired invocation before loading code', async () => {
  let f = fixture(() => {
    throw new Error('must not run')
  })
  await throws(
    () => f.evaluate({}, bridge, AbortSignal.abort()),
    'execution has ended',
  )
  equal(f.disposed(), 0)
})

test('evaluator lends the scoped egress binding and hosted resource limits to each script', async () => {
  let outbound: Outbound = {
    fetch: () => Promise.resolve(new Response('egress')),
  }
  let scope = { app: 'an app', person: 'a person', level: 'viewer' as const }
  let loader: Loader = {
    load: (code) => {
      equal(code.globalOutbound, outbound)
      equal(code.env, {})
      equal(code.limits, { cpuMs: 30_000, subRequests: 128 })
      return {
        getDurableObjectClass: () => undefined,
        getEntrypoint: () => ({
          run: () =>
            Object.assign(Promise.resolve('done'), {
              [Symbol.dispose]: () => {},
            }),
        }),
      }
    },
  }
  let run = evaluator(loader, (b) => b, {
    lend: {
      outbound: (caller) => {
        equal(caller, scope)
        return outbound
      },
    },
  })
  equal(
    await run({}, bridge, new AbortController().signal, { caller: scope }),
    'done',
  )
})

test('evaluator lends the browser only to a script that brings puppeteer, holding its run on the budget', async () => {
  let session: Outbound = { fetch: () => Promise.resolve(new Response()) }
  let envs: unknown[] = []
  let held: unknown[] = []
  let loader: Loader = {
    load: (code) => {
      envs.push(code.env)
      return {
        getDurableObjectClass: () => undefined,
        getEntrypoint: () => ({
          run: () =>
            Object.assign(Promise.resolve('done'), {
              [Symbol.dispose]: () => {},
            }),
        }),
      }
    },
  }
  let bill = { space: {} as never, person: 'a person', call: 'a call' }
  let run = evaluator(loader, (b) => b, {
    lend: { browser: () => session },
    permit: () => Promise.resolve(kept),
    browse: (bill, work) => (held.push(bill.call), work()),
  })
  let signal = new AbortController().signal
  equal(await run({ 'puppeteer.js': '' }, bridge, signal, { bill }), 'done')
  equal(await run({}, bridge, signal, { bill }), 'done')
  equal(envs, [{ BROWSER: session }, {}])
  equal(held, ['a call'])
  await throws(
    () => evaluator(loader, (b) => b)({ 'puppeteer.js': '' }, bridge, signal),
    'no browser is bound here',
  )
})

test("evaluator runs a REPL's cell in its object, and refuses one where none is bound", async () => {
  let asked: unknown[] = []
  let repls: Repls = (repl) => ({
    once: () => {
      throw new Error('a cell is not run once')
    },
    stop: () => Promise.resolve(),
    run: (modules, _bridge, running) => {
      asked.push([repl, Object.keys(modules), running])
      return Object.assign(Promise.resolve('cell'), {
        [Symbol.dispose]: () => {},
      })
    },
  })
  let f = fixture(() => Promise.resolve('script'))
  let signal = new AbortController().signal
  let run = evaluator(
    { load: () => ({}) as never },
    (b) => b,
    { repls },
  )
  equal(await run({ 'user.js': '' }, bridge, signal, { repl: 'r' }), 'cell')
  equal(asked, [['r', ['user.js'], {}]])
  await throws(
    () => f.evaluate({}, bridge, signal, { repl: 'r' }),
    'no REPL is bound here',
  )
})

test('evaluator runs a script apart in an object of its own, and here where none is bound', async () => {
  let asked: string[] = []
  let answer = (said: string) =>
    Object.assign(Promise.resolve(said), { [Symbol.dispose]: () => {} })
  let repls: Repls = (name) => ({
    run: () => answer('cell'),
    stop: () => Promise.resolve(),
    once: (_modules, _bridge, running) => {
      equal(running, { isolated: true })
      asked.push(name)
      return answer('apart')
    },
  })
  let signal = new AbortController().signal
  let f = fixture(() => Promise.resolve('here'))
  let run = evaluator({ load: () => ({}) as never }, (b) => b, { repls })
  let running = { isolated: true, apart: true }
  equal(await run({}, bridge, signal, running), 'apart')
  equal(await run({}, bridge, signal, running), 'apart')
  equal(new Set(asked).size, 2)
  equal(await f.evaluate({}, bridge, signal, running), 'here')
})

test('evaluator stops a script it ran apart when the run is aborted', async () => {
  let left = Promise.withResolvers<string>()
  let stopped = 0
  let repls: Repls = () => ({
    run: () => {
      throw new Error('a script is no cell')
    },
    once: () => Object.assign(left.promise, { [Symbol.dispose]: () => {} }),
    stop: () => {
      stopped++
      left.reject(new Error('RPC canceled'))
      return Promise.resolve()
    },
  })
  let abort = new AbortController()
  let run = evaluator({ load: () => ({}) as never }, (b) => b, { repls })
  let result = run({}, bridge, abort.signal, { apart: true })
  abort.abort()
  await throws(() => result, 'execution has ended')
  equal(stopped, 1)
})

test('evaluator releases an unsent reservation and reports both unexpected failures to the host', async () => {
  let errors: unknown[] = []
  let loading = new Error('loader stopped')
  let release = new Error('reservation release stopped')
  let evaluate = evaluator(
    {
      load: () => {
        throw loading
      },
    },
    (b) => b,
    {
      permit: () =>
        Promise.resolve({ ...kept, release: () => Promise.reject(release) }),
      report: (error, { where }) => errors.push([error, where]),
    },
  )
  await throws(
    () =>
      evaluate({}, bridge, new AbortController().signal, {
        bill: { call: 's' },
      }),
    loading.message,
  )
  equal(errors, [
    [loading, 'code mode evaluator'],
    [release, 'release script reservation'],
  ])
})
