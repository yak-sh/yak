import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert'
import {
  type Catalog,
  located,
  seed,
  together,
  type Toolkit,
} from './platform.ts'
import { lockfile, pins, reached, wanted } from './lock.ts'
import { satisfies } from 'semver'
import { compile } from './compile.ts'
import { Unplanned } from './dependencies.ts'

let digest = (n = 'a') => `sha256:${n.repeat(64)}`
let pkg = (dependencies: Record<string, string> = {}, n = 'a'): Toolkit => ({
  files: {
    'package.json': JSON.stringify({
      exports: { '.': './mod.ts' },
      dependencies,
    }),
    'mod.ts': 'export let n = 1',
  },
  dependencies,
  version: digest(n),
})
let files = (dependencies: Record<string, string>) => ({
  'package.json': JSON.stringify({ name: 'app', dependencies }),
  'main.ts': "import { n } from '@yaks/client'",
})

let catalog: Catalog = {
  '@yaks/client': pkg({ '@yaks/graph': 'platform', preact: '^10' }),
  '@yaks/graph': pkg(
    { '@yaks/client': 'platform', 'is-plain-object': '^5' },
    'b',
  ),
  '@yaks/unused': pkg({ missing: 'latest' }),
}

test('seed closes toolkit dependencies and exposes npm transitives as roots', () => {
  let input = files({ '@yaks/client': 'platform', preact: '^10.20.0' })
  let got = seed(input, catalog)
  assertEquals(got.platform, {
    '@yaks/client': digest(),
    '@yaks/graph': digest('b'),
  })
  assertEquals(Object.keys(got.dependencies).sort(), [
    'is-plain-object',
    'preact',
  ])
  assertEquals(got.dependencies['is-plain-object'], '^5')
  assertEquals(satisfies('10.26.4', got.dependencies.preact), true)
  assertEquals(satisfies('10.19.0', got.dependencies.preact), false)
  assertEquals(satisfies('11.0.0', got.dependencies.preact), false)
  assertEquals(
    got.files['node_modules/@yaks/client/mod.ts'],
    'export let n = 1',
  )
  assertEquals(
    got.files['node_modules/@yaks/graph/package.json'],
    catalog['@yaks/graph'].files['package.json'],
  )
  assertEquals(Object.keys(got.files).some((p) => p.includes('unused')), false)
  assertEquals(Object.keys(input), ['package.json', 'main.ts'])
})

test('seed refuses absent toolkit roots and transitives before npm installation', () => {
  for (
    let path of ['node_modules/preact/mod.js', './node_modules/preact/mod.js']
  ) {
    assertThrows(
      () => seed({ [path]: 'private source' }, catalog),
      Error,
      'reserved package namespace',
    )
  }
  assertThrows(
    () => seed(files({ '@yaks/missing': 'platform' }), catalog),
    Error,
    '@yaks/missing: missing',
  )
  assertThrows(
    () =>
      seed(files({ '@yaks/client': 'platform' }), {
        '@yaks/client': pkg({ '@yaks/missing': 'platform' }),
      }),
    Error,
    '@yaks/missing: missing',
  )
})

test('only compiler-owned toolkit dependencies accept the platform version', () => {
  for (let version of ['0.2.10', '^0.2', 'latest', digest()]) {
    assertThrows(
      () => seed(files({ '@yaks/client': version }), catalog),
      Unplanned,
      'package.json: @yaks/client: use "platform"',
    )
  }
  assertThrows(
    () => seed(files({ preact: 'platform' }), catalog),
    Unplanned,
    'Use an npm version or range for preact',
  )
  let faulty = assertThrows(
    () =>
      seed(files({ '@yaks/client': 'platform' }), {
        '@yaks/client': pkg({ react: 'platform' }),
      }),
    Error,
    '@yaks/client: react: only @yaks toolkit packages use "platform"',
  )
  assertEquals(faulty instanceof Unplanned, false)
  assertThrows(
    () =>
      seed(files({ '@yaks/client': 'platform' }), {
        '@yaks/client': pkg({ '@yaks/graph': '^0.2' }),
        '@yaks/graph': pkg(),
      }),
    Error,
    '@yaks/graph: use "platform"',
  )
})

test('seed does not load an unused catalog and preserves ordinary npm asks', () => {
  let input = files({ preact: '^10' })
  assertEquals(seed(input, catalog), {
    files: input,
    dependencies: { preact: '^10' },
    jsxImportSource: 'preact',
    platform: {},
    assets: {},
    notes: [],
  })
  assertEquals(seed({ 'main.ts': 'export {}' }, {}), {
    files: { 'main.ts': 'export {}' },
    dependencies: {},
    platform: {},
    assets: {},
    notes: [],
  })
})

test('toolkit dependencies can supply the renderer of an existing app', () => {
  let local = {
    ...catalog,
    '@yaks/kit': pkg({ 'react': '^19' }),
    '@yaks/preact': {
      ...pkg(),
      renderer: {
        dependency: 'preact',
        unless: 'react',
        aliases: { react: 'preact/compat' },
      },
    },
  }
  let dependencies = { '@yaks/client': 'platform', '@yaks/kit': 'platform' }
  let legacy = seed(files(dependencies), local)
  assertEquals(legacy.jsxImportSource, 'preact')
  assertEquals(legacy.aliases?.react, 'preact/compat')
  assertEquals(legacy.dependencies.react, undefined)

  let react = seed(files({ ...dependencies, react: '^19' }), local)
  assertEquals(react.jsxImportSource, 'react')
  assertEquals(react.aliases, undefined)
  assertEquals(react.dependencies.react, '^19')
})

test('a range many toolkits ask for stays the size of one ask', () => {
  let ask = '^18.3.0 || ^19.0.0'
  let one = together('react', ask, `${ask} || ^18.3.0`)
  let range = one
  for (let i = 0; i < 20; i++) range = together('react', range, ask)
  assertEquals(range, one)
})

test('together finds one version for two asks, or refuses', () => {
  let cases: [string, string, string | null][] = [
    ['18.2.0', '18.2.0', '18.2.0'],
    ['^10', '^10.20.0', '>=10.20.0 <11.0.0-0'],
    ['^18.3.0 || ^19.0.0', '^19.3.0', '>=19.3.0 <20.0.0-0'],
    ['>=1.2.0', '<3.0.0', '>=1.2.0 <3.0.0'],
    ['*', '^2.0.0', '>=2.0.0 <3.0.0-0'],
    ['18.0.6', '18.2.0', '18.2.0'],
    ['18.2.0', '18.0.6', '18.2.0'],
    ['~18.0.6', '^18.2.0', '^18.2.0'],
    ['0.2.1', '0.3.0', null],
    ['17.0.0', '18.2.0', null],
    ['latest', '18.2.0', null],
  ]
  for (let [a, b, want] of cases) {
    if (want) assertEquals(together('marked', a, b), want, `${a} ${b}`)
    else assertThrows(() => together('marked', a, b), Error, 'incompatible')
  }
})

test('seed installs the newer of a release and toolkit pin, and says so', () => {
  let toolkit = { '@yaks/markdown': pkg({ marked: '18.2.0' }) }
  let input = files({ '@yaks/markdown': 'platform', marked: '18.0.6' })
  let got = seed(input, toolkit)
  assertEquals(got.dependencies, { marked: '18.2.0' })
  assertEquals(got.notes, [
    'package.json: marked 18.0.6 and 18.2.0 are both asked for; ' +
    'the one install is 18.2.0',
  ])
})

test('seed refuses incompatible flat npm versions, naming who asked and the fix', () => {
  let toolkit = {
    '@yaks/maps': pkg({ '@yaks/markdown': 'platform' }),
    '@yaks/markdown': pkg({ marked: '18.2.0' }),
  }
  let input = files({ marked: '^14.1.4', '@yaks/maps': 'platform' })
  assertThrows(
    () => seed(input, toolkit),
    Unplanned,
    "package.json: marked has incompatible versions ^14.1.4 (this app's " +
      'package.json) and 18.2.0 (@yaks/maps → @yaks/markdown), and an app ' +
      'installs one marked. Set "marked": "18.2.0" in package.json, the ' +
      'version the toolkit uses.',
  )
  // Two toolkits apart are the catalog's fault, which no app can fix.
  let faulty = assertThrows(
    () =>
      seed(files({ '@yaks/a': 'platform', '@yaks/b': 'platform' }), {
        '@yaks/a': pkg({ marked: '14.1.4' }),
        '@yaks/b': pkg({ marked: '18.2.0' }),
      }),
    Error,
    'marked has incompatible versions 14.1.4 (@yaks/a) and 18.2.0 (@yaks/b)',
  )
  assertEquals(faulty instanceof Unplanned, false)
})

test('React and the React DOM a toolkit brings share one range and one version', () => {
  let toolkit = (dom: string) => ({
    '@yaks/ui': pkg({ react: '^18.3.0 || ^19.0.0', 'react-dom': dom }),
  })
  let ask = (react: string, dom: string) =>
    seed(files({ '@yaks/ui': 'platform', react }), toolkit(dom)).dependencies
  let open = ask('^19.3.0', '^18.3.0 || ^19.0.0')
  assertEquals(open['react-dom'], open.react)
  assertEquals(satisfies('19.3.1', open.react), true)
  assertEquals(satisfies('18.3.1', open['react-dom']), false)
  // The app's lock from before the toolkit needed the renderer.
  assertEquals(wanted(open, { react: '19.3.0' }), {
    react: '19.3.0',
    'react-dom': '19.3.0',
  })
  // A renderer pinned by the toolkit holds React to its version.
  let exact = ask('^19.3.0', '19.3.0')
  assertEquals(exact['react-dom'], exact.react)
  assertEquals(satisfies('19.3.1', exact.react), false)
  // No one version meets both: each stays as asked.
  assertEquals(ask('18.3.1', '19.3.0')['react-dom'], '19.3.0')
})

test('toolkit locks retain current source provenance and external package pins', () => {
  let ranges = { '@yaks/client': 'platform' }
  let old = lockfile('app', ranges, {
    '@yaks/client': digest('c'),
    '@yaks/retired': '0.2.10',
    preact: '10.26.4',
    'is-plain-object': '5.0.0',
  })
  let setup = seed(files(ranges), catalog)
  let want = wanted(setup.dependencies, pins(old))
  assertEquals(want, { preact: '10.26.4', 'is-plain-object': '5.0.0' })
  // The installer reports only npm packages; seed contributes toolkit digests.
  let installed = { ...want, ...setup.platform }
  let kept = reached(
    Object.keys(ranges),
    installed,
    (name) => Object.keys(catalog[name]?.dependencies ?? {}),
  )
  let next = JSON.parse(lockfile('app', ranges, kept))
  assertEquals(next.packages['node_modules/@yaks/client'], {
    version: digest(),
    resolved: 'platform',
  })
  assertEquals(next.packages['node_modules/@yaks/graph'].version, digest('b'))
  assertEquals(next.packages['node_modules/preact'].version, '10.26.4')
  assertEquals(next.packages['node_modules/@yaks/retired'], undefined)
})

test('compile answers toolkit declaration errors before calling the installer', async () => {
  let missing = await compile({
    files: files({ '@yaks/missing': 'platform' }),
    pages: [],
  }, catalog)
  assertEquals(
    missing.errors.some((e) => e.includes('@yaks/missing: missing')),
    true,
  )
  assertEquals(missing.installed, [])
  assertEquals(missing.lock, undefined)
  let wrong = await compile({
    files: files({ '@yaks/client': '^0.2' }),
    pages: [],
  }, catalog)
  assertEquals(wrong.errors.some((e) => e.includes('use "platform"')), true)
})

test('compile without entries records toolkit provenance without npm I/O', async () => {
  let got = await compile({
    files: files({ '@yaks/client': 'platform' }),
    pages: [],
  }, { '@yaks/client': pkg() })
  assertEquals(got.errors, [])
  assertEquals(got.installed, [`@yaks/client@${digest()}`])
  assertEquals(JSON.parse(got.lock!).packages['node_modules/@yaks/client'], {
    version: digest(),
    resolved: 'platform',
  })
  assertEquals((await compile({ files: {}, pages: [] })).errors, [])
})

test('compile names the importing file and where to add a missing export', async () => {
  let answer = await compile(
    {
      files: {
        'ancestry-review.ts':
          "import { reviewLookup } from './lookup.ts'\nconsole.log(reviewLookup())",
        'lookup.ts': 'export let lookup = 1',
      },
      pages: ['ancestry-review.ts'],
    },
    {},
    undefined,
    { shared: false },
  )
  let error = answer.errors.join('\n')
  assertStringIncludes(error, 'ancestry-review.ts:1:')
  assertStringIncludes(error, 'Export reviewLookup from lookup.ts')
})

test('compile distinguishes an undeclared platform dependency from an unavailable module', async () => {
  for (
    let [spec, fix] of [
      [
        '@yaks/client',
        'Add "@yaks/client": "platform" to package.json dependencies',
      ],
      ['@yaks/client/private', 'unavailable to apps'],
      ['@yaks/documents/document-ocr', 'unavailable to apps'],
    ]
  ) {
    let answer = await compile({
      files: { 'worker.ts': `export { n } from '${spec}'` },
      worker: { entry: 'worker.ts', flags: [], carry: [] },
      pages: [],
    }, { '@yaks/client': pkg() })
    let error = answer.errors.join('\n')
    assertStringIncludes(error, `worker.ts imports ${spec}`)
    assertStringIncludes(error, fix)
  }
})

test('package URLs boot in server modules and follow browser release URLs', async () => {
  let source = `export let module = import.meta.url
    export let sheet = new URL('./Button.css', import.meta.url).href
    export let icon = name => new URL(\`./icons/\${name}.svg\`, import.meta.url).href`
  let files = {
    'node_modules/@yaks/kit/mod.ts': source,
    'node_modules/@yaks/kit/nested/mod.ts': source,
  }
  for (
    let [entry, runtime, root] of [
      [new URL('file:///worker.js'), 'worker.js', 'file:///'],
      [
        new URL('file:///workers/deep/worker.js'),
        'workers/deep/worker.js',
        'file:///',
      ],
      [
        'main.ts',
        'https://example.test/app/main.ts',
        'https://example.test/app/',
      ],
      [
        'scripts/deep/main.ts',
        'https://example.test/app/.snapshots/release/scripts/deep/main.ts',
        'https://example.test/app/.snapshots/release/',
      ],
    ] as const
  ) {
    for (let [path, rewritten] of Object.entries(located(files, entry))) {
      let code = rewritten.replaceAll(
        'import.meta.url',
        JSON.stringify(runtime),
      )
      let mod = await import(`data:text/javascript,${encodeURIComponent(code)}`)
      let module = new URL(
        `__packages/${path.slice('node_modules/'.length)}`,
        root,
      )
      assertEquals(mod.module, module.href)
      assertEquals(mod.sheet, new URL('./Button.css', module).href)
      assertEquals(mod.icon('leaf'), new URL('./icons/leaf.svg', module).href)
    }
  }
})

test('compile returns only declared package resources without npm I/O', async () => {
  let got = await compile({
    files: files({ '@yaks/kit': 'platform' }),
    pages: [],
  }, {
    '@yaks/kit': { ...pkg(), resources: { 'Button.css': '.Button {}' } },
  })
  assertEquals(got.errors, [])
  assertEquals(got.assets, { '__packages/@yaks/kit/Button.css': '.Button {}' })
})

test('a worker compiles in a sheet imported as text, its own or a package resource', async () => {
  let kit = pkg()
  kit.files['package.json'] = JSON.stringify({
    exports: { '.': './mod.ts', './*.css': './*.css' },
  })
  let got = await compile({
    files: {
      ...files({ '@yaks/kit': 'platform' }),
      'worker.ts': `import own from './own.css' with { type: 'text' }
        import worn from '@yaks/kit/Button.css' with { type: 'text' }
        export default worn + own`,
      'own.css': '.Own {}',
    },
    worker: { entry: 'worker.ts', flags: [], carry: [] },
    pages: [],
  }, { '@yaks/kit': { ...kit, resources: { 'Button.css': '.Button {}' } } })
  assertEquals(got.errors, [])
  let code = encodeURIComponent(got.worker!.code)
  let mod = await import(`data:text/javascript,${code}`)
  assertEquals(mod.default, '.Button {}.Own {}')
})

test('package resources refuse paths escaping their namespace', () => {
  for (
    let path of [
      '../style.css',
      '/style.css',
      'a/../../style.css',
      'a%2fstyle.css',
    ]
  ) {
    assertThrows(
      () =>
        seed(files({ '@yaks/kit': 'platform' }), {
          '@yaks/kit': { ...pkg(), resources: { [path]: 'css' } },
        }),
      Error,
      'not package-relative',
    )
  }
})

test('a page reaching a Node built-in is refused, naming what imports it', async () => {
  let kit = pkg()
  kit.files['mod.ts'] = "import { readFileSync } from 'node:fs'\n" +
    'export let n = readFileSync'
  let refused = async (main: string) =>
    (await compile({
      files: { ...files({ '@yaks/kit': 'platform' }), 'main.ts': main },
      pages: ['main.ts'],
    }, { '@yaks/kit': kit })).errors
  let says = (node: string, from: string) =>
    `main.ts: imports ${node} through ${from}, and no browser has it: ` +
    'a module the page loads is written for a server'
  assertEquals(
    await refused("import { n } from '@yaks/kit'\nconsole.log(n)"),
    [says('node:fs', '@yaks/kit')],
  )
  assertEquals(
    await refused("import { cpus } from 'node:os'\nconsole.log(cpus)"),
    [says('node:os', 'main.ts')],
  )
  assertEquals(await refused("console.log(import('node:os'))"), [])
})
