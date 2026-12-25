import { equal, test } from '@yaks/testing'
import { type Info, survey, WIDE } from '@yaks/testing/deps'
import {
  beside,
  hostEntries,
  hostOwn,
  hostRoots,
  programs,
  proofs,
  scope,
} from './check-types.ts'

test('independent host programs start before unrelated generated imports are ready', async () => {
  let generated = Promise.withResolvers<boolean>()
  let checked: string[] = []
  let catalog = 'bin/compiler-packages.ts'
  let result = programs(
    [
      { made: [catalog], check: () => Promise.resolve(!!checked.push('deno')) },
      { made: [], check: () => Promise.resolve(!!checked.push('workers')) },
    ],
    () => generated.promise,
  )
  await Promise.resolve()
  await Promise.resolve()
  equal(checked, ['workers'])
  generated.resolve(true)
  equal(await result, true)
  equal(checked, ['workers', 'deno'])
})

test('hosts share generation and retain failures without blocking independent checks', async () => {
  let checked: string[] = [], generated: string[][] = []
  let catalog = 'bin/compiler-packages.ts'
  let result = await programs([
    { made: [catalog], check: () => Promise.resolve(!!checked.push('deno')) },
    {
      made: [catalog],
      check: () => Promise.resolve(!!checked.push('workers')),
    },
    { made: [], check: () => Promise.resolve(!!checked.push('independent')) },
  ], (args) => {
    generated.push(args)
    return Promise.resolve(false)
  })
  equal(result, false)
  equal(checked, ['independent'])
  equal(generated, [['run', '--no-lock', '-A', catalog]])
})

let scoped = await (async () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yaks-scope-' })
  let world = Array.from({ length: WIDE }, (_, i) => `world${i}.ts`)
  let imports: Record<string, string[]> = {
    'pkg/lock.ts': [],
    'pkg/near.ts': ['pkg/lock.ts'],
    'pkg/far.ts': ['pkg/near.ts'],
    'pkg/typed.ts': [],
    'app/typed.ts': [],
    'pkg/host.ts': ['pkg/lock.ts', ...world],
    'pkg/host_test.ts': ['pkg/host.ts'],
    'pkg/apart.ts': [],
    'pkg/native.ts': [],
    'app/direct.ts': ['pkg/lock.ts'],
    'app/far.ts': ['pkg/host.ts'],
    ...Object.fromEntries(world.map((m) => [m, []])),
  }
  let at = (m: string) => `${dir}/${m}`
  for (let m of Object.keys(imports)) {
    Deno.mkdirSync(at(m).replace(/\/[^/]+$/, ''), { recursive: true })
    Deno.writeTextFileSync(
      at(m),
      m == 'pkg/host.ts' ? "new URL('./native.ts', import.meta.url)" : '',
    )
  }
  let info = (): Promise<Info> =>
    Promise.resolve({
      modules: Object.entries(imports).map(([m, deps]) => ({
        specifier: `file://${at(m)}`,
        local: at(m),
        dependencies: [
          ...deps.map((d) => ({ code: { specifier: `file://${at(d)}` } })),
          ...m.endsWith('/typed.ts')
            ? [{ type: { specifier: `file://${at('pkg/lock.ts')}` } }]
            : [],
        ],
      })),
      redirects: {},
    })
  let all = Object.keys(imports).filter((m) => !m.startsWith('world')).map(at)
  let s = (await survey(all, info))!
  Deno.removeSync(dir, { recursive: true })
  return { s, all, at }
})()

test('a source change checks consumers and types within its package, stopping at a whole platform', () => {
  let { s, all, at } = scoped
  let owner = (p: string) => /\/(pkg|app)\//.exec(p)?.[1]
  let prefix = at('')
  equal(
    scope(s, all, [at('pkg/lock.ts')], owner).map((p) =>
      p.slice(prefix.length)
    ),
    [
      'pkg/lock.ts',
      'pkg/near.ts',
      'pkg/far.ts',
      'pkg/typed.ts',
      'app/typed.ts',
      'pkg/host.ts',
      'app/direct.ts',
    ],
  )
})

test('host boundaries follow transitive imports through platform composition and across packages', () => {
  let { s, at } = scoped
  equal(
    hostEntries(
      s,
      ['app/far.ts', 'pkg/typed.ts', 'app/typed.ts', 'pkg/apart.ts'].map(at),
      [at('pkg/lock.ts')],
    ),
    ['app/far.ts', 'pkg/typed.ts', 'app/typed.ts'].map(at),
  )
  equal(
    hostEntries(s, ['app/far.ts', 'pkg/apart.ts'].map(at), [
      'packages/a/workers.json',
    ], 'workers'),
    ['app/far.ts', 'pkg/apart.ts'].map(at),
  )
  equal(
    hostEntries(s, ['app/far.ts', 'pkg/apart.ts'].map(at), [
      at('pkg/package.json'),
    ], 'browser'),
    [at('pkg/apart.ts')],
  )
})

test('a host checks imported source under its globals, excluding named resources', async () => {
  let { s, all, at } = scoped
  let roots = [...scope(s, all, [at('pkg/lock.ts')]), at('pkg/native.ts')]
  equal(
    await hostRoots(s, ['app/far.ts', 'pkg/typed.ts'].map(at), roots),
    ['pkg/lock.ts', 'pkg/host.ts'].map(at),
  )
  equal(await hostRoots(s, [], roots), [])
})

test('a check with a deadline gives a host the changed modules it loads, not their importers', async () => {
  let { s, all, at } = scoped
  let entries = ['app/far.ts', 'pkg/apart.ts'].map(at)
  let own = async (...changed: string[]) =>
    (await hostOwn(s, entries, changed.map(at), all)).map((p) =>
      p.slice(at('').length)
    )
  equal(await own('pkg/lock.ts'), ['pkg/lock.ts'])
  equal(await own('app/far.ts', 'pkg/lock.ts'), ['app/far.ts', 'pkg/lock.ts'])
  equal(await own('app/direct.ts'), [])
})

// A program: each module of the checkout by path, and what it imports.
let proven = (
  graph: Record<string, string[]>,
  bytes: Record<string, string>,
  roots: string[],
  docs: string[] = [],
  platform = 'p',
) =>
  proofs(
    {
      modules: Object.entries(graph).map(([m, deps]) => ({
        specifier: m.includes(':') ? m : `file:///c/${m}`,
        dependencies: deps.map((d) => ({
          specifier: d,
          code: { specifier: d.includes(':') ? d : `file:///c/${d}` },
        })),
      })),
      redirects: {},
      npmPackages: {},
    },
    roots,
    docs,
    platform,
    (path) => Promise.resolve(bytes[path] ?? 'none'),
    'file:///c/',
  )

test('a root is proven by all it and its examples reach, whichever process wrote them', async () => {
  let doc = (pid: string) =>
    beside('a.ts', 3, 'ts', 'deno').replace(`${Deno.pid}`, pid)
  let program = (pid: string, bytes: Record<string, string>) =>
    proven(
      {
        'a.ts': ['b.ts'],
        'b.ts': ['jsr:@std/x@1'],
        [doc(pid)]: ['a.ts', 'e.ts'],
        'e.ts': [],
        'z.ts': [],
        'jsr:@std/x@1': [],
      },
      bytes,
      ['a.ts', 'z.ts'],
      [doc(pid)],
    ).then((m) => [m.get('a.ts'), m.get('z.ts')])
  let base = { 'a.ts': '1', 'b.ts': '1', 'e.ts': '1', 'z.ts': '1' }
  let [a, z] = await program('1', base)
  equal(await program('2', base), [a, z])
  for (let file of ['a.ts', 'b.ts', 'e.ts']) {
    let [a2, z2] = await program('1', { ...base, [file]: '2' })
    equal([a2 != a, z2], [true, z])
  }
  equal(
    (await proven({ 'a.ts': [] }, base, ['a.ts'], [], 'q')).get('a.ts') !=
      (await proven({ 'a.ts': [] }, base, ['a.ts'])).get('a.ts'),
    true,
  )
})
