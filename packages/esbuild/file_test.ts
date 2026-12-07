import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import {
  addressOf,
  type AppModule,
  appModules,
  compiledFiles,
  compiledName,
  keptBatch,
  keptPackage,
  servedAppModule,
  servedModule,
  sourcesOf,
} from './file.ts'
import { compiled } from './strip.ts'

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

test('a source two paths hold compiles once, under one name', async () => {
  let { ran, compile } = counting()
  let { names, fresh } = await compiledFiles(
    await sourcesOf([
      { path: 'a/x.ts', source: 'export let n: number = 1' },
      { path: 'b/y.ts', source: 'export let n: number = 1' },
    ]),
    compile,
  )
  assertEquals(ran.length, 1)
  assertEquals(names.get('a/x.ts'), names.get('b/y.ts'))
  assertEquals([...fresh.values()], ['export let n = 1'])
})

test('output the release before kept is taken at its word', async () => {
  let { ran, compile } = counting()
  let files = [
    { path: 'main.ts', source: "import './view.ts'\nlet a: number = 1" },
    { path: 'view.ts', source: 'export let b = 2' },
  ]
  let before = await compiledFiles(await sourcesOf(files), compile)
  ran.length = 0
  let edited = [files[0], { path: 'view.ts', source: 'export let b = 3' }]
  let after = await compiledFiles(await sourcesOf(edited), compile, {
    known: new Set(before.names.values()),
  })
  assertEquals(ran, ['view.ts'])
  assertEquals([...after.fresh.keys()], [after.names.get('view.ts')])
  assertEquals(after.names.get('main.ts'), before.names.get('main.ts'))
  assertEquals(
    after.names.get('view.ts'),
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

test('a release keeps what it compiled in one write, and serves each module from it or alone', async () => {
  let store = bytes()
  let writes: string[] = []
  let put = store.put
  store.put = (key, value) => (writes.push(key), put(key, value))
  let a = 'a'.repeat(64), b = 'b'.repeat(64), old = 'c'.repeat(64)
  let batch = await keptBatch(
    store,
    new Map([[a, 'export let a = 1'], [b, 'export let b = 2']]),
  )
  assertEquals(writes.length, 1)
  await put(`app-modules/${old}.js`, new TextEncoder().encode('export {}'))
  let text = async (module: AppModule) =>
    await (await servedAppModule(store, module))?.text() ?? null
  assertEquals(await text({ name: b, batch }), 'export let b = 2')
  assertEquals(await text({ name: old }), 'export {}')
  assertEquals(await text({ name: old, batch }), null)
  assertEquals(await text({ name: '../secret', batch }), null)
})

let batched = async (names: string[], codes: string[]) => {
  let store = bytes()
  let batch = await keptBatch(
    store,
    new Map(names.map((name, i) => [name, codes[i]])),
  )
  return { store, batch: batch! }
}

let served = async (
  store: Parameters<typeof servedAppModule>[0],
  module: AppModule,
) => await (await servedAppModule(store, module))?.text() ?? null

test("a page's modules, asked for apart, read their batch once", async () => {
  let a = 'd'.repeat(64), b = 'e'.repeat(64)
  let { store, batch } = await batched([a, b], [
    'export let a = 1',
    'export let b = 2',
  ])
  let reads = 0
  let read = store.read
  store.read = (key) => (reads++, read(key))
  let texts = []
  for (let name of [a, b, a]) texts.push(await served(store, { name, batch }))
  assertEquals(texts, [
    'export let a = 1',
    'export let b = 2',
    'export let a = 1',
  ])
  assertEquals(reads, 1)
})

test('a batch read still under way for one ask never holds up another', async () => {
  let a = 'f'.repeat(64)
  let { store, batch } = await batched([a], ['export let a = 1'])
  let stuck = { read: () => new Promise<null>(() => {}) }
  void served(stuck, { name: a, batch })
  assertEquals(await served(store, { name: a, batch }), 'export let a = 1')
})

test('one pack reading several modules concurrently fetches their batch once', async () => {
  let a = '1'.repeat(64), b = '2'.repeat(64)
  let { store, batch } = await batched([a, b], [
    'export let a = 1',
    'export let b = 2',
  ])
  let reads = 0
  let read = appModules({ read: (key) => (reads++, store.read(key)) })
  assertEquals(
    await Promise.all([read({ name: a, batch }), read({ name: b, batch })]),
    [
      'export let a = 1',
      'export let b = 2',
    ],
  )
  assertEquals(reads, 1)
})
