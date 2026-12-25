import { equal, test } from '@yaks/testing'
import {
  boundaries,
  carriedScopes,
  carry,
  configured,
  exported,
  scoped,
} from './driver.ts'

test('a historical product keeps its dependencies while current fixtures gain theirs', () => {
  let old = {
    imports: { product: 'product-v1', shared: 'shared-v1' },
    workspace: ['./packages/product'],
    compilerOptions: { strict: true },
  }
  let current = {
    imports: {
      product: 'product-v2',
      shared: 'shared-v2',
      fixture: 'fixture-v2',
    },
    workspace: ['./packages/new-product'],
  }
  let config = configured(old, current)
  equal(config.imports, {
    product: 'product-v1',
    shared: 'shared-v1',
    fixture: 'fixture-v2',
  })
  equal(config.workspace, ['./packages/product', './packages/benchmark'])
  equal(config.compilerOptions, { strict: true })
  equal(old.workspace, ['./packages/product'])
  equal(configured(config, current), config)
})

test('a revision lacking a boundary module runs the driver copy, never a product one', () => {
  let tree: Record<string, string> = {
    'bench/run.ts':
      `import { a } from '@yaks/io/a'\nimport { g } from '@yaks/graph'\nimport { b } from "@yaks/io/b"`,
    'packages/io/a.ts': `import { b } from './b.ts'\nimport fs from 'node:fs'`,
    'packages/io/b.ts': `export { a } from './a.ts'`,
    'packages/graph/mod.ts': `import { a } from './inner.ts'`,
    'packages/graph/inner.ts': `import { a } from '@yaks/io/a'`,
  }
  let exports = {
    ...exported('packages/io', {
      name: '@yaks/io',
      exports: { './a': './a.ts', './b': './b.ts' },
    }),
    ...exported('packages/graph', { name: '@yaks/graph', exports: './mod.ts' }),
  }
  let found = boundaries([tree['bench/run.ts']], exports, (file) => tree[file])
  equal(found, {
    '@yaks/io/a': ['packages/io/a.ts', 'packages/io/b.ts'],
    '@yaks/io/b': ['packages/io/b.ts', 'packages/io/a.ts'],
  })
  equal(carry(found, new Set(['@yaks/io/b', '@yaks/graph'])), {
    '@yaks/io/a': './.carried/packages/io/a.ts',
  })
  equal(boundaries([`import '@yaks/io/a'`], exports, () => undefined), {})
})

test('npm workspace imports name the archived product before shared node_modules', () => {
  let modules = exported('packages/git', {
    name: '@yaks/git',
    exports: { '.': './mod.ts', './land': './land.ts' },
  })
  let driver = { imports: { '@yaks/git/land': './current/land.ts' } }
  let config = configured({}, driver, modules, {
    '@yaks/io': './.carried/io.ts',
  })
  equal(config.imports, {
    '@yaks/git': './packages/git/mod.ts',
    '@yaks/git/land': './packages/git/land.ts',
    '@yaks/io': './.carried/io.ts',
  })
})

test('a boundary module takes the runtime side its # name gives it along', () => {
  let tree: Record<string, string> = {
    'packages/file/io.ts': `import { fs } from '#platform'`,
    'packages/node/file.ts': `export * as fs from 'node:fs'`,
  }
  let exports = {
    '@yaks/file/io': 'packages/file/io.ts',
    '@yaks/node/file': 'packages/node/file.ts',
  }
  let scopes = scoped('packages/file', {
    imports: {
      '#platform': { bun: '@yaks/bun/file', node: '@yaks/node/file' },
    },
  }, exports)
  let sources = [`import * as io from '@yaks/file/io'`]
  let read = (file: string) => tree[file]
  let found = boundaries(sources, exports, read, scopes)
  equal(found, { '@yaks/file/io': Object.keys(tree) })
  let carried = carriedScopes(scopes, found['@yaks/file/io'])
  equal(carried, {
    './.carried/packages/file/': {
      '#platform': './.carried/packages/node/file.ts',
    },
  })
  equal(configured({}, {}, {}, {}, carried).scopes, carried)
  // A name nothing resolves cannot travel, so nor can the module.
  equal(boundaries(sources, exports, read), {})
})
