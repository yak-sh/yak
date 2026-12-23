import { equal, test } from '@yaks/testing'
import type { Evaluate } from '@yaks/code-mode'
import { described } from '@yaks/code-mode/repl'
import { source } from '@yaks/code-mode/source'
import type { Loader } from '@yaks/code-mode/worker-loader'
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
  g.facetKv = {
    get: (k: string) => structuredClone(facetKv.get(k)),
    put: (k: string, v: unknown) => void facetKv.set(k, structuredClone(v)),
  }
  let repl = new Repl(state, loader, {}, () => 1000)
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
  await repl.alarm()
  equal([kv.size, facetKv.size, log.at(-1)], [0, 0, 'delete cell'])
  delete g.facetKv
})
