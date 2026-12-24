import { equal, test } from '@yaks/testing'
import { named, serialized, sources } from '@yaks/platform/cli-assets'

test('sandbox CLI workspace keeps runtime source and every member config', () => {
  equal(
    sources([
      'deno.json',
      'deno.lock',
      'workers/yak/deno.json',
      'apps/other/deno.json',
      'packages/cli/yak.ts',
      'packages/cli/yak_test.ts',
      'packages/task/views.tsx',
      'packages/task/vocab.json',
      'packages/task/README.md',
      'packages/task/.env',
      'packages/task/.env.json',
      'packages/task/.dev.vars.json',
      'packages/task/fixtures/source.ts',
      'packages/task/node_modules/library/index.js',
      'packages/task/assets.gen.ts',
      'packages/task/conform.ts',
      'workers/yak/secrets.ts',
      'packages/platform/launch.ts',
    ], ['./workers/yak', './apps/other', './packages/cli']),
    [
      'apps/other/deno.json',
      'deno.json',
      'deno.lock',
      'packages/cli/yak.ts',
      'packages/platform/launch.ts',
      'packages/task/views.tsx',
      'packages/task/vocab.json',
      'workers/yak/deno.json',
    ],
  )
})

test('sandbox CLI workspace identity follows content independent of file order', () => {
  let first = serialized({ 'packages/cli/yak.ts': 'one', 'deno.json': '{}' })
  equal(first, serialized({ 'deno.json': '{}', 'packages/cli/yak.ts': 'one' }))
  equal(JSON.parse(first).files['packages/cli/yak.ts'], 'one')
  equal(
    first == serialized({ 'deno.json': '{}', 'packages/cli/yak.ts': 'two' }),
    false,
  )
})

test("sandbox CLI workspace says where each package's # names are, with no node_modules", () => {
  let files = {
    'packages/node/package.json': JSON.stringify({
      name: '@test/node',
      exports: { './file': './file.ts' },
    }),
    'packages/file/package.json': JSON.stringify({
      name: '@test/file',
      imports: { '#platform': { workerd: './w.ts', node: '@test/node/file' } },
    }),
    'packages/file/deno.json': '{"publish":{}}',
    'packages/sqlite/package.json': JSON.stringify({
      name: '@test/sqlite',
      imports: { '#platform': { deno: './ffi.ts', node: '@test/node/file' } },
    }),
  }
  let out = named(files, [
    './packages/node',
    'packages/file',
    'packages/sqlite',
  ])
  equal(JSON.parse(out['packages/file/deno.json']), {
    publish: {},
    imports: { '#platform': '../../packages/node/file.ts' },
  })
  equal(JSON.parse(out['packages/sqlite/deno.json']), {
    imports: { '#platform': './ffi.ts' },
  })
  equal(out['packages/node/deno.json'], undefined)
})
