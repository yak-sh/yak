// Catalog behavior over a scratch workspace: manifests own names, imports and
// browser exports, and captured source bytes own the compiler's provenance.
import { assertEquals, assertMatch, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { compilePackage } from '../packages/esbuild/compile.ts'
import { COMPILER, toolkits } from '../packages/esbuild/plan.ts'
import { seed } from '../packages/esbuild/platform.ts'
import { Files } from '../packages/esbuild/npm.ts'
import { shared } from '../packages/esbuild/shared.ts'
import { catalog, write } from './compiler-packages.ts'

let scratch = async (
  files: Record<string, string>,
  run: (root: string) => Promise<void>,
) => {
  let root = await Deno.makeTempDir({ prefix: 'compiler-packages-' })
  try {
    for (let [path, text] of Object.entries(files)) {
      let at = `${root}/${path}`
      await Deno.mkdir(at.slice(0, at.lastIndexOf('/')), { recursive: true })
      await Deno.writeTextFile(at, text)
    }
    await run(root)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
}

let json = JSON.stringify
let workspace = (): Record<string, string> => ({
  'package.json': json({
    workspaces: ['./packages/a', './packages/b', './apps/demo'],
  }),
  'packages/a/package.json': json({
    name: '@yaks/a',
    exports: {
      '.': './mod.tsx',
      './server': './server.ts',
      './style': './base.css',
    },
    runs: { '.': ['browser'], './server': ['node'] },
    dependencies: { tiny: '2.0.0', preact: '10.29.2', '@yaks/b': '1.0.0' },
  }),
  'packages/a/mod.tsx': `
    /** import nope from '@std/assert' */
    import type { Nope } from '@yaks/missing'
    import { hook } from 'preact/hooks'
    import { value } from '@yaks/b/item'
    import obj from './value.json' with { type: 'json' }
    import './base.css'
    export { extra } from './extra.ts'
    export let load = () => import('tiny/sub')
    export let view = <span>{hook(value + obj.n)}</span>
  `,
  'packages/a/extra.ts': 'export let extra: number = 3',
  'packages/a/value.json': '{"n": 4}',
  'packages/a/base.css': '.Base { color: red }',
  'packages/a/server.ts': "import './fixtures/missing.ts'",
  'packages/a/fixtures/unused.ts': 'ignored',
  'packages/a/unused_test.ts': 'ignored',
  'packages/b/package.json': json({
    name: '@yaks/b',
    exports: { '.': './server.ts', './item': './item.ts' },
  }),
  'packages/b/item.ts': 'export let value: number = 5',
  'packages/b/server.ts': "import 'node:fs'",
  'apps/demo/package.json': json({ name: '@demo/app', exports: './main.ts' }),
  'apps/demo/main.ts': "import 'broken-app-import'",
})

test('compiler catalog captures runtime source closure and npm-shaped exports', async () => {
  await scratch(workspace(), async (root) => {
    let out = await catalog(root)
    assertEquals(Object.keys(out), ['@yaks/a', '@yaks/b'])
    assertEquals(out['@yaks/a'].dependencies, {
      '@yaks/b': 'platform',
      preact: '10.29.2',
      tiny: '2.0.0',
    })
    assertEquals(Object.keys(out['@yaks/b'].files), ['item.ts', 'package.json'])
    assertEquals(
      json(JSON.parse(out['@yaks/a'].files['package.json']).exports),
      json({ '.': './mod.tsx', './style': './base.css' }),
    )
    let source = out['@yaks/a'].files['mod.tsx']
    assertMatch(source, /from ["']preact\/jsx-runtime["']/)
    assertMatch(source, /from ["']preact\/hooks["']/)
    assertMatch(source, /from ["']@yaks\/b\/item["']/)
    assertMatch(source, /import\(["']tiny\/sub["']\)/)
    assertMatch(source, /with \{ type: ['"]json['"] \}/)
    assertEquals(out['@yaks/a'].files['base.css'], '.Base { color: red }')
    assertMatch(out['@yaks/a'].version, /^sha256:[a-f0-9]{64}$/)
  })
})

test('compiler catalog is stable, content-addressed and materialized atomically', async () => {
  await scratch(workspace(), async (root) => {
    let to = `${root}/.wrangler/packages.json`
    let memo = `${root}/cache/transpiled.json`
    let a = await write(root, to, memo)
    assertEquals(await catalog(root), a)
    let stored = JSON.parse(await Deno.readTextFile(memo))
    let key = Object.keys(stored).find((k) => stored[k].includes('extra = 3'))!
    stored[key] = 'export let extra = 3; /* reused */'
    await Deno.writeTextFile(memo, JSON.stringify(stored))
    let reused = await write(root, `${root}/clone-two/packages.json`, memo)
    assertMatch(reused['@yaks/a'].files['extra.ts'], /reused/)
    assertEquals(reused['@yaks/b'], a['@yaks/b'])
    await Deno.writeTextFile(
      `${root}/packages/a/extra.ts`,
      'export let extra = 4',
    )
    // The second write starts from what the first transpiled, and makes
    // what a catalog from nothing makes.
    let b = await write(root, to, memo)
    assertEquals(b, await catalog(root))
    assertEquals(b['@yaks/a'].version == a['@yaks/a'].version, false)
    assertEquals(b['@yaks/b'].version, a['@yaks/b'].version)
    assertEquals(JSON.parse(await Deno.readTextFile(to)), b)
    let beside = `${root}/.wrangler/toolkit.json`
    assertEquals(JSON.parse(await Deno.readTextFile(beside)), toolkits(b))
    // Beside the toolkit's digests, the compiler's, which its source moves.
    let kit = async (source: string) => {
      await Deno.mkdir(`${root}/packages/esbuild`, { recursive: true })
      await Deno.writeTextFile(`${root}/packages/esbuild/compile.ts`, source)
      await write(root, to, memo)
      return JSON.parse(await Deno.readTextFile(beside))
    }
    let one = await kit('export let v = 1'), two = await kit('export let v = 2')
    // A catalog holding the compiler's own package agrees with the digests
    // beside it, or every compile is refused as between two versions.
    let base = JSON.parse(await Deno.readTextFile(`${root}/package.json`))
    await Deno.writeTextFile(
      `${root}/package.json`,
      JSON.stringify({
        workspaces: [...base.workspaces, './packages/esbuild'],
      }),
    )
    await Deno.writeTextFile(
      `${root}/packages/esbuild/package.json`,
      JSON.stringify({
        name: '@yaks/esbuild',
        exports: { '.': './compile.ts' },
        runs: { '.': ['browser'] },
      }),
    )
    let own = await write(root, to, memo)
    assertEquals(!!own['@yaks/esbuild'], true)
    let digests = JSON.parse(await Deno.readTextFile(beside))
    for (let [name, { version }] of Object.entries(toolkits(own))) {
      assertEquals(digests[name].version, version, name)
    }
    assertEquals(one, { ...toolkits(b), [COMPILER]: one[COMPILER] })
    assertEquals(one[COMPILER].version == two[COMPILER].version, false)
    await Deno.remove(`${root}/packages/esbuild`, { recursive: true })
    // What write() materialized, and no temporary file left behind.
    assertEquals(
      [...Deno.readDirSync(`${root}/.wrangler`)].map((f) => f.name).sort(),
      ['packages.json', 'toolkit.json'],
    )
    assertEquals(
      Object.hasOwn(JSON.parse(await Deno.readTextFile(memo)), key),
      false,
    )
  })
})

test('compiler catalog refuses unknown exports and excluded source paths', async () => {
  for (
    let spec of ['@yaks/b/missing', './fixtures/unused.ts', '../../outside.ts']
  ) {
    let files = workspace()
    files['packages/a/mod.tsx'] = `import '${spec}'`
    await scratch(files, async (root) => {
      await assertRejects(() => catalog(root), Error)
    })
  }
})

test('an export that moved to another package still resolves at its old subpath', async () => {
  let files = workspace()
  let manifest = JSON.parse(files['packages/b/package.json'])
  files['packages/b/package.json'] = json({
    ...manifest,
    yaksMoved: { './view': '@yaks/a' },
  })
  await scratch(files, async (root) => {
    let b = (await catalog(root))['@yaks/b']
    let to = JSON.parse(b.files['package.json']).exports['./view']
    assertMatch(b.files[to.slice(2)], /export \* from ["']@yaks\/a["']/)
    // An app that declares only the old package is seeded with the owner.
    assertEquals(b.dependencies, { '@yaks/a': 'platform' })
  })
  files['packages/b/package.json'] = json({
    ...manifest,
    yaksMoved: { './view': '@yaks/a/missing' },
  })
  await scratch(files, async (root) => {
    await assertRejects(() => catalog(root), Error, 'does not export')
  })
})

test('browser catalog captures declared resource globs, their digests and their exports', async () => {
  let files = workspace()
  files['packages/a/package.json'] = json({
    ...JSON.parse(files['packages/a/package.json']),
    resources: ['**/*.css'],
  })
  files['packages/a/parts/Button.css'] = '.Button {}'
  files['packages/a/theme.css'] = ':root { --color: red }'
  files['packages/a/fixtures/unused.css'] = 'unused'
  files['packages/a/private.txt'] = 'private'
  await scratch(files, async (root) => {
    let a = await catalog(root)
    assertEquals(a['@yaks/a'].resources, {
      'base.css': '.Base { color: red }',
      'parts/Button.css': '.Button {}',
      'theme.css': ':root { --color: red }',
    })
    let { exports } = JSON.parse(a['@yaks/a'].files['package.json'])
    assertEquals(exports['./theme.css'], undefined)
    let manifest = JSON.parse(files['packages/a/package.json'])
    manifest.exports['./*.css'] = './*.css'
    await Deno.writeTextFile(`${root}/packages/a/package.json`, json(manifest))
    let lent = JSON.parse(
      (await catalog(root))['@yaks/a'].files['package.json'],
    )
    assertEquals(lent.exports['./parts/Button.css'], './parts/Button.css')
    assertEquals(lent.exports['./*.css'], undefined)
    await Deno.writeTextFile(
      `${root}/packages/a/package.json`,
      files['packages/a/package.json'],
    )
    await Deno.writeTextFile(`${root}/packages/a/theme.css`, ':root {}')
    let b = await catalog(root)
    assertEquals(b['@yaks/a'].version == a['@yaks/a'].version, false)
    assertEquals(b['@yaks/b'].version, a['@yaks/b'].version)
  })
})

test("a package's import of another package's JSON builds either way", async () => {
  let files = {
    'package.json': json({ workspaces: ['./packages/a', './packages/b'] }),
    'packages/a/package.json': json({
      name: '@yaks/a',
      exports: { '.': './src/mod.ts' },
      runs: { '.': ['browser'] },
      dependencies: { '@yaks/b': '1.0.0' },
    }),
    'packages/a/src/mod.ts':
      "import words from '@yaks/b/words.json' with { type: 'json' }\n" +
      'export let title = words.title',
    'packages/b/package.json': json({
      name: '@yaks/b',
      exports: { './words.json': './vocab/words.json' },
    }),
    'packages/b/vocab/words.json': '{"title": "carried words"}',
  }
  await scratch(files, async (root) => {
    let out = await catalog(root)
    let setup = seed({
      'package.json': json({ dependencies: { '@yaks/a': 'platform' } }),
    }, out)
    let together = await shared(
      new Files(setup.files),
      setup,
      out,
      'https://kit.test',
    )
    assertMatch(Object.values(together.files).join(), /carried words/)
    let toolkit = out['@yaks/a']
    let alone = await compilePackage({
      package: { name: '@yaks/a', version: toolkit.version, toolkit },
      origin: 'https://kit.test',
    })
    assertEquals(alone.imports, [])
    assertMatch(Object.values(alone.modules).join(), /carried words/)
  })
})
