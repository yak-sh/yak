import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import {
  addressOf,
  compiledFiles,
  compiledName,
  type Keep,
  keptPackage,
  servedModule,
  sourcesOf,
} from './file.ts'
import { compiled } from './strip.ts'

let kept = () => {
  let held = new Map<string, string>()
  let asked: string[] = []
  let keep: Keep = {
    has: (name) => (asked.push(name), Promise.resolve(held.has(name))),
    put: (name, code) => (held.set(name, code), Promise.resolve()),
  }
  return { held, asked, keep }
}

let counting = () => {
  let ran: string[] = []
  return {
    ran,
    compile: (
      path: string,
      source: string,
    ) => (ran.push(path), compiled(path, source)),
  }
}

test('a file is compiled once, whichever app or path holds it', async () => {
  let { held, keep } = kept()
  let { ran, compile } = counting()
  let one = await compiledFiles(
    await sourcesOf([{ path: 'a/x.ts', source: 'export let n: number = 1' }]),
    keep,
    compile,
  )
  let two = await compiledFiles(
    await sourcesOf([{ path: 'b/y.ts', source: 'export let n: number = 1' }]),
    keep,
    compile,
  )
  assertEquals(ran, ['a/x.ts'])
  assertEquals(one.get('a/x.ts'), two.get('b/y.ts'))
  assertEquals(held.get(one.get('a/x.ts')!), 'export let n = 1')
})

test('output the release before kept is taken at its word', async () => {
  let { asked, keep } = kept()
  let { ran, compile } = counting()
  let files = [
    { path: 'main.ts', source: "import './view.ts'\nlet a: number = 1" },
    { path: 'view.ts', source: 'export let b = 2' },
  ]
  let before = await compiledFiles(await sourcesOf(files), keep, compile)
  asked.length = ran.length = 0
  let edited = [files[0], { path: 'view.ts', source: 'export let b = 3' }]
  let after = await compiledFiles(await sourcesOf(edited), keep, compile, {
    known: new Set(before.values()),
  })
  assertEquals(ran, ['view.ts'])
  assertEquals(asked, [after.get('view.ts')])
  assertEquals(after.get('main.ts'), before.get('main.ts'))
  assertEquals(
    after.get('view.ts'),
    await compiledName('view.ts', await addressOf('export let b = 3')),
  )
})

let bytes = () => {
  let held = new Map<string, Uint8Array>()
  return {
    held,
    read: (key: string) => Promise.resolve(held.get(key) ?? null),
    put: (key: string, value: Uint8Array) =>
      Promise.resolve(void held.set(key, value)),
  }
}

test('a package version compiles once, and its record is written after its modules', async () => {
  let store = bytes()
  let order: string[] = []
  let put = store.put
  store.put = (key, value) => (order.push(key), put(key, value))
  let runs = 0
  let compile = () => (runs++,
    Promise.resolve({
      entries: { kit: `${'a'.repeat(64)}.js` },
      modules: { [`${'a'.repeat(64)}.js`]: 'export let kit = 1' },
      imports: [],
      links: {},
    }))
  let { entries } = await keptPackage(store, 'kit@1.0.0', compile)
  assertEquals(
    (await keptPackage(store, 'kit@1.0.0', compile)).entries,
    entries,
  )
  assertEquals(runs, 1)
  assertEquals(order.at(-1)?.endsWith('.json'), true)
  let served = await servedModule(store, entries.kit)
  assertEquals(await served?.text(), 'export let kit = 1')
  assertEquals(served?.headers.get('access-control-allow-origin'), '*')
  assertEquals(await servedModule(store, '../secret.js'), null)
  assertEquals(await servedModule(store, `${'b'.repeat(64)}.js`), null)
})
