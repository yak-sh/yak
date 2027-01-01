import { equal, test, throws } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import type { Evaluate } from './mod.ts'
import { described } from './repl.ts'
import { source } from './source.ts'
import {
  type Code,
  evaluator,
  type Loader,
  REPL_REFUSED,
} from './worker-loader.ts'
import { evaluating, storage } from './testing.ts'
import { strip } from '@yaks/esbuild/strip'
import { Repl, type ReplState } from './repl-object.ts'

let bridge: Parameters<Evaluate>[1] = {
  call: () => Promise.resolve({ content: [] }),
  read: (id) => Promise.resolve({ id }),
  prepare: (work) => work(),
}

test("a REPL's object runs each cell as its one facet, carries what it kept, and ends at its alarm", async () => {
  let kv = new Map<string, unknown>()
  let alarm = 0
  let log: string[] = []
  // The facet's storage, kept apart from the object's, as Cloudflare keeps it.
  let facetKv = new Map<string, unknown>()
  let state: ReplState = {
    storage: {
      kv: { get: (k) => kv.get(k), put: (k, v) => void kv.set(k, v) },
      setAlarm: (at) => Promise.resolve(void (alarm = at)),
      deleteAll: () => Promise.resolve(kv.clear()),
    },
    facets: {
      abort: (name) => void log.push(`abort ${name}`),
      delete: (name) => void (log.push(`delete ${name}`), facetKv.clear()),
      get: (name, start) => {
        let { class: Cell } = start() as {
          class: new () => { run(bridge: unknown): Promise<string> }
        }
        log.push(`start ${name}`)
        return new Cell()
      },
    },
  }
  let loader: Loader = {
    load: (code) => ({
      getEntrypoint: () => {
        throw new Error('a cell is a facet')
      },
      getDurableObjectClass: (name) => {
        equal(name, 'Cell')
        // Cloudflare loads only modules named .js or .py.
        equal(
          Object.keys(code.modules).filter((m) => !/\.(js|py)$/.test(m)),
          [],
        )
        let user = code.modules['user.js']
        let script = code.modules['script.js']
          .replace(
            "'./user.js'",
            JSON.stringify(
              `data:text/javascript,${encodeURIComponent(user)}`,
            ),
          )
          .replace(
            "import { DurableObject } from 'cloudflare:workers';",
            `class DurableObject { ctx = { storage: { kv: globalThis.facetKv, sql: null } } }
             const scheduler = { wait: (ms, { signal }) => new Promise((resolve) => { let id = setTimeout(resolve, ms); signal.addEventListener('abort', () => clearTimeout(id)) }) };`,
          )
        return class {
          run = async (bridge: unknown) => {
            let m = await import(
              `data:text/javascript,${encodeURIComponent(script)}`
            )
            return await new m.Cell().run(bridge)
          }
        }
      },
    }),
  }
  let g = globalThis as { facetKv?: unknown }
  // A Durable Object refuses a value over its cap; this one's is small.
  g.facetKv = {
    get: (k: string) => structuredClone(facetKv.get(k)),
    put: (k: string, v: unknown) => {
      if (JSON.stringify(v).length > 1000) throw new Error('SQLITE_TOOBIG')
      facetKv.set(k, structuredClone(v))
    },
  }
  let repl = new Repl(state, loader, {}, {
    now: () => 1000,
    after: () => () => {},
  })
  let cell = async (script: string) =>
    JSON.parse(
      await repl.run(
        described(await source(script, [], 1 << 20, strip, { cell: true })),
        bridge,
        {},
      ),
    )
  equal(await cell('let n: number = 41'), { value: null })
  equal(await cell('n++; return n'), { value: 42 })
  equal(alarm, 1000 + 60 * 60_000)
  equal(log, ['abort cell', 'start cell', 'abort cell', 'start cell'])
  // One value too big to keep is dropped by name, and the others stay.
  equal(await cell('let big = "x".repeat(2000), m = 1'), {
    value: null,
    dropped: ['big'],
  })
  equal(await cell('return [n, m, typeof big]'), {
    value: [42, 1, 'undefined'],
  })
  await repl.alarm()
  equal([kv.size, facetKv.size, log.at(-1)], [0, 0, 'delete cell'])
  delete g.facetKv
})

test('a script run once is loaded by the object, is no facet and leaves nothing kept', async () => {
  let unused = (): never => {
    throw new Error('a script run once keeps nothing')
  }
  let state: ReplState = {
    storage: {
      kv: { get: unused, put: unused },
      setAlarm: unused,
      deleteAll: unused,
    },
    facets: { get: unused, abort: unused, delete: unused },
  }
  let disposed = 0
  let loader: Loader = {
    load: (code) => ({
      getDurableObjectClass: unused,
      getEntrypoint: () => ({
        run: (given) => {
          equal(given, bridge)
          equal(code.globalOutbound, null)
          return Object.assign(Promise.resolve(code.modules['script.js']), {
            [Symbol.dispose]: () => void disposed++,
          })
        },
      }),
    }),
  }
  let repl = new Repl(state, loader, {})
  equal(
    await repl.once({ 'script.js': 'ran' }, bridge, { isolated: true }),
    'ran',
  )
  equal(disposed, 1)
})

test('a script run once that never answers ends when it is stopped or its time is up', async () => {
  let disposed = 0
  let loader: Loader = {
    load: () => ({
      getDurableObjectClass: () => undefined,
      getEntrypoint: () => ({
        run: () =>
          Object.assign(new Promise<string>(() => {}), {
            [Symbol.dispose]: () => void disposed++,
          }),
      }),
    }),
  }
  let limit = () => {}
  let object = () =>
    new Repl({} as ReplState, loader, {}, {
      now: () => 0,
      after: (_ms, end) => (limit = end, () => {}),
    })
  let repl = object()
  let run = repl.once({}, bridge, {})
  equal(disposed, 0)
  await repl.stop()
  equal((await run).startsWith(REPL_REFUSED), true)
  equal(disposed, 1)
  // Its caller was reset, or its timer is late, so nobody asks: its time limit
  // ends it, and a caller still listening hears that.
  let left = object().once({}, bridge, {})
  equal(disposed, 1)
  limit()
  equal((await left).startsWith(REPL_REFUSED), true)
  equal(disposed, 2)
})

test("a script run apart whose object's time limit fires before its caller's says it timed out", async () => {
  let limit = () => {}
  let loader: Loader = {
    load: () => ({
      getDurableObjectClass: () => undefined,
      getEntrypoint: () => ({
        run: () =>
          Object.assign(new Promise<string>(() => {}), {
            [Symbol.dispose]: () => {},
          }),
      }),
    }),
  }
  let repl = new Repl({} as ReplState, loader, {}, {
    now: () => 0,
    after: (_ms, end) => (limit = end, () => {}),
  })
  let ended: string[] = []
  let end = (how: string) => () => (ended.push(how), Promise.resolve(true))
  let evaluate = evaluator(loader, (b) => b, {
    permit: () =>
      Promise.resolve({
        release: end('released'),
        estimate: end('estimated'),
        stopped: end('stopped'),
      }),
    repls: () => ({
      run: () => {
        throw new Error('a script is no cell')
      },
      stop: () => repl.stop(),
      once: (...args) => {
        let run = Object.assign(repl.once(...args), { [Symbol.dispose]() {} })
        limit()
        return run
      },
    }),
  })
  let error = await evaluate({}, bridge, new AbortController().signal, {
    apart: true,
    bill: { call: 'c' },
  }).then(() => undefined, (e) => e)
  equal(error instanceof CallError && [error.code, error.message], [
    'timeout',
    'execution exceeded 120 seconds',
  ])
  equal(ended, ['stopped'])
})

test('a script whose call was canceled fails for a caller still there, never for its object', async () => {
  let words = 'The execution context responding to this call was canceled.'
  let failure = new Error(words)
  let loader: Loader = {
    load: () => ({
      getDurableObjectClass: () => undefined,
      getEntrypoint: () => ({
        run: () =>
          Object.assign(Promise.reject(failure), { [Symbol.dispose]() {} }),
      }),
    }),
  }
  let repl = new Repl({} as ReplState, loader, {})
  // Its caller is gone: the object answers, so its boundary files nothing.
  equal((await repl.once({}, bridge, {})).startsWith(REPL_REFUSED), true)
  let reported: string[] = []
  let evaluate = evaluator(loader, (b) => b, {
    report: (error) => void reported.push((error as Error).message),
    repls: () => ({
      run: () => {
        throw new Error('a script is no cell')
      },
      stop: () => repl.stop(),
      once: (...args) =>
        Object.assign(repl.once(...args), { [Symbol.dispose]() {} }),
    }),
  })
  let run = () =>
    evaluate({}, bridge, new AbortController().signal, { apart: true })
  await throws(run, words)
  equal(reported, [words])
  // Any other failure is still the object's to throw.
  failure = new Error('boot failed')
  await throws(() => repl.once({}, bridge, {}), 'boot failed')
})

test('a restored browser declaration is bound and billed by the REPL exactly once, before its facet starts', async () => {
  let events: string[] = []
  let allowed = true
  let browser =
    'export default { launch: async () => ({ target: () => ({ createCDPSession: async () => ({}) }), close: async () => {} }) }'
  let state: ReplState = {
    storage: {
      kv: storage().kv,
      setAlarm: () => Promise.resolve(),
      deleteAll: () => Promise.resolve(),
    },
    facets: {
      abort: () => {},
      delete: () => {},
      get: (_, start) =>
        start().class as ReturnType<ReplState['facets']['get']>,
    },
  }
  let facet = { storage: storage() }
  let loader: Loader = {
    load: (code: Code) => ({
      getEntrypoint: () => {
        throw new Error('expected a facet')
      },
      getDurableObjectClass: () => ({
        run: async () => {
          events.push(code.env.BROWSER ? 'bound' : 'unbound')
          return await evaluating(code.env, facet)(
            code.modules,
            bridge,
            new AbortController().signal,
          )
        },
      }),
    }),
  }
  let lend = {
    browser: () => ({ fetch: () => Promise.resolve(new Response()) }),
  }
  let repl = new Repl(state, loader, lend, undefined, {
    browser: () => Promise.resolve(browser),
    browse: async (_, work) => {
      events.push('repl hold')
      if (!allowed) {
        throw new CallError('limit', 'no browser budget')
      }
      return await work()
    },
  })
  let evaluate = evaluator(loader, (b) => b, {
    lend,
    repls: () => ({
      once: () => {
        throw new Error('a cell is not run once')
      },
      stop: () => Promise.resolve(),
      run: (...args) =>
        Object.assign(repl.run(...args), { [Symbol.dispose]() {} }),
    }),
    browse: (_, work) => (events.push('outer hold'), work()),
    permit: () =>
      Promise.resolve({
        release: () => (events.push('CPU released'), Promise.resolve(true)),
        estimate: () => Promise.resolve(true),
        stopped: () => Promise.resolve(true),
      }),
  })
  let cell = async (script: string, explicit = false) =>
    await evaluate(
      described(
        await source(script, [], 1 << 20, strip, {
          cell: true,
          browserInCell: true,
          browser: explicit ? browser : undefined,
        }),
      ),
      { ...bridge, browses: () => events.push('browser timing') },
      new AbortController().signal,
      { repl: 'r', bill: { call: 'c' } },
    )
  equal(await cell('return 1'), '{"value":1}')
  equal(events.splice(0), ['unbound'])
  equal(
    await cell(
      'async function pair() { await browser.launch(); return 42 }',
      true,
    ),
    '{"value":null}',
  )
  equal(events.splice(0), ['outer hold', 'bound'])
  equal(await cell('return await pair()'), '{"value":42}')
  equal(events.splice(0), ['repl hold', 'bound', 'browser timing'])
  allowed = false
  await throws(() => cell('return await pair()'), 'no browser budget')
  equal(events, ['repl hold', 'CPU released'])
})

test("a cell killed for its CPU is its script's failure, charged and run once; any other failure is thrown", async () => {
  let failure = Object.assign(new Error('Worker exceeded CPU time limit.'), {
    overloaded: true,
  })
  let runs = 0, ended: string[] = []
  let state: ReplState = {
    storage: {
      kv: storage().kv,
      setAlarm: () => Promise.resolve(),
      deleteAll: () => Promise.resolve(),
    },
    facets: {
      abort: () => {},
      delete: () => {},
      get: () => ({ run: () => (runs++, Promise.reject(failure)) }),
    },
  }
  let loader: Loader = {
    load: () => ({
      getEntrypoint: () => {
        throw new Error('expected a facet')
      },
      getDurableObjectClass: () => undefined,
    }),
  }
  let repl = new Repl(state, loader, {})
  let end = (how: string) => () => (ended.push(how), Promise.resolve(true))
  let evaluate = evaluator(loader, (b) => b, {
    repls: () => ({
      once: () => {
        throw new Error('a cell is not run once')
      },
      stop: () => Promise.resolve(),
      run: (...args) =>
        Object.assign(repl.run(...args), { [Symbol.dispose]() {} }),
    }),
    permit: () =>
      Promise.resolve({
        release: end('release'),
        estimate: end('estimate'),
        stopped: end('stopped'),
      }),
  })
  let modules = described(
    await source('while (true) {}', [], 1 << 20, strip, { cell: true }),
  )
  let error = await evaluate(modules, bridge, new AbortController().signal, {
    repl: 'r',
    bill: { call: 'c' },
  }).catch((e) => e)
  equal([error.code, error.message], [
    'script',
    'Worker exceeded CPU time limit.',
  ])
  equal([runs, ended], [1, ['stopped']])
  // The object throws what is not the script's, so its entry reports it.
  failure = Object.assign(new Error('internal error'), { overloaded: true })
  await throws(() => repl.run(modules, bridge, {}), 'internal error')
})
