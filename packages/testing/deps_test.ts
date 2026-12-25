import { statSync } from 'node:fs'
import { equal, ok, test, throws } from './mod.ts'
import { affected, within } from './choose.ts'
import {
  forget,
  type Info,
  key,
  location,
  named,
  note,
  passed,
  proof,
  recall,
  remember,
  remembered,
  shared,
  survey,
  versions,
  WIDE,
} from './deps.ts'

// A directory of files, and the graph deno would say of its modules: each
// importing what `imports` names, and the runner also what it `asks` for
// only when a run needs it.
let dir = Deno.makeTempDirSync({ prefix: 'yaks-deps-' })
let at = (name: string) => `${dir}/${name}`
let write = (name: string, text = '') => {
  Deno.mkdirSync(at(name).slice(0, at(name).lastIndexOf('/')), {
    recursive: true,
  })
  Deno.writeTextFileSync(at(name), text)
}
let imports: Record<string, string[]> = {
  'a_test.ts': ['one.ts'],
  'b_test.ts': ['two.ts'],
  'c_test.ts': [],
  'one.ts': [],
  'two.ts': [],
  'plugin.ts': ['helper.ts'],
  'helper.ts': [],
  'runner.ts': ['helper.ts'],
}
let asks: Record<string, string[]> = { 'runner.ts': ['two.ts'] }
let deno = (table: Record<string, string[]>) => (): Promise<Info> =>
  Promise.resolve({
    modules: Object.entries(table).map(([m, deps]) => ({
      specifier: `file://${at(m)}`,
      local: at(m),
      dependencies: [
        ...deps.map((d) => ({ code: { specifier: `file://${at(d)}` } })),
        ...(asks[m] ?? []).map((d) => ({
          code: { specifier: `file://${at(d)}` },
          isDynamic: true,
        })),
      ],
    })),
    redirects: {},
  })
let info = deno(imports)
for (let m of Object.keys(imports)) write(m)
write(
  'c_test.ts',
  "new URL('./data.json', import.meta.url)\nnew URL('./', import.meta.url)",
)
write('data.json', '{}')
write('sub/a.txt')

// What the files are now: each test's key, and the proof of a pass that read
// the data, a directory and a plugin imported by a computed specifier.
let now = async () => {
  let s = (await survey([...Object.keys(imports).map(at)], info))!
  let common = await shared(s, [at('deno.json')], 'deno', [at('runner.ts')])
  let k = (f: string) => key(s, common, at(f))
  let a = await k('a_test.ts')
  return {
    a,
    b: await k('b_test.ts'),
    c: await k('c_test.ts'),
    read: await proof(s, a, [at('data.json'), at('sub'), at('plugin.ts')]),
    none: await proof(s, a, []),
    unseen: await proof(s, a),
  }
}
let first = await now()
write('two.ts', 'export let two = 2')
let two = await now()
write('one.ts', 'export let one = 1')
let one = await now()
write('data.json', '[]')
let data = await now()
write('other.txt')
let other = await now()
write('sub/b.txt')
let listed = await now()
write('sub/.a.md.plan.1.example.ts')
let planned = await now()
write('helper.ts', 'export let help = 1')
let helped = await now()
write('deno.json', '{}')
let config = await now()

test('a key changes with a module its file reaches, and only that', () => {
  equal(two.a, first.a)
  ok(two.b != first.b)
  ok(one.a != two.a)
  equal(one.b, two.b)
})

test('a key holds a file a module names beside itself, and a directory it names as a place', () => {
  ok(data.c != one.c)
  equal(other.c, data.c)
})

test('a key holds what every file of its kind shares', () => {
  ok(config.a != helped.a && config.b != helped.b)
})

test('a key holds the runner by what loads with it, not what it asks for when a run needs it', () => {
  ok(helped.c != planned.c)
  equal(two.c, first.c)
})

test('a pass is kept by what its file read: bytes, a listing, a module and its graph', () => {
  ok(data.read != one.read)
  ok(listed.read != other.read)
  ok(helped.read != listed.read)
  equal(listed.a, other.a)
})

test('a listing leaves out what the runner writes beside a page', () => {
  equal(planned.read, listed.read)
})

test('a pass that read nothing, or was not seen reading, is kept apart', () => {
  equal(first.unseen, first.a)
  ok(first.none != first.a)
  ok(first.none != first.read)
})

// The data file alone, and beside a module importing it as JSON.
let alone = (await survey([at('a_test.ts')], info))!
let amid = (await survey(
  [at('a_test.ts'), at('json.ts')],
  deno({ ...imports, 'json.ts': ['data.json'], 'data.json': [] }),
))!

test('a file of data holds the same whether or not a module imports it', async () => {
  equal(await amid.of(at('data.json')), await alone.of(at('data.json')))
})

test('a script named as an asset has the same pass key when also surveyed as a module', async () => {
  write('asset-key/check_test.ts', "import './reader.ts'")
  write('asset-key/reader.ts', "new URL('./script.js', import.meta.url)")
  write('asset-key/script.js', "import './helper.js'")
  write('asset-key/helper.js', 'export let n = 1')
  let check = at('asset-key/check_test.ts')
  let script = at('asset-key/script.js')
  let helper = at('asset-key/helper.js')
  let resolution = (wide: boolean) =>
    deno({
      'asset-key/check_test.ts': ['asset-key/reader.ts'],
      'asset-key/reader.ts': [],
      ...wide
        ? {
          'asset-key/script.js': ['asset-key/helper.js'],
          'asset-key/helper.js': [],
        }
        : {},
    })
  let focused = (await survey([check], resolution(false)))!
  let wide = (await survey([check, script], resolution(true)))!
  equal(await key(focused, '', check), await key(wide, '', check))
  ok(wide.reaches([check], [script]))
  ok(wide.reaches([script], [helper]))
})

test('a survey keeping what files held reads a file again only once its status changes', async () => {
  let store = at('k/facts.json')
  let of = async () =>
    await (await survey([at('k/a.json')], info, store))!.of(at('k/a.json'))
  write('k/a.json', 'one')
  let s = statSync(at('k/a.json'))
  let status = [s.ino, s.size, s.mtime.getTime(), s.ctime.getTime()]
  Deno.writeTextFileSync(
    store,
    JSON.stringify({
      [at('k/a.json')]: [...status, { digest: 'kept', names: [], imports: '' }],
    }),
  )
  equal(await of(), 'kept')
  write('k/a.json', 'three')
  equal(await of(), await alone.of(at('k/a.json')))
})

test('a remembered graph asks deno again only of the modules whose imports changed since', async () => {
  let table = { 'g/x_test.ts': ['g/y.ts'], 'g/y.ts': [] }
  for (let m of Object.keys(table)) write(m, m)
  let asked: string[][] = []
  let ask = remembered((roots) => {
    asked.push(roots)
    return deno(table)()
  }, at('g/graph.json'))
  let names = async () =>
    (await ask([at('g/x_test.ts')]))!.modules.map((m) => m.specifier).sort()
  let whole = await names()
  equal(whole, [`file://${at('g/x_test.ts')}`, `file://${at('g/y.ts')}`])
  equal(await names(), whole)
  equal(asked, [[at('g/x_test.ts')]])
  write('g/y.ts', "import 'changed'")
  equal(await names(), whole)
  equal(asked.at(-1), [at('g/y.ts')])
  write('g/y.ts', "import 'changed'\nlet body = 'changed too'")
  equal(await names(), whole)
  equal(asked.length, 2)
})

test('worktrees with different member configurations can each reuse their graph', async () => {
  let seed = at('graph-seed.json')
  let root = 'member/file.ts'
  let module = { specifier: location().url(root) }
  let asked: string[] = []
  let inspect = (name: string, config: string) =>
    remembered(
      () => {
        asked.push(name)
        return Promise.resolve({ modules: [module], redirects: {} })
      },
      at(name + '.json'),
      seed,
    )(
      [root],
      (path) => Promise.resolve(path == 'member/package.json' ? config : ''),
    )
  for (
    let [name, config] of [
      ['first', 'before'],
      ['second', 'after'],
      ['third', 'before'],
      ['fourth', 'after'],
    ]
  ) {
    equal((await inspect(name, config))?.modules, [module])
  }
  equal(asked, ['first', 'second'])
})

test('what a warm checkout asks of deno, a new one finds in the shared graph', async () => {
  for (let m of ['w/x.ts', 'w/new.ts']) write(m)
  let seed = at('w/seed.json')
  let asked: string[] = []
  let checkout = (name: string) =>
    remembered(
      (roots) => {
        asked.push(...roots)
        return deno(Object.fromEntries(
          roots.map((r) => [r.slice(dir.length + 1), []]),
        ))()
      },
      at(`w/${name}.json`),
      seed,
    )
  let both = [at('w/x.ts'), at('w/new.ts')]
  let warm = checkout('warm')
  await warm(both.slice(0, 1))
  await warm(both)
  await checkout('fresh')(both)
  equal(asked, both)
})

test('a remembered resolver retains compiler metadata and returns only the requested module closure', async () => {
  let roots = ['first', 'second'].map((n) => at(`g/${n}.ts`))
  let info: Info = {
    modules: roots.flatMap((root, i) => [
      {
        specifier: `file://${root}`,
        local: root,
        kind: 'esm',
        mediaType: 'TypeScript',
        dependencies: [{
          specifier: 'lexer',
          code: { specifier: `npm:lexer@${i}` },
          type: { specifier: `npm:lexer@${i}` },
          isDynamic: true,
        }],
      },
      { specifier: `npm:/lexer@${i}`, kind: 'npm', npmPackage: `lexer@${i}` },
    ]),
    redirects: { 'npm:lexer@0': 'npm:/lexer@0', 'npm:lexer@1': 'npm:/lexer@1' },
    npmPackages: {
      'lexer@0': {
        name: 'lexer',
        dependencies: ['dep@0'],
        localPath: '/cache/lexer/0',
      },
      'lexer@1': {
        name: 'lexer',
        dependencies: [],
        localPath: '/cache/lexer/1',
      },
      'dep@0': { name: 'dep', dependencies: [], localPath: '/cache/dep/0' },
    },
  }
  let calls = 0
  let ask = remembered(() => {
    calls++
    return Promise.resolve(info)
  }, at('g/metadata.json'))
  let bytes = () => Promise.resolve('source')
  await ask(roots, bytes)
  let found = (await ask([roots[0]], bytes))!
  equal(calls, 1)
  equal(
    found.modules.toSorted((a, b) => a.specifier.localeCompare(b.specifier)),
    info.modules.slice(0, 2).toSorted((a, b) =>
      a.specifier.localeCompare(b.specifier)
    ),
  )
  equal(found.npmPackages, info.npmPackages)
  equal(found.redirects, info.redirects)
})

let store = `${dir}/passed.log`
let reads = `${dir}/read.json`
remember(['a', 'b', 'c'], store)
forget(['a', 'c', 'never'], store)
note({ 'a_test.ts': ['x.json'], 'b_test.ts': [], 'c_test.ts': ['y'] }, reads)
note({ 'c_test.ts': [] }, reads)

test('a pass forgotten is no longer kept, and the others stay', () => {
  let all = passed(store)
  equal(['a', 'b', 'c'].filter(all.has), ['b'])
})

test('passes added at once are all kept, and a store grown past twice what it keeps holds the newest', () => {
  let kept = `${dir}/kept.log`
  let hex = (n: number) => n.toString(16).padStart(64, '0')
  remember([hex(1), hex(2)], kept, 2)
  remember([hex(3)], kept, 2)
  remember([hex(1)], kept, 2)
  let held = () => [1, 2, 3, 4].filter((n) => passed(kept).has(hex(n)))
  equal(held(), [1, 2, 3])
  remember([hex(4)], kept, 2)
  equal(held(), [1, 4])
})

test('asking many passes answers as asking a few does', () => {
  let many = `${dir}/many.log`
  remember(['aa', 'bb'], many)
  let asked = passed(many)
  let answers = Array.from(
    { length: 100 },
    (_, i) => asked.has(i % 2 ? 'bb' : 'b'),
  )
  equal(answers, Array.from({ length: 100 }, (_, i) => !!(i % 2)))
})

test('what a file read is kept by its name, reading nothing included', () => {
  equal(recall(reads), {
    'a_test.ts': ['x.json'],
    'b_test.ts': [],
    'c_test.ts': [],
  })
})

test('the version of a file that read it is kept beside what it read, and a pass naming none forgets it', () => {
  let kept = `${dir}/versions.json`
  note({ 'a_test.ts': ['x'], 'b_test.ts': [] }, kept, {
    'a_test.ts': 'one',
    'b_test.ts': 'two',
  })
  note({ 'b_test.ts': ['y'] }, kept)
  equal(versions(kept), { 'a_test.ts': 'one' })
})

test('relevance follows transitive imports and named data, with an empty pass cache', () => {
  equal(affected(alone, [at('a_test.ts')], [], [at('one.ts')]), true)
  equal(affected(alone, [at('a_test.ts')], [], [at('two.ts')]), false)
  equal(affected(alone, [at('c_test.ts')], [], [at('data.json')]), true)
  equal(affected(alone, [at('a_test.ts')], [], []), false)
})

test('an observed read through a symlink reaches its target even after deletion', async () => {
  let target = at('target.txt'), alias = at('alias.txt')
  write('target.txt', 'before')
  Deno.symlinkSync('target.txt', alias)
  let read = async () => (await survey([alias]))!
  let before = await read()
  Deno.removeSync(target)
  let after = await read()
  equal(affected(before, [], [], [target], [alias]), true)
  equal(affected(after, [], [], [target], [alias]), true)
  equal(after.distance([target])(alias), 0)
  ok(await proof(before, 'key', [alias]) != await proof(after, 'key', [alias]))
})

test('shared runners reach unconditional code, while observed modules reach their own imports', () => {
  equal(
    affected(alone, [at('c_test.ts')], [at('runner.ts')], [at('helper.ts')]),
    true,
  )
  equal(
    affected(alone, [at('c_test.ts')], [at('runner.ts')], [at('two.ts')]),
    false,
  )
  equal(
    affected(alone, [at('a_test.ts')], [], [at('helper.ts')], [
      at('plugin.ts'),
    ]),
    true,
  )
  equal(
    affected(alone, [at('a_test.ts')], [], [at('sub/new.txt')], [at('sub')]),
    true,
  )
})

write('types.ts', 'export type Input = string')
let typed = (await survey([at('a_test.ts')], () =>
  Promise.resolve({
    modules: [
      {
        specifier: `file://${at('a_test.ts')}`,
        dependencies: [{ type: { specifier: `file://${at('types.ts')}` } }],
      },
      { specifier: `file://${at('types.ts')}` },
    ],
    redirects: {},
  })))!

test('relevance includes type-only consumers', () => {
  equal(affected(typed, [at('a_test.ts')], [], [at('types.ts')]), true)
})

write('lazy.ts', "export let go = () => import('./subject.ts')")
write('named_test.ts', "new URL('./lazy.ts', import.meta.url)")
let loads = (table: Record<string, [string, boolean?][]>) => () =>
  Promise.resolve({
    modules: Object.entries(table).map(([m, deps]) => ({
      specifier: `file://${at(m)}`,
      dependencies: deps.map(([d, isDynamic]) => ({
        specifier: `./${d}`,
        code: { specifier: `file://${at(d)}` },
        ...isDynamic && { isDynamic },
      })),
    })),
    redirects: {},
  })
let lazy = (await survey(
  [at('lazy.ts'), at('named_test.ts')],
  loads({
    'lazy.ts': [['subject.ts', true]],
    'named_test.ts': [],
    'subject.ts': [],
  }),
))!
// What running `root` loads of `subject.ts`, given what it was recorded
// reading.
let runs = (root: string, reads?: string[]) =>
  affected(lazy, [at(root)], [], [at('subject.ts')], reads, lazy, true)

test('an import() reaches a file that asked for it, or has no record', () => {
  equal(runs('lazy.ts'), true)
  equal(runs('lazy.ts', []), false)
  equal(runs('lazy.ts', [at('subject.ts')]), true)
})

test('an import() in a module a file names always counts', () => {
  equal(runs('named_test.ts', []), true)
})

test('erased type dependencies reach checks but do not reach execution or its pass key', async () => {
  equal(typed.reaches([at('a_test.ts')], [at('types.ts')]), true)
  equal(typed.reaches([at('a_test.ts')], [at('types.ts')], false, true), false)
  let before = await key(typed, '', at('a_test.ts'), at('a_test.ts'), true)
  write('types.ts', 'export type Input = number')
  let changed = (await survey([at('a_test.ts')], () =>
    Promise.resolve({
      modules: [
        {
          specifier: `file://${at('a_test.ts')}`,
          dependencies: [{ type: { specifier: `file://${at('types.ts')}` } }],
        },
        { specifier: `file://${at('types.ts')}` },
      ],
      redirects: {},
    })))!
  equal(await key(changed, '', at('a_test.ts'), at('a_test.ts'), true), before)
  ok(
    await key(changed, '', at('a_test.ts')) !=
      await key(typed, '', at('a_test.ts')),
  )
})

test('distance counts imports from a change, and stops at a module that loads a whole platform', async () => {
  let fixture = Array.from({ length: WIDE }, (_, i) => `world${i}.ts`)
  let s = (await survey(
    [at('near_test.ts'), at('far_test.ts'), at('kernel_test.ts')],
    deno({
      'near_test.ts': ['subject.ts'],
      'far_test.ts': ['caller.ts'],
      'caller.ts': ['subject.ts'],
      'kernel_test.ts': ['kernel.ts'],
      'kernel.ts': ['subject.ts', ...fixture],
      'subject.ts': [],
      ...Object.fromEntries(fixture.map((m) => [m, []])),
    }),
  ))!
  let far = s.distance([at('subject.ts')])
  equal(far(at('subject.ts')), 0)
  equal(far(at('near_test.ts')), 1)
  equal(far(at('far_test.ts')), 2)
  equal(far(at('kernel.ts')), 1)
  equal(far(at('kernel_test.ts')), Infinity)
  equal(s.distance([at('kernel.ts')])(at('kernel_test.ts')), 1)
  ok(s.reaches([at('kernel_test.ts')], [at('subject.ts')]))
})

test('distance is 0 for the files of a changed package, and 1 for its importers and its files behind a whole platform', async () => {
  let fixture = Array.from({ length: WIDE }, (_, i) => `world${i}.ts`)
  let s = (await survey(
    [
      at('lib/README.md.ts'),
      at('app/kernel_test.ts'),
      at('use/lib_test.ts'),
      at('use/far_test.ts'),
    ],
    deno({
      'lib/README.md.ts': ['lib/mod.ts'],
      'lib/mod.ts': ['lib/render.ts', 'lib/other.ts'],
      'lib/render.ts': [],
      'lib/other.ts': [],
      'app/kernel_test.ts': ['app/kernel.ts'],
      'app/kernel.ts': ['app/apps.ts', ...fixture],
      'app/apps.ts': ['lib/render.ts'],
      'use/lib_test.ts': ['lib/other.ts'],
      'use/far_test.ts': ['use/helper.ts'],
      'use/helper.ts': ['lib/mod.ts'],
      ...Object.fromEntries(fixture.map((m) => [m, []])),
    }),
  ))!
  let owner = (path: string) => path.slice(dir.length + 1).split('/')[0]
  let far = s.distance([at('lib/render.ts'), at('app/apps.ts')], owner)
  equal(far(at('lib/README.md.ts')), 0)
  equal(far(at('use/lib_test.ts')), 1)
  equal(far(at('use/far_test.ts')), 3)
  equal(far(at('app/kernel_test.ts')), 1)
  equal(s.distance([at('lib/render.ts')])(at('lib/README.md.ts')), 2)
})

let packageFiles = [
  'app/consumer_test.ts',
  'lib/core_test.ts',
  'app/own_test.ts',
]
  .map(at)
let packageSurvey = (await survey(
  packageFiles,
  deno({
    'lib/core.ts': [],
    'lib/core_test.ts': ['lib/core.ts'],
    'app/changed.ts': ['lib/core.ts'],
    'app/own_test.ts': ['app/changed.ts'],
    'app/consumer_test.ts': ['lib/core.ts'],
  }),
))!
let packageOwner = (path: string) => path.slice(dir.length + 1).split('/')[0]

test('a shared-core change does not make its consumers mandatory when their package also changes', () => {
  let rank = packageSurvey.distance(
    [at('lib/core.ts'), at('app/changed.ts')],
    packageOwner,
  )
  equal(rank(at('app/consumer_test.ts')), 1)
  equal(within(packageFiles, rank, () => 100, 200), [
    at('lib/core_test.ts'),
    at('app/own_test.ts'),
  ])
})

test('concurrent cached lookups share a refresh and retain their own requested closures', async () => {
  let table = { 'refresh/a.ts': ['refresh/shared.ts'], 'refresh/shared.ts': [] }
  for (let file of Object.keys(table)) write(file, file)
  let queries: string[][] = []
  let began = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  let resolve = async (roots: string[]) => {
    queries.push(roots)
    if (queries.length == 2) {
      began.resolve()
      await finish.promise
    }
    return await deno(table)()
  }
  let saved = at('refresh/graph.json')
  let roots = [at('refresh/a.ts')]
  await remembered(resolve, saved)(roots)
  write('refresh/shared.ts', "import 'changed'")
  let first = remembered(resolve, saved)(roots)
  await began.promise
  let second = remembered(resolve, saved)([at('refresh/shared.ts')])
  finish.resolve()
  let [all, shared] = await Promise.all([first, second])
  equal(queries, [roots, [at('refresh/shared.ts')]])
  equal(all!.modules.length, 2)
  equal(shared!.modules.map((m) => m.specifier), [
    `file://${at('refresh/shared.ts')}`,
  ])
  await remembered(resolve, saved)(roots)
  equal(queries.length, 2)
})

test('a failed refresh releases queued lookups and new roots and file changes are still resolved', async () => {
  let table: Record<string, string[]> = { 'retry/a.ts': [], 'retry/b.ts': [] }
  for (let file of Object.keys(table)) write(file, file)
  let queries: string[][] = []
  let resolve = (roots: string[]) => {
    queries.push(roots)
    if (queries.length == 1) return Promise.reject(new Error('resolver failed'))
    let pending = roots.map((r) => r.slice(dir.length + 1))
    let found: Record<string, string[]> = {}
    for (let file of pending) {
      if (file in found) continue
      found[file] = table[file]
      pending.push(...table[file])
    }
    return deno(found)()
  }
  let saved = at('retry/graph.json')
  let first = remembered(resolve, saved)([at('retry/a.ts')])
  let second = remembered(resolve, saved)([at('retry/b.ts')])
  await throws(() => first, /resolver failed/)
  equal((await second)!.modules.map((m) => m.specifier), [
    `file://${at('retry/b.ts')}`,
  ])
  await remembered(resolve, saved)([at('retry/a.ts')])
  write('retry/next.ts', 'next')
  write('retry/b.ts', "import './next.ts'")
  table['retry/next.ts'] = []
  table['retry/b.ts'] = ['retry/next.ts']
  let updated = await remembered(resolve, saved)([at('retry/b.ts')])
  equal(updated!.modules.map((m) => m.specifier).sort(), [
    `file://${at('retry/b.ts')}`,
    `file://${at('retry/next.ts')}`,
  ])
  equal(queries, [
    [at('retry/a.ts')],
    [at('retry/b.ts')],
    [at('retry/a.ts')],
    [at('retry/b.ts')],
  ])
})

test('a survey shares exact resolution closures and detects regenerated inputs', async () => {
  write('snapshot/root.ts', 'imports generated')
  write('snapshot/generated.ts', 'old generated imports')
  write('snapshot/other.ts', 'unrelated')
  let npmPackages = {
    unused: { name: 'unused', dependencies: [], localPath: '/npm/unused' },
  }
  let resolve = deno({
    'snapshot/root.ts': ['snapshot/generated.ts'],
    'snapshot/generated.ts': [],
    'snapshot/other.ts': [],
  })
  let s = (await survey(
    [at('snapshot/root.ts'), at('snapshot/other.ts')],
    async () => ({
      ...await resolve(),
      npmPackages,
    }),
  ))!
  let roots = [at('snapshot/root.ts')]
  let info = await s.info(roots, [at('snapshot/generated.ts')])
  equal(info!.modules.map((m) => m.specifier).sort(), [
    `file://${at('snapshot/generated.ts')}`,
    `file://${at('snapshot/root.ts')}`,
  ])
  equal(info!.npmPackages, npmPackages)
  equal(await s.info([at('snapshot/new.example.ts')]), undefined)
  write('snapshot/generated.ts', 'new generated imports')
  equal(await s.info(roots, [at('snapshot/generated.ts')]), undefined)
})

test('path normalization belongs to its checkout context and preserves URL semantics', () => {
  let first = location('/checkout/one'), next = location('/checkout/two')
  for (let context of [first, next, first]) {
    let root = context.cwd
    equal(context.url('a b.ts'), `file://${root}/a%20b.ts`)
    equal(context.url('x/../a b.ts'), context.url('a b.ts'))
    equal(context.url('https://example.com/a?b#c'), 'https://example.com/a?b#c')
    equal(context.rel(`file://${root}/a%20b.ts`), 'a b.ts')
    equal(context.rel('file:///outside/a%20b.ts'), '/outside/a b.ts')
    equal(context.rel('jsr:@yaks/example'), 'jsr:@yaks/example')
    equal(
      named(
        "new URL('../data%20file.json', import.meta.url)",
        'sub/a.ts',
        context,
      ),
      ['data file.json'],
    )
  }
  equal(first.rel(next.url('a.ts')), '/checkout/two/a.ts')
  equal(next.rel(first.url('a.ts')), '/checkout/one/a.ts')
})

test("a page's plan is said from what deno said of other modules, and deno is asked only of a name none imports", async () => {
  let page = at('plan/a.ts')
  write('plan/a.ts', "import 'lexer'")
  let lexer = { specifier: 'lexer', code: { specifier: 'npm:/lexer@1' } }
  let asked: string[][] = []
  let ask = remembered((roots) => {
    asked.push(roots)
    return Promise.resolve({
      modules: [
        ...roots.map((r) => ({
          specifier: `file://${r}`,
          dependencies: [lexer],
        })),
        { specifier: 'npm:/lexer@1', kind: 'npm' },
      ],
      redirects: {},
    })
  }, at('plan/graph.json'))
  await ask([page])
  let plan = at('plan/.a.ts.plan.1.example.ts')
  write('plan/.a.ts.plan.1.example.ts', 'import "./a.ts"\nimport "lexer"\n')
  let said = (await ask([plan]))!.modules
  equal(asked, [[page]])
  equal(said.find((m) => m.specifier == `file://${plan}`)?.dependencies, [
    { specifier: './a.ts', code: { specifier: `file://${page}` } },
    lexer,
  ])
  equal(said.length, 3)
  write('plan/.a.ts.plan.1.example.ts', 'import "unheard"\n')
  await ask([plan])
  equal(asked, [[page], [plan]])
  Deno.removeSync(plan)
  equal((await ask([plan]))!.modules, [{ specifier: `file://${plan}` }])
  equal(asked.length, 2)
})

test('what part of a long ask answered is kept, so the next asks only for the rest', async () => {
  let roots = Array.from({ length: 501 }, (_, i) => at(`long/${i}.ts`))
  let asked: string[][] = []
  let ask = remembered((part) => {
    asked.push(part)
    return Promise.resolve(
      asked.length == 2 ? undefined : {
        modules: part.map((r) => ({ specifier: `file://${r}` })),
        redirects: {},
      },
    )
  }, at('long/graph.json'))
  equal(await ask(roots), undefined)
  equal((await ask(roots))!.modules.length, 501)
  equal(asked.length, 3)
  equal(asked[2], asked[1])
})

test("a member's changed manifest asks again of its own modules, and the root's of every one", async () => {
  let roots = ['member/file.ts', 'other/file.ts']
  let configs: Record<string, string> = {}
  let asked: string[][] = []
  let ask = remembered((part) => {
    asked.push(part)
    return Promise.resolve({
      modules: part.map((r) => ({ specifier: location().url(r) })),
      redirects: {},
    })
  }, at('manifest/graph.json'))
  let look = () => ask(roots, (path) => Promise.resolve(configs[path] ?? ''))
  await look()
  configs['member/package.json'] = 'changed'
  await look()
  configs['deno.lock'] = 'changed'
  await look()
  await look()
  equal(asked, [roots, ['member/file.ts'], roots])
})

test('a template import does not keep what a process wrote beside a page', async () => {
  let scratch = `beside/.b.ts.preact.t3.${Deno.pid}.example.ts`
  write('beside/a.ts', 'export let f = (n) => import(`./${n}.ts`)')
  write('beside/b.ts')
  write(scratch, "import './b.ts'")
  let resolve = deno({
    'beside/a.ts': ['beside/b.ts', scratch],
    'beside/b.ts': [],
    [scratch]: ['beside/b.ts'],
  })
  let saved = at('beside/graph.json')
  let reached = async (root: string) =>
    (await remembered(resolve, saved)([at(root)]))!.modules
      .map((m) => m.specifier.slice(`file://${dir}/`.length)).sort()
  // An example asked about by name is still answered.
  equal(await reached(scratch), [scratch, 'beside/b.ts'].sort())
  equal(await reached('beside/a.ts'), ['beside/a.ts', 'beside/b.ts'])
  Deno.removeSync(at(scratch))
  equal(await reached('beside/a.ts'), ['beside/a.ts', 'beside/b.ts'])
})
