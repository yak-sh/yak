import { test } from '@yaks/testing'
import { assertEquals, assertNotEquals } from '@std/assert'
import { type Info, project } from './tsconfig.ts'

test('one source project resolves two directly imported versions of an npm package', () => {
  let versions = ['1', '2']
  let info: Info = {
    redirects: {},
    modules: [
      ...versions.flatMap((v) => [
        {
          specifier: `file:///app/${v}.ts`,
          dependencies: [{
            specifier: `lexer${v}/js`,
            code: { specifier: `npm:/lexer@${v}/js` },
          }],
        },
        { specifier: `npm:/lexer@${v}/js`, npmPackage: `lexer@${v}` },
      ]),
      { specifier: 'host:a', kind: 'external' },
      { specifier: 'host:b', kind: 'external' },
    ],
    npmPackages: Object.fromEntries(versions.map((v) => [
      `lexer@${v}`,
      { name: 'lexer', dependencies: [], localPath: `/cache/lexer/${v}` },
    ])),
  }
  let compile = (info: Info) =>
    project(
      info,
      '/app',
      '/app/.types',
      ['1.ts', '2.ts'],
      Object.fromEntries(versions.map((v) => [
        `lexer@${v}`,
        { exports: { './js': { types: `./types/${v}.d.ts` } } },
      ])),
    )
  let p = compile(info)
  assertEquals(
    compile({
      ...info,
      modules: info.modules.toReversed(),
      npmPackages: Object.fromEntries(
        Object.entries(info.npmPackages).reverse(),
      ),
    }),
    p,
  )
  let paths = p.config.compilerOptions.paths as Record<string, string[]>
  let resolved = versions.map((v) => {
    let [path] = paths[`lexer${v}/js`]
    let home = path.replace(/^\.\//, '').replace(`/types/${v}.d.ts`, '')
    return `${{ ...p.links, ...p.spread }[home]}/types/${v}.d.ts`
  })
  assertEquals(resolved, [
    '/cache/lexer/1/types/1.d.ts',
    '/cache/lexer/2/types/2.d.ts',
  ])
  assertNotEquals(paths['lexer1/js'], paths['lexer2/js'])
})

test('externals declare the modules Deno leaves to its host, never a file the checkout holds', () => {
  let { files } = project(
    {
      redirects: {},
      npmPackages: {},
      modules: [
        { specifier: 'cloudflare:workers', kind: 'external' },
        { specifier: 'file:///app/node_modules/x/i.d.ts', kind: 'external' },
      ],
    },
    '/app',
    '/app/.types',
    [],
    {},
  )
  assertEquals(
    files['externals.d.ts'],
    'declare module "cloudflare:workers"\n',
  )
})

test('a browser project never opts into ambient Node types when resolution finds a Node module', () => {
  let info: Info = {
    redirects: {},
    npmPackages: {},
    modules: [{
      specifier: 'file:///app/page.ts',
      dependencies: [{ specifier: 'node:fs', code: { specifier: 'node:fs' } }],
    }, { specifier: 'node:fs', kind: 'node' }],
  }
  let compiler = (nodes: boolean) =>
    project(info, '/app', '/app/.types', ['page.ts'], {}, {}, [], false, nodes)
      .config.compilerOptions
  assertEquals(compiler(true).types, ['node'])
  assertEquals(compiler(false).types, [])
})

test('two packages that import the same # name each keep their own', () => {
  let packages = ['a', 'b']
  let { paths } = project(
    {
      redirects: {},
      npmPackages: {},
      modules: packages.flatMap((p) => [
        {
          specifier: `file:///app/${p}/mod.ts`,
          dependencies: [{
            specifier: '#platform',
            code: { specifier: `file:///app/${p}/node.ts` },
          }],
        },
        { specifier: `file:///app/${p}/node.ts` },
      ]),
    },
    '/app',
    '/app/.types',
    packages.map((p) => `${p}/mod.ts`),
    {},
  ).config.compilerOptions as { paths: Record<string, string[]> }
  // One shared answer would give one package the other's module.
  assertEquals(paths['#platform'], undefined)
})
