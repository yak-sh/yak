import { equal, test } from '@yaks/testing'
import { type Check, check, checks, format } from './test-checks.ts'
import config from '../deno.json' with { type: 'json' }
import { formatting } from '@yaks/git/land'

let planned = checks(['a.ts', 'doc.md', 'data.json', 'image.png'])

test('source checks format, lint and byte-check the change', () => {
  equal(planned, [
    {
      name: 'format',
      args: [
        ...formatting([], config),
        'a.ts',
        'doc.md',
        'data.json',
      ],
    },
    {
      name: 'lint',
      args: ['lint', '--config', 'deno.json', '--permit-no-files', 'a.ts'],
    },
    {
      name: 'bytes',
      args: [
        'run',
        '--allow-read',
        'bin/check-bytes.ts',
        'a.ts',
        'doc.md',
        'data.json',
        'image.png',
      ],
    },
  ])
  equal(checks([]), [])
})

test('a change has the public types of each package it is in read', () => {
  let published = (changed: string[]) =>
    checks(changed).find((c) => c.name == 'public types')?.args.slice(3)
  equal(
    published([
      'packages/a/a.ts',
      'packages/a/sub/b_test.ts',
      'packages/b/deno.json',
      'workers/yak/a.ts',
      'bin/a.ts',
      'packages/README.md',
    ]),
    ['packages/a', 'packages/b', 'workers/yak'],
  )
  equal(published(['bin/a.ts', 'deno.json']), undefined)
})

test('a changed manifest has the packages checked for a dependency loop', () => {
  let looped = (path: string) =>
    checks([path]).some((c) => c.name == 'package loops')
  equal(looped('packages/a/package.json'), true)
  equal(looped('packages/a/a.ts'), false)
})

let file = Deno.makeTempFileSync({ suffix: '.ts' })
let called: Check[] = []
let files = await format([file, `${file}.deleted`], (c) => {
  called.push(c)
  return Promise.resolve(true)
})
let typed: string[][] = []
let types = (pass: boolean) => (changed: string[]) => {
  typed.push(changed)
  return Promise.resolve(pass)
}
let failed = await check(
  files,
  (c) => {
    called.push(c)
    return Promise.resolve(c.name != 'lint')
  },
  types(true),
)
let untyped = await check(
  ['a.ts'],
  () => Promise.resolve(true),
  types(false),
)
Deno.removeSync(file)

test('deleted files are omitted and a lint failure fails the run', () => {
  equal(files, [file])
  equal(called.map((c) => c.name), ['format', 'lint', 'bytes'])
  equal(failed, false)
})

test('the types of what the change reaches are checked, and their failure fails the run', () => {
  equal(typed, [[file], ['a.ts']])
  equal(untyped, false)
})

test('the modules a deadline left untyped reach whoever asked for the check', async () => {
  let left = new Set<string>()
  let passed = await check(
    ['a.ts'],
    () => Promise.resolve(true),
    (changed, _snapshot, _bodiesOnly, _until, left) => {
      for (let path of changed) left?.add(path)
      return Promise.resolve(true)
    },
    undefined,
    false,
    0,
    left,
  )
  equal([passed, [...left]], [true, ['a.ts']])
})

test('the checks a deadline ended reach whoever asked, by name', async () => {
  let cut = new Set<string>()
  let passed = await check(
    ['a.ts'],
    (c, _until, cut) => {
      if (c.name == 'lint') cut?.add(c.name)
      return Promise.resolve(true)
    },
    () => Promise.resolve(true),
    undefined,
    false,
    0,
    undefined,
    cut,
  )
  equal([passed, [...cut]], [true, ['lint']])
})
