import { assertEquals, assertNotEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { parse } from 'es-module-lexer/js'
import { compilePackage } from './compile.ts'
import { packageModules } from './package.ts'
import { Unexported } from './file.ts'
import { registry } from './registry_fixture_test.ts'

let installed = (files: Record<string, string>) => ({
  read: (path: string) => files[path] ?? null,
})

let importsOf = (code: string) =>
  [...new Set(parse(code)[0].flatMap((i) => i.n ?? []))].sort()

// A module run with each bare import it names given as a module's source.
let run = (code: string, bare: Record<string, string>) => {
  for (let [spec, source] of Object.entries(bare)) {
    let url = `data:text/javascript,${encodeURIComponent(source)}`
    code = code.replaceAll(JSON.stringify(spec), JSON.stringify(url))
  }
  return import(`data:text/javascript,${encodeURIComponent(code)}`)
}

let kit = installed({
  'node_modules/kit/package.json': JSON.stringify({
    type: 'module',
    exports: { '.': './index.js', './button': './button.js' },
  }),
  'node_modules/kit/index.js':
    "import { h } from 'preact'; import { store } from './store.js'; export let app = () => h(store)",
  'node_modules/kit/button.js':
    "import { store } from './store.js'; import { app } from 'kit'; export let button = () => [store, app]",
  'node_modules/kit/store.js': 'export let store = { n: 1 }',
})

test('each export is a module, and what they share is one chunk they import by its kept name', async () => {
  let { entries, modules, links } = await packageModules(
    kit,
    'kit',
    'npm:kit@1.0.0',
  )
  assertEquals(Object.keys(entries), ['kit', 'kit/button'])
  let chunks = Object.keys(modules).filter((name) =>
    !Object.values(entries).includes(name)
  )
  assertEquals(chunks.length, 1)
  assertEquals(importsOf(modules[entries.kit]), [`./${chunks[0]}`, 'preact'])
  // The package's own name stays bare, as the page's map resolves it.
  assertEquals(importsOf(modules[entries['kit/button']]), [
    `./${chunks[0]}`,
    'kit',
  ])
  // What each module imports statically, which a page preloads.
  assertEquals(links[entries['kit/button']], [`./${chunks[0]}`, 'kit'])
})

test("a package's modules are named by its key, so another version is another name", async () => {
  let one = await packageModules(kit, 'kit', 'npm:kit@1.0.0')
  assertEquals(await packageModules(kit, 'kit', 'npm:kit@1.0.0'), one)
  let two = await packageModules(kit, 'kit', 'npm:kit@1.0.1')
  assertNotEquals(two.entries.kit, one.entries.kit)
})

test('CommonJS exports its names, and requires another package as a bare import', async () => {
  let installedDom = installed({
    'node_modules/dom/package.json': JSON.stringify({ main: 'index.js' }),
    'node_modules/dom/index.js':
      "var react = require('react'); exports.render = function () { return react.h() }",
  })
  let { entries, modules } = await packageModules(
    installedDom,
    'dom',
    'npm:dom@1.0.0',
  )
  let code = modules[entries.dom]
  assertEquals(importsOf(code), ['react'])
  let dom = await run(code, { react: 'export let h = () => 42' })
  assertEquals([dom.render(), dom.default.render()], [42, 42])
})

test('CommonJS requires a Node built-in it does not depend on only when it runs, and one it does as an import', async () => {
  let csv = installed({
    'node_modules/csv/package.json': JSON.stringify({
      main: 'index.js',
      dependencies: { events: '3' },
    }),
    'node_modules/csv/index.js': "var E = require('events'); " +
      "exports.parse = function (s) { return s.split(',') }; " +
      "exports.stream = function () { return require('stream').Duplex }",
  })
  let { entries, modules } = await packageModules(csv, 'csv', 'npm:csv@1.0.0')
  let code = modules[entries.csv]
  assertEquals(importsOf(code), ['events'])
  let mod = await run(code, { events: 'export default 1' })
  assertEquals(mod.parse('a,b'), ['a', 'b'])
})

test('a script under "type": "module" is a module that exports nothing, as Node loads it', async () => {
  let umd = installed({
    'node_modules/md/package.json': JSON.stringify({
      type: 'module',
      exports: { '.': './index.js', './md.min.js': './md.min.js' },
    }),
    'node_modules/md/index.js': 'export let md = 1',
    'node_modules/md/md.min.js':
      '!function(e){typeof exports=="object"?e(exports):e(globalThis.md={})}(function(e){e.md=1})',
  })
  let { entries, modules } = await packageModules(umd, 'md', 'npm:md@1.0.0')
  await run(modules[entries['md/md.min.js']], {})
  assertEquals((globalThis as { md?: { md: number } }).md?.md, 1)
})

test('an npm package compiles at its exact version, and nothing it imports is installed', async () => {
  let { get, asked } = registry({
    game: {
      '1.2.0': {
        'package.json': JSON.stringify({
          type: 'module',
          main: 'index.js',
          dependencies: { engine: '1' },
        }),
        'index.js': "import { tick } from 'engine'; export let game = tick",
      },
    },
  })
  let job = { package: { name: 'game', version: '1.2.0' }, origin: 'o' }
  let { entries, modules } = await compilePackage(job, { get })
  assertEquals(importsOf(modules[entries.game]), ['engine'])
  assertEquals(asked, ['game', 'game/-/1.2.0.tgz'])
  await assertRejects(
    () => compilePackage({ ...job, package: { name: 'game', version: '^1' } }),
    Error,
    'not an exact version',
  )
})

test('an npm module can assign to its URL and still starts at its package home', async () => {
  let { get } = registry({
    codec: {
      '1.0.0': {
        'package.json': '{"type":"module","exports":"./decode.js"}',
        'decode.js': `
          if (import.meta.url === undefined) import.meta.url = 'https://localhost'
          export let wasm = () => new URL('./decode.wasm', import.meta.url).href
          export let locate = (at) => {
            let next = at
            import.meta.url = next
          }
        `,
        'decode.wasm': new Uint8Array(),
      },
    },
  })
  let { entries, modules, tarballs } = await compilePackage({
    package: { name: 'codec', version: '1.0.0' },
    origin: 'https://y.test',
  }, { get })
  let [sha] = Object.keys(tarballs)
  let codec = await run(modules[entries.codec], {})
  assertEquals(codec.wasm(), `https://y.test/__packages/${sha}/decode.wasm`)
  codec.locate('https://example.test/codec/decode.js')
  assertEquals(codec.wasm(), 'https://example.test/codec/decode.wasm')
})

test("a toolkit package's resources are kept beside its modules, where its own URL finds them", async () => {
  let toolkit = {
    version: 'sha256:1',
    dependencies: {},
    files: {
      'package.json': JSON.stringify({ type: 'module', exports: './mod.ts' }),
      'mod.ts':
        "export let sheet: string = new URL('./look.css', import.meta.url).href",
    },
    resources: { 'look.css': 'a{}' },
  }
  let { entries, modules } = await compilePackage({
    package: { name: '@yaks/look', version: 'sha256:1', toolkit },
    origin: 'o',
  })
  let at = 'https://yaks.app/__m/'
  let { sheet } = await import(
    `data:text/javascript,${
      encodeURIComponent(
        modules[entries['@yaks/look']].replaceAll(
          'import.meta.url',
          `"${at}x.js"`,
        ),
      )
    }`
  )
  assertEquals(modules[sheet.slice(at.length)], 'a{}')
})

test("a pattern export's subpath compiles alone, its imports of the package's exports bare", async () => {
  let three = installed({
    'node_modules/three/package.json': JSON.stringify({
      type: 'module',
      exports: { '.': './build/three.js', './addons/*': './examples/jsm/*' },
    }),
    'node_modules/three/build/three.js': 'export let Vector3 = class {}',
    'node_modules/three/examples/jsm/controls/Orbit.js':
      "import { Vector3 } from 'three'; import { damp } from '../math/damp.js'; export let Orbit = () => [Vector3, damp]",
    'node_modules/three/examples/jsm/math/damp.js': 'export let damp = 0.5',
  })
  let spec = 'three/addons/controls/Orbit.js'
  let { entries, modules, imports } = await packageModules(
    three,
    'three',
    'three@1.0.0/addons/controls/Orbit.js',
    { subpath: spec },
  )
  assertEquals([Object.keys(entries), imports], [[spec], ['three']])
  let orbit = await run(modules[entries[spec]], {
    three: 'export let Vector3 = 3',
  })
  assertEquals(orbit.Orbit(), [3, 0.5])
  await assertRejects(
    () => packageModules(three, 'three', 'k', { subpath: 'three/addons/x.js' }),
    Unexported,
  )
})

test('a folder export is no entry, and a path under it is still importable', async () => {
  let lib = installed({
    'node_modules/lib/package.json': JSON.stringify({
      type: 'module',
      exports: { '.': './index.js', './*': './*', './': './' },
    }),
    'node_modules/lib/index.js': 'export let a = 1',
    'node_modules/lib/other.js': 'export let b = 2',
  })
  let { entries } = await packageModules(lib, 'lib', 'npm:lib@1.0.0')
  assertEquals(Object.keys(entries), ['lib'])
  let other = await packageModules(lib, 'lib', 'npm:lib@1.0.0/other.js', {
    subpath: 'lib/other.js',
  })
  assertEquals(Object.keys(other.entries), ['lib/other.js'])
})

test('a package with no script entry, only declarations, compiles to no modules', async () => {
  let types = installed({
    'node_modules/@types/geojson/package.json': JSON.stringify({
      name: '@types/geojson',
      types: 'index.d.ts',
    }),
    'node_modules/@types/geojson/index.d.ts': 'export type Point = {}',
  })
  assertEquals(
    await packageModules(
      types,
      '@types/geojson',
      'npm:@types/geojson@7946.0.16',
    ),
    { entries: {}, modules: {}, imports: [], links: {} },
  )
})
