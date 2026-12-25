import { equal, test, throws } from '@yaks/testing'
import { formatConfig, formatting } from './format.ts'

test('an excluded path is never handed to Deno, whatever --ignore would do', () => {
  equal(
    formatting(['./source.ts', './pnpm-lock.yaml', './generated/report.md'], {
      exclude: ['generated/**'],
      fmt: { exclude: ['pnpm-lock.yaml', 'generated/**'] },
    }),
    [
      'fmt',
      '--config',
      'deno.json',
      '--permit-no-files',
      '--ignore=generated/**',
      '--ignore=pnpm-lock.yaml',
      './source.ts',
    ],
  )
})

test('a checkout without exclusions delegates its filenames to Deno unchanged', () => {
  equal(
    formatting(['./page with spaces.html', './image.png', './-script.ts'], {}),
    [
      'fmt',
      '--config',
      'deno.json',
      '--permit-no-files',
      './page with spaces.html',
      './image.png',
      './-script.ts',
    ],
  )
})

test('formatting reads JSONC exclusions without treating comments as paths', async () => {
  let found = await formatConfig('/source', (path) =>
    Promise.resolve(
      path.endsWith('.jsonc')
        ? `{
      // generated files retain their writer's formatting
      "exclude": ["generated/**"],
      "fmt": {"exclude": ["pnpm-lock.yaml",]},
    }`
        : undefined,
    ))
  equal(
    formatting(['./pnpm-lock.yaml', './code.ts'], found!.config, found!.file),
    [
      'fmt',
      '--config',
      'deno.jsonc',
      '--permit-no-files',
      '--ignore=generated/**',
      '--ignore=pnpm-lock.yaml',
      './code.ts',
    ],
  )
})

test('a checkout without a Deno config has no formatting config', async () => {
  equal(
    await formatConfig('/source', () => Promise.resolve(undefined)),
    undefined,
  )
})

test('formatting refuses a malformed config', async () => {
  await throws(
    () => formatConfig('/source', () => Promise.resolve('{"fmt":')),
    'deno.json at offset',
  )
})

test('an empty Deno config formats with Deno defaults', async () => {
  let found = await formatConfig('/source', () => Promise.resolve('{}'))
  equal(formatting(['./code.ts'], found!.config, found!.file), [
    'fmt',
    '--config',
    'deno.json',
    '--permit-no-files',
    './code.ts',
  ])
})

test('a change wholly excluded runs no formatting at all', () => {
  equal(formatting(['./notes/a.md'], { fmt: { exclude: ['notes'] } }), [])
})
