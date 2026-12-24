import { assertEquals, assertNotEquals } from '@std/assert'
import { test } from '@yaks/testing'
import type { Keep } from './file.ts'
import { type Linking, linkNames, linkWorkers, serverUpload } from './link.ts'

let M = 'https://y/__m/'

// A release: each script's compiled text by path (its module's name is the
// text's own), and package modules by address.
let made = (
  scripts: Record<string, string>,
  packages: Record<string, string> = {},
  imports: Record<string, string> = {},
) => {
  let held = new Map<string, string>()
  let reads: string[] = []
  let keep: Keep = {
    has: (name) => Promise.resolve(held.has(name)),
    put: (name, code) => (held.set(name, code), Promise.resolve()),
  }
  let modules = Object.fromEntries(
    Object.entries(scripts).map(([path, code]) => [path, `n(${code})`]),
  )
  let read = (node: string) => {
    reads.push(node)
    return Promise.resolve(
      node.startsWith('./') ? scripts[node.slice(2)] : packages[node],
    )
  }
  let source = (
    path: string,
  ) => (reads.push(path), Promise.resolve(scripts[path]))
  return { held, reads, keep, read, source, release: { modules, imports } }
}

let link = (
  m: ReturnType<typeof made>,
  previous?: { modules: Record<string, string>; linking: Linking },
) =>
  linkWorkers({ ...m.release }, {
    source: m.source,
    read: m.read,
    keep: () => m.keep,
    previous: previous && { ...m.release, ...previous },
  })

let app = {
  'main.ts': "let w = new Worker(new URL('./w/grow.ts', import.meta.url))",
  'w/grow.ts': "import { a } from '../lib/a.ts'\nimport { h } from 'p'",
  'lib/a.ts': "export let a = 1\nlet late = () => import('./b.ts')",
  'lib/b.ts': 'export let b = 2',
}
let pkgs = {
  [`${M}p.js`]: "import './c.js'\nimport { q } from 'q'",
  [`${M}c.js`]: 'export let c = 1',
  [`${M}q.js`]: 'export let q = 1',
}
let map = { p: `${M}p.js`, q: `${M}q.js` }

test('a worker links every module it reaches to the addresses a map would give', async () => {
  let m = made(app, pkgs, map)
  let linked = await link(m)
  let entry = linked.workers['w/grow.ts']
  let grow = m.held.get(entry)!
  let a = linked.linked['./lib/a.ts']
  let p = linked.linked[`${M}p.js`]
  assertEquals(
    grow,
    `import { a } from '../lib/a.ts?v=${a}'\nimport { h } from '${M}${p}.js'`,
  )
  assertEquals(
    m.held.get(a),
    `export let a = 1\nlet late = () => import("./b.ts?v=${
      linked.linked['./lib/b.ts']
    }")`,
  )
  // A package module reaching no bare specifier is itself; one that does is
  // linked, its own modules at their addresses.
  assertEquals(linked.linked[`${M}c.js`], undefined)
  assertEquals(m.held.get(p), `import '${M}c.js'\nimport { q } from '${M}q.js'`)
  assertEquals(Object.keys(linked.starts), ['./main.ts'])
})

test('a script names the workers it starts by their linked modules, and so does a worker', async () => {
  let scripts = {
    'main.ts': "import './x.ts'\n" +
      "new Worker(new URL('./w/grow.ts?a=1#b', import.meta.url))",
    'x.ts': '',
    'w/grow.ts': "new Worker(new URL('./more.ts', import.meta.url))",
    'w/more.ts': 'postMessage(1)',
  }
  let m = made(scripts)
  let was = await link(m)
  let { compiled, named } = was.starters!['main.ts']
  assertEquals(compiled, m.release.modules['main.ts'])
  assertEquals(
    m.held.get(named),
    `import './x.ts'\nnew Worker(new URL("./w/grow.ts?v=${
      was.workers['w/grow.ts']
    }&a=1#b", import.meta.url))`,
  )
  assertEquals(
    m.held.get(was.workers['w/grow.ts']),
    `new Worker(new URL("./more.ts?v=${
      was.workers['w/more.ts']
    }", import.meta.url))`,
  )
  // An edit to what a worker starts reaches the page's script.
  let edited = made({ ...scripts, 'w/more.ts': 'postMessage(2)' })
  let now = await link(edited, { modules: m.release.modules, linking: was })
  assertEquals(now.starters!['main.ts'].compiled, compiled)
  assertNotEquals(now.starters!['main.ts'].named, named)
})

test('an edit relinks only what reaches it, and reads only what changed', async () => {
  let first = made(app, pkgs, map)
  let was = await link(first)
  let edited = made({ ...app, 'lib/b.ts': 'export let b = 3' }, pkgs, map)
  for (let [name, code] of first.held) await edited.keep.put(name, code)
  let now = await link(edited, { modules: first.release.modules, linking: was })
  assertEquals(
    edited.reads.sort(),
    ['./lib/b.ts', './lib/a.ts', './w/grow.ts', './main.ts', 'lib/b.ts'].sort(),
  )
  assertEquals(now.linked[`${M}p.js`], was.linked[`${M}p.js`])
  assertNotEquals(now.workers['w/grow.ts'], was.workers['w/grow.ts'])
})

test('a release starting no worker links nothing and says what each script starts', async () => {
  let m = made({ 'main.ts': 'export let n = 1' })
  assertEquals(await link(m), {
    workers: {},
    starts: {},
    specs: {},
    linked: {},
  })
})

test('a cycle is named together, and the same graph names the same', async () => {
  let edges = {
    './a.ts': { './b.ts': './b.ts' },
    './b.ts': { './a.ts': './a.ts' },
  }
  let own = () => true
  let one = await linkNames(['./a.ts'], edges, (n) => n, own)
  let two = await linkNames(['./b.ts'], edges, (n) => n, own)
  assertEquals(one, two)
  assertNotEquals(one.get('./a.ts'), one.get('./b.ts'))
})

// A file the app holds as it is, which no module compiles.
let raw: Record<string, string> = { 't.txt': 'a "line"', 'w.json': '{"a":1}' }

let server = (scripts: Record<string, string>, files: string[] = []) => {
  let m = made(scripts, pkgs, map)
  return serverUpload(
    'worker.ts',
    m.release,
    new Set([...Object.keys(scripts), ...files]),
    m.read,
    (path) => Promise.resolve(raw[path]),
  )
}

test("a server source uploads its modules by name, linked to its packages'", async () => {
  assertEquals(
    await server(
      {
        'worker.ts':
          "import { a } from './lib/a.ts'\nimport { h } from 'p'\nimport 'cloudflare:workers'\nimport w from './x.wasm'",
        'lib/a.ts': "import { q } from 'q'",
      },
      ['x.wasm'],
    ),
    {
      modules: [
        {
          name: 'worker.ts',
          code:
            "import { a } from './lib/a.ts'\nimport { h } from './__m/p.js'\nimport 'cloudflare:workers'\nimport w from './x.wasm'",
        },
        { name: 'lib/a.ts', code: "import { q } from '../__m/q.js'" },
        {
          name: '__m/p.js',
          code: "import './c.js'\nimport { q } from './q.js'",
        },
        { name: '__m/q.js', code: 'export let q = 1' },
        { name: '__m/c.js', code: 'export let c = 1' },
      ],
      carry: ['x.wasm'],
    },
  )
})

test('an uploaded package module can change its URL through import.meta', async () => {
  let path = M + 'codec.js'
  let fixture = made({ 'worker.ts': "import 'codec'" }, {
    [path]: String.raw`
      let __yaks_met\u0061 = 42
      export let start = import.meta.url
      let meta = import.meta
      meta.url = 'https://example.test/other.js'
      export let end = import.meta.url
    `,
  }, { codec: path })
  let built = await serverUpload(
    'worker.ts',
    fixture.release,
    new Set(['worker.ts']),
    fixture.read,
    fixture.source,
  )
  let code = built?.modules.find(({ name }) => name == '__m/codec.js')?.code
  if (!code) throw new Error('missing the uploaded package')
  let { start, end } = await import(
    `data:text/javascript,${encodeURIComponent(code)}`
  )
  assertEquals(start, path)
  assertEquals(end, 'https://example.test/other.js')
})

test('JSON and text a server source imports with their type upload as modules of their value', async () => {
  assertEquals(
    await server({
      'worker.ts': "import t from './t.txt' with { type: 'text' }\n" +
        "import w from './w.json' with { type: 'json' }",
    }, ['t.txt', 'w.json']),
    {
      modules: [
        {
          name: 'worker.ts',
          code: "import t from './t.txt'\nimport w from './w.json'",
        },
        { name: 't.txt', code: 'export default "a \\"line\\""' },
        { name: 'w.json', code: 'export default {"a":1}' },
      ],
      carry: [],
    },
  )
})

test("a package's file a server source imports with its type uploads as a module of its value, or needs the compiler where nothing holds it", async () => {
  let m = made(
    {
      'worker.ts': "import { a } from './lib/a.ts'\n" +
        "import b from '@yaks/ui/base.css' with { type: 'text' }",
      'lib/a.ts': "import c from '@yaks/ui/Card.css' with { type: 'text' }",
    },
    pkgs,
    map,
  )
  let upload = (held: Record<string, string>) =>
    serverUpload(
      'worker.ts',
      m.release,
      new Set(['worker.ts', 'lib/a.ts']),
      m.read,
      () => Promise.reject(new Error('read nothing raw')),
      (spec) => Promise.resolve(held[spec]),
    )
  assertEquals(
    await upload({
      '@yaks/ui/base.css': 'b{}',
      '@yaks/ui/Card.css': 'c{}',
    }),
    {
      modules: [
        {
          name: 'worker.ts',
          code: "import { a } from './lib/a.ts'\n" +
            "import b from './__m/@yaks/ui/base.css'",
        },
        { name: 'lib/a.ts', code: "import c from '../__m/@yaks/ui/Card.css'" },
        { name: '__m/@yaks/ui/base.css', code: 'export default "b{}"' },
        { name: '__m/@yaks/ui/Card.css', code: 'export default "c{}"' },
      ],
      carry: [],
    },
  )
  assertEquals(await upload({ '@yaks/ui/base.css': 'b{}' }), null)
})

test('a JavaScript server source that imports a file as text uploads it as a module of its text', async () => {
  let page = made({
    'worker.js': "import shell from './page.html' with { type: 'text' }",
  })
  assertEquals(
    await serverUpload(
      'worker.js',
      page.release,
      new Set(['worker.js', 'page.html']),
      page.read,
      () => Promise.resolve('<p>hi</p>'),
    ),
    {
      modules: [
        { name: 'worker.js', code: "import shell from './page.html'" },
        { name: 'page.html', code: 'export default "<p>hi</p>"' },
      ],
      carry: [],
    },
  )
})

test('a server source the compiler must build, or need not, is said so', async () => {
  assertEquals(await server({ 'worker.ts': "import 'nowhere'" }), null)
  // A module that does not parse: the compiler says where.
  assertEquals(
    await server({
      'worker.ts': "import { a } from './a.ts'",
      'a.ts': 'let a = {',
    }),
    null,
  )
  assertEquals(
    await server({
      'worker.ts': "import s from './s.css' with { type: 'css' }",
    }),
    null,
  )
  // A dynamic import of what nothing names fails only if it runs.
  assertEquals(
    (await server({ 'worker.ts': "let n: number = 1; import('nowhere')" }))
      ?.modules.length,
    1,
  )
  let plain = made({ 'worker.js': "import './a.js'", 'a.js': '' })
  assertEquals(
    await serverUpload(
      'worker.js',
      plain.release,
      new Set(['worker.js', 'a.js']),
      plain.read,
      () => Promise.reject(new Error('read nothing raw')),
    ),
    undefined,
  )
})

test('a server source imports its own script by none of its extension', async () => {
  assertEquals(
    await server({
      'worker.ts': "import { rsi } from './indicators'\nexport default rsi",
      'indicators.ts': 'export let rsi: number = 1',
    }),
    {
      modules: [
        {
          name: 'worker.ts',
          code: "import { rsi } from './indicators.ts'\nexport default rsi",
        },
        { name: 'indicators.ts', code: 'export let rsi: number = 1' },
      ],
      carry: [],
    },
  )
})
