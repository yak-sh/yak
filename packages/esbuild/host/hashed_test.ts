// A release's pages packed together (./hashed.ts `packsFor`).
import { equal, ok, test, throws } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import {
  addressOf,
  appModules,
  heldIn,
  MODULES,
  Unexported,
} from '@yaks/esbuild/file'
import { specifiersOf } from '@yaks/esbuild/link'
import {
  compiledModules,
  type Hashed,
  hashedModules,
  type Modules,
  packsFor,
  repairable,
  serverModules,
} from './hashed.ts'
import { IMPORTS } from './built.ts'
import { Unpacked } from './packs.ts'

let a = { sha: '', original: '', type: '' }
let assets = {
  'main.ts': { ...a, module: 'm' },
  'about.ts': { ...a, module: 'n' },
  'odd.ts': { ...a, module: 'o' },
}

// A pack of each root as its own file, or a refusal where it reaches
// `odd.ts`.
let bundle = ({ roots }: { roots: string[] }) => {
  if (roots.includes('odd.ts')) {
    return Promise.reject(new Unpacked('odd.ts computes'))
  }
  let files = roots.map((root, i) => [`pack-${i}.js`, root])
  return Promise.resolve({
    entries: Object.fromEntries(files.map(([file, root]) => [root, file])),
    files: Object.fromEntries(files),
    links: Object.fromEntries(files.map(([file]) => [file, []])),
  })
}

// The packs of `pages`, as each page's entries or its refusal, and the
// roots of each compile asked for.
let packed = async (pages: string[][]) => {
  let kept = new Map<string, Uint8Array>()
  let asked: string[][] = []
  let packs = await packsFor(
    {
      store: {
        read: (key) =>
          Promise.resolve(
            kept.get(key) ??
              (key.startsWith('packs/') ? null : new Uint8Array()),
          ),
        put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
      },
      bundle: (job) => (asked.push(job.roots), bundle(job)),
    },
    pages,
    assets,
  )
  return {
    asked,
    packs: packs.map((p) => p && ('refused' in p ? p : Object.keys(p.entries))),
  }
}

test('a release’s pages pack in one compile, and one that will not pack leaves the others packed', async () => {
  equal(await packed([['main.ts'], ['about.ts']]), {
    asked: [['about.ts', 'main.ts']],
    packs: [['main.ts'], ['about.ts']],
  })
  equal(await packed([['main.ts'], ['odd.ts']]), {
    asked: [['main.ts', 'odd.ts'], ['main.ts'], ['odd.ts']],
    packs: [['main.ts'], { refused: 'odd.ts computes' }],
  })
})

test('a page packed again after an edit reads its package modules in one read', async () => {
  let file = (c: string) => `${c.repeat(64)}.js`
  let kept = new Map<string, Uint8Array>(
    [file('a'), file('b')].map((name) => [
      MODULES + name,
      new TextEncoder().encode(`// ${name}`),
    ]),
  )
  for (let name of ['m', 'n']) {
    kept.set(`app-modules/${name}.js`, new TextEncoder().encode(name))
  }
  let reads: string[] = []
  let puts: string[] = []
  let packages: (Record<string, string> | undefined)[] = []
  let pack = async (module: string) => {
    reads.length = 0
    await packsFor(
      {
        store: {
          read: (
            key,
          ) => (reads.push(key), Promise.resolve(kept.get(key) ?? null)),
          has: (key) => Promise.resolve(kept.has(key)),
          put: (key, bytes) => {
            puts.push(key)
            return Promise.resolve(void kept.set(key, bytes))
          },
        },
        bundle: (job) => (packages.push(job.packages), bundle(job)),
      },
      [['main.ts']],
      {
        'main.ts': { ...a, module },
        [IMPORTS]: {
          ...a,
          graph: { [`/__m/${file('a')}`]: [], [`/__m/${file('b')}`]: [] },
        },
      },
    )
    return reads.filter((key) => key.startsWith(MODULES)).length
  }
  equal([await pack('m'), await pack('n')], [2, 0])
  // Both packs made the same file, which is written once.
  equal(puts.filter((key) => key.startsWith('app-modules/')).length, 1)
  equal(packages[1], packages[0])
  equal(packages[0], {
    [`/__m/${file('a')}`]: `// ${file('a')}`,
    [`/__m/${file('b')}`]: `// ${file('b')}`,
  })
})

test('hashed pages load text modules of public files and keep server text private', async () => {
  let sources: Record<string, string> = {
    'package.json': JSON.stringify({
      dependencies: { '@yaks/kit': 'platform' },
    }),
    'wrangler.jsonc': JSON.stringify({
      assets: { public: ['style.css', 'seed.json'] },
    }),
    'browser.js': `import kit from '@yaks/kit/derived.css' with { type: 'text' }
import local from './style.css' with /* } */ { /* } */ type: 'text', }
export default kit + local`,
    'worker.js': `import config from './private.txt' with { type: 'text' }
import seed from './seed.json' with { type: 'text' }
export default config + seed`,
    'style.css': 'p { color: orange }',
    'private.txt': 'only the worker reads this',
    'seed.json': '[]',
  }
  let kept = new Map<string, Uint8Array>()
  let modules: Modules = {
    compile: (_, code) => code,
    store: {
      read: (key) => Promise.resolve(kept.get(key) ?? null),
      has: (key) => Promise.resolve(kept.has(key)),
      put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
    },
    catalog: async () => ({
      '@yaks/kit': {
        files: {
          'package.json': JSON.stringify({
            exports: { './*.css': './*.css' },
          }),
          'derived.css': 'b { color: red }',
        },
        dependencies: {},
        version: `sha256:${await addressOf('kit')}`,
      },
    }),
    pack: () =>
      Promise.resolve({
        entries: {},
        modules: {},
        imports: [],
        links: {},
      }),
    origin: 'https://platform.test',
    published: () => Promise.resolve(new Set(['style.css'])),
    pages: () => Promise.resolve([]),
  }
  let read = (path: string) => Promise.resolve(sources[path] ?? null)
  let release = async (previous?: Hashed) => {
    let files = Object.fromEntries(
      await Promise.all(
        Object.entries(sources).map(
          async ([path, code]) => [path, await addressOf(code)],
        ),
      ),
    )
    let hashed = (await hashedModules(modules, files, read, previous))!
    let code = (await appModules(modules.store)(
      heldIn(hashed.batches, hashed.modules['browser.js']),
    ))!
    let imports = specifiersOf(code).map((spec) => hashed.imports[spec])
    let values = imports.map((url) =>
      new TextDecoder().decode(kept.get(MODULES + url.split('/').pop()))
    )
    return { hashed, imports, values, files }
  }
  let one = await release()
  equal(one.values, [
    'export default "b { color: red }"',
    'export default "p { color: orange }"',
  ])
  equal(Object.keys(one.hashed.imports).length, 2)
  let upload = await serverModules(
    modules,
    one.hashed,
    'worker.js',
    one.files,
    (path) => Promise.resolve(sources[path]),
  )
  equal(
    upload?.modules.find((module) => module.name == 'private.txt')?.code,
    'export default "only the worker reads this"',
  )
  equal(
    upload?.modules.find((module) => module.name == 'seed.json')?.code,
    'export default "[]"',
  )
  sources['style.css'] = 'p { color: blue }'
  let two = await release(one.hashed)
  equal(two.values, [one.values[0], 'export default "p { color: blue }"'])
  equal(two.imports[0], one.imports[0])
  ok(two.imports[1] != one.imports[1])
  equal(Object.keys(two.hashed.imports).length, 2)
})

test('a copy of a release takes its packages as that release compiled them', async () => {
  let sources: Record<string, string> = {
    'package.json': JSON.stringify({
      dependencies: { '@yaks/kit': 'platform' },
    }),
    'main.js': `import { h } from '@yaks/kit'\nh()`,
  }
  let kept = new Map<string, Uint8Array>()
  let kit = async (text: string) => ({
    '@yaks/kit': {
      files: { 'package.json': '{}' },
      dependencies: {},
      version: `sha256:${await addressOf(text)}`,
    },
  })
  let catalog = await kit('one')
  let modules: Modules = {
    compile: (_, code) => code,
    store: {
      read: (key) => Promise.resolve(kept.get(key) ?? null),
      has: (key) => Promise.resolve(kept.has(key)),
      put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
    },
    catalog: () => Promise.resolve(catalog),
    pack: ({ version }) => {
      let file = `${version.slice(7)}.js`
      return Promise.resolve({
        entries: { '@yaks/kit': file },
        modules: { [file]: 'export let h = () => {}' },
        imports: [],
        links: {},
      })
    },
    origin: 'https://platform.test',
    published: () => Promise.resolve(new Set<string>()),
    pages: () => Promise.resolve([]),
  }
  let files = Object.fromEntries(
    await Promise.all(
      Object.entries(sources).map(
        async ([path, code]) => [path, await addressOf(code)],
      ),
    ),
  )
  let release = async (previous?: Hashed) =>
    (await hashedModules(
      modules,
      files,
      (path) => Promise.resolve(sources[path]),
      previous,
    ))!.imports
  let published = (await hashedModules(
    modules,
    files,
    (path) => Promise.resolve(sources[path]),
  ))!
  let copy = { ...published, pinned: true }
  catalog = await kit('two')
  equal(await release(copy), published.imports)
  ok((await release(published))['@yaks/kit'] != published.imports['@yaks/kit'])
  // Nor does a package the platform has since dropped reach the copy.
  catalog = {} as typeof catalog
  equal(await release(copy), published.imports)
})

test('a release that locked two versions of React is made again at one', async () => {
  let kept = new Map<string, Uint8Array>()
  let asked: Record<string, string>[] = []
  let modules: Modules = {
    compile: (_, code) => code,
    store: {
      read: (key) => Promise.resolve(kept.get(key) ?? null),
      has: (key) => Promise.resolve(kept.has(key)),
      put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
    },
    catalog: () => Promise.resolve({}),
    resolve: (want) => (asked.push(want), Promise.resolve(want)),
    pack: async ({ name, version }) => {
      let file = `${await addressOf(`${name}@${version}`)}.js`
      return {
        entries: { [name]: file },
        modules: { [file]: `export let v = '${version}'` },
        imports: [],
        links: {},
      }
    },
    origin: 'https://platform.test',
    published: () => Promise.resolve(new Set<string>()),
    pages: () => Promise.resolve([]),
  }
  let make = async (dependencies: Record<string, string>) => {
    let sources: Record<string, string> = {
      'package.json': JSON.stringify({ dependencies }),
      'package-lock.json': JSON.stringify({
        packages: {
          'node_modules/react': { version: '19.3.0' },
          'node_modules/react-dom': { version: '19.3.1' },
        },
      }),
      'main.js': `import 'react'\nimport 'react-dom'`,
    }
    let files = Object.fromEntries(
      await Promise.all(
        Object.entries(sources).map(
          async ([path, code]) => [path, await addressOf(code)],
        ),
      ),
    )
    return (await hashedModules(
      modules,
      files,
      (path) => Promise.resolve(sources[path] ?? null),
    ))!
  }
  let one = await make({ react: '^19.3.0', 'react-dom': '^19.3.0' })
  equal(asked, [{ 'react-dom': '19.3.0' }])
  equal(JSON.parse(one.basis)[0], ['react-dom@19.3.0', 'react@19.3.0'])
  let lock = JSON.parse(one.lock!).packages
  equal(lock['node_modules/react-dom'].version, '19.3.0')
  equal(repairable(one.basis), false)
  // Ranges the app itself keeps apart are not made again on every page.
  let apart = await make({ react: '19.3.0', 'react-dom': '19.3.1' })
  equal(repairable(apart.basis), false)
})

test('a script that does not parse refuses its compile as the app’s to fix', async () => {
  let modules = {
    compile: () => {
      throw new SyntaxError('Unexpected token (82:2)')
    },
    store: { put: () => Promise.resolve() },
  } as unknown as Modules
  let files = [{ path: 'main.ts', address: 'a', read: () => 'let n: = 1' }]
  let no = await throws(
    () => compiledModules(modules, files),
    'main.ts does not parse: Unexpected token (82:2)',
  )
  ok(no instanceof CallError && no.code == 'arguments')
})

test('a server upload asks for every module at once, and an edit reads no kept text again', async () => {
  let sources: Record<string, string> = {
    'package.json': JSON.stringify({
      dependencies: { '@yaks/kit': 'platform' },
    }),
    'wrangler.jsonc': JSON.stringify({ assets: { public: ['style.css'] } }),
    'worker.js': `import style from './style.css' with { type: 'text' }
import secret from './private.txt' with { type: 'text' }
export default () => import('./late.js').then(() => style + secret)`,
    'late.js': `import '@yaks/kit'`,
    'style.css': 'p { color: orange }',
    'private.txt': 'only the worker reads this',
  }
  let kept = new Map<string, Uint8Array>()
  let log: string[] = [], looked: string[] = [], read: string[] = []
  let modules: Modules = {
    compile: (_, code) => code,
    store: {
      read: async (key) => {
        log.push(`ask ${key}`)
        await Promise.resolve()
        log.push(`answer ${key}`)
        return kept.get(key) ?? null
      },
      has: (key) => (looked.push(key), Promise.resolve(kept.has(key))),
      put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
    },
    catalog: async () => ({
      '@yaks/kit': {
        files: { 'package.json': '{}' },
        dependencies: {},
        version: `sha256:${await addressOf('kit')}`,
      },
    }),
    pack: () =>
      Promise.resolve({
        entries: { '@yaks/kit': 'a.js' },
        modules: {
          'a.js': `import './b.js'`,
          'b.js': `import './c.js'`,
          'c.js': 'export {}',
        },
        imports: [],
        links: { 'a.js': ['./b.js'], 'b.js': ['./c.js'], 'c.js': [] },
      }),
    origin: 'https://platform.test',
    published: () => Promise.resolve(new Set(['style.css'])),
    pages: () => Promise.resolve([]),
  }
  let source = (path: string) => (read.push(path), sources[path])
  let release = async (previous?: Hashed, server?: string) => {
    let files = Object.fromEntries(
      await Promise.all(
        Object.entries(sources).map(
          async ([path, code]) => [path, await addressOf(code)],
        ),
      ),
    )
    let hashed = (await hashedModules(
      modules,
      files,
      (path) => Promise.resolve(sources[path] ?? null),
      previous,
    ))!
    log.length = 0
    let upload = (await serverModules(
      modules,
      hashed,
      'worker.js',
      files,
      (path) => Promise.resolve(source(path)),
      server,
    ))!
    return { hashed, upload }
  }
  let one = await release()
  let packaged = log.filter((line) => line.includes(` ${MODULES}`))
  // The kit's three modules, a level apart, and the public file's text.
  equal(packaged.map((line) => line.split(' ')[0]), [
    ...Array(4).fill('ask'),
    ...Array(4).fill('answer'),
  ])
  equal(read, ['private.txt'])
  looked.length = read.length = 0
  sources['worker.js'] += '\n// edited'
  let two = await release(one.hashed, one.upload.server)
  equal(looked, [])
  equal(read, [])
  equal(log.filter((line) => line.startsWith(`ask ${MODULES}`)), [])
  equal(
    two.upload.modules.map((module) => module.code).filter((code) =>
      code.startsWith('export default "')
    ).sort(),
    [
      'export default "only the worker reads this"',
      'export default "p { color: orange }"',
    ],
  )
})

test('an edit to a worker renames the script that starts it, and compiles only the worker', async () => {
  let sources: Record<string, string> = {
    'main.js': "new Worker(new URL('./grow.js', import.meta.url))",
    'grow.js': 'postMessage(1)',
  }
  let kept = new Map<string, Uint8Array>()
  let compiled: string[] = []
  let modules: Modules = {
    compile: (path, code) => (compiled.push(path), code),
    store: {
      read: (key) => Promise.resolve(kept.get(key) ?? null),
      has: (key) => Promise.resolve(kept.has(key)),
      put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
    },
    catalog: () => Promise.resolve({}),
    pack: () => Promise.reject(new Error('no packages')),
    origin: 'https://platform.test',
    published: () => Promise.resolve(new Set<string>()),
    pages: () => Promise.resolve([]),
  }
  let release = async (previous?: Hashed) => {
    compiled.length = 0
    let files = Object.fromEntries(
      await Promise.all(
        Object.entries(sources).map(
          async ([path, code]) => [path, await addressOf(code)],
        ),
      ),
    )
    let hashed = (await hashedModules(
      modules,
      files,
      (path) => Promise.resolve(sources[path] ?? null),
      previous,
    ))!
    let main = await appModules(modules.store)(
      heldIn(hashed.batches, hashed.modules['main.js']),
    )
    ok(main!.includes(`./grow.js?v=${hashed.linking!.workers['grow.js']}`))
    return hashed
  }
  let one = await release()
  let same = await release(one)
  equal([compiled, same.modules], [[], one.modules])
  sources['grow.js'] = 'postMessage(2)'
  let two = await release(same)
  equal(compiled, ['grow.js'])
  ok(two.modules['main.js'] != one.modules['main.js'])
})

test('a page importing a toolkit path no browser is offered refuses the release, and a comment, a type or a test does not', async () => {
  let { compiled } = await import('../strip.ts')
  let kept = new Map<string, Uint8Array>()
  let modules: Modules = {
    compile: compiled,
    store: {
      read: (key) => Promise.resolve(kept.get(key) ?? null),
      has: (key) => Promise.resolve(kept.has(key)),
      put: (key, bytes) => Promise.resolve(void kept.set(key, bytes)),
    },
    catalog: async () => ({
      '@yaks/kit': {
        files: { 'package.json': '{}' },
        dependencies: {},
        version: `sha256:${await addressOf('kit')}`,
      },
    }),
    pack: ({ subpath }) =>
      subpath ? Promise.reject(new Unexported(subpath)) : Promise.resolve({
        entries: { '@yaks/kit': 'a.js' },
        modules: { 'a.js': 'export {}' },
        imports: [],
        links: { 'a.js': [] },
      }),
    origin: 'https://platform.test',
    published: () => Promise.resolve(new Set<string>()),
    pages: () => Promise.resolve(['index.html']),
  }
  let release = async (lib: string, previous?: Hashed, more = {}) => {
    let sources: Record<string, string> = {
      'package.json': '{"dependencies":{"@yaks/kit":"platform"}}',
      'index.html': '<script type="module" src="./main.ts"></script>',
      'main.ts': "import './lib.ts'\nimport '@yaks/kit'",
      'lib.ts': lib,
      'lib_test.ts': "import '@yaks/testing'",
      ...more,
    }
    let files = Object.fromEntries(
      await Promise.all(
        Object.entries(sources).map(
          async ([path, code]) => [path, await addressOf(code)],
        ),
      ),
    )
    return (await hashedModules(
      modules,
      files,
      (path) => Promise.resolve(sources[path] ?? null),
      previous,
    ))!
  }
  let words = 'could not compile lib.ts:\nlib.ts: @yaks/kit/nothing: the ' +
    "platform's @yaks/kit has no such browser export; it exports @yaks/kit."
  let one = await release(
    "// import '@yaks/kit/nothing'\n" +
      "import type { A } from '@yaks/kit/nothing'\n" +
      "import { type B } from '@yaks/kit/nothing'\nexport let n: A | B = 1",
  )
  for (let previous of [undefined, one]) {
    for (
      let code of [
        "import '@yaks/kit/nothing'",
        "let later = () => import('@yaks/kit/nothing')",
      ]
    ) {
      let no = await throws(() => release(code, previous), words)
      ok(no instanceof CallError && no.code == 'arguments')
    }
  }
  // A worker a page starts has no page's map to name it.
  await throws(
    () =>
      release("new Worker(new URL('./w.ts', import.meta.url))", one, {
        'index.html':
          '<script type="importmap">{"imports":{"@yaks/kit/nothing":"/x.js"}}' +
          '</script><script type="module" src="./main.ts"></script>',
        'w.ts': "import '@yaks/kit/nothing'",
      }),
    'w.ts: @yaks/kit/nothing: ',
  )
})
