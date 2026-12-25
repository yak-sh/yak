import { equal, test } from '@yaks/testing'
import { base, changes, edits, git, listed } from './test-changes.ts'

let changed = async (branch: string) => {
  let called: string[][] = []
  let run = (args: string[]) => {
    called.push(args)
    return Promise.resolve(
      args[0] == 'branch'
        ? `${branch}\n`
        : args[0] == 'merge-base' || args[0] == 'rev-parse'
        ? 'base-sha\n'
        : args[0] == 'diff'
        ? 'changed.ts\0renamed.ts\0'
        : 'new.ts\0changed.ts\0',
    )
  }
  let files = await changes({ run })
  return { files, called }
}
let branch = await changed('topic')
let main = await changed('main')

test('branch selection includes committed, working and untracked changes once', () => {
  equal(branch.files, ['changed.ts', 'renamed.ts', 'new.ts'])
  equal(branch.called[1], ['merge-base', 'main', 'HEAD'])
  equal(branch.called[2], [
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    'base-sha',
  ])
})

test('a snapshot without main is measured from its own first commit', async () => {
  let run = (main: string) => (args: string[]) =>
    args[0] == 'merge-base'
      ? Promise.reject(new Error('Not a valid object name main'))
      : Promise.resolve(
        args[0] == 'rev-list' ? 'first\n' : args[0] == 'branch' ? 'x\n' : main,
      )
  equal(await base(run('')), 'first')
  // With a main, the refusal is a real one.
  equal(
    await base(run('ref')).catch((e) => e.message),
    'Not a valid object name main',
  )
})

test('main selects the latest commit and working changes', () => {
  equal(main.called[1], ['rev-parse', 'HEAD^'])
  equal(main.called[2], [
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    'base-sha',
  ])
})

test('a copied checkout uses the supplied base without consulting local refs', async () => {
  let calls: string[][] = []
  let run = (args: string[]) => {
    calls.push(args)
    return Promise.resolve('')
  }
  let comparison = { run, at: 'HEAD' }
  await changes(comparison)
  await edits(comparison)
  equal(calls, [
    ['diff', '--name-only', '--no-renames', '-z', 'HEAD'],
    ['ls-files', '--others', '--exclude-standard', '-z'],
    ['diff', '--name-only', '--no-renames', '-z', 'HEAD'],
    ['ls-files', '--others', '--exclude-standard', '-z'],
  ])
})

let before = "import { x } from './x.ts'\nexport let a = () => x\nlet b = 2"
let edited = (after: string, source = before) =>
  edits({
    run: ([arg]) =>
      Promise.resolve(arg == 'diff' ? 'm.ts\0' : arg == 'show' ? source : ''),
    at: 'HEAD',
    read: () => Promise.resolve(after),
  })
let named = async (after: string) =>
  Object.fromEntries(
    Object.entries(await edited(after)).map((
      [path, { names }],
    ) => [path, names]),
  )

test('a module left as it was changes nothing its importers see', async () => {
  equal(await edited(before), { 'm.ts': { names: [], bodies: true } })
})

test('test selection names the declarations whose runtime code changed', async () => {
  equal(
    await named(
      "import {\n  type A,\n  x,\n} from './x.ts'\n/** docs */\n" +
        'export let a = () => x + 1\nlet b = 2',
    ),
    { 'm.ts': ['a'] },
  )
  equal(await named(before.replace('let b = 2', '')), { 'm.ts': ['b'] })
})

test('an edit to one named case keeps that case when its setup is unchanged', async () => {
  let path = 'm_test.ts'
  let setup = "import { test } from '@yaks/testing'\nlet fixture = 1"
  let original = `${setup}\ntest('one', () => fixture)\ntest('two', () => 2)`
  let after = original.replace('=> 2', '=> 3') + "\ntest('three', () => 4)"
  let selected = async (text: string) =>
    (await edits({
      paths: [path],
      at: 'HEAD',
      run: () => Promise.resolve(original),
      read: () => Promise.resolve(text),
    }))[path].cases
  equal(await selected(after), ['two', 'three'])
  equal(await selected(after.replace('fixture = 1', 'fixture = 0')), undefined)
  equal(
    await selected(after.replace("\ntest('one', () => fixture)", '')),
    undefined,
  )
})

test('an import edit changes what says the names it binds', async () => {
  equal(await named(before.replace('./x.ts', './y.ts')), { 'm.ts': ['a'] })
  equal(await named(before.replace('{ x }', '{ y as x }')), { 'm.ts': ['a'] })
  equal(await named("import { y } from './y.ts'\n" + before), { 'm.ts': [] })
  equal(await named(before + '\nconsole.log(x)'), { 'm.ts': ['*'] })
  equal(
    await named(before.replace('./x.ts', './y.ts') + '\nconsole.log(x)'),
    { 'm.ts': ['*', 'a'] },
  )
})

test('a top-level call or an import for its effect changes the whole module', async () => {
  equal(await named(before + '\na()'), { 'm.ts': ['*'] })
  equal(await named("import './y.ts'\n" + before), { 'm.ts': ['*'] })
})

test('a comment and a type-only edit leave runtime declarations alone', async () => {
  equal(
    await named("import type { T } from './t.ts'\n/** docs */\n" + before),
    { 'm.ts': [] },
  )
})

test('an edit confined to a typed function body preserves its callable type', async () => {
  let typed = 'export let amount = (x: number): number => x'
  equal((await edited(typed + ' + 1', typed))['m.ts'], {
    names: ['amount'],
    bodies: true,
  })
  equal(
    (await edited(typed.replace('(x: number)', '(x: string)'), typed))['m.ts']
      .bodies,
    false,
  )
  equal(
    (await edited(typed + ' as never\nexport type T = string', typed))['m.ts']
      .bodies,
    false,
  )
  equal(
    (await edited(typed + " + (void import('./globals.ts'), 1)", typed))['m.ts']
      .bodies,
    false,
  )
  equal(
    (await edited(before.replace('=> x', '=> x + 1')))['m.ts'].bodies,
    false,
  )
})

test('deployment comments leave the test bindings alone and binding edits reach their consumers', async () => {
  let path = 'workers/yak/wrangler.toml'
  let original =
    '[[ratelimits]]\nname = "SIGNIN_RATE"\nsimple = { limit = 5, period = 60 }'
  let compared = async (text: string) =>
    (await edits({
      paths: [path],
      at: 'HEAD',
      run: () => Promise.resolve(original),
      read: () => Promise.resolve(text),
    }))[path].names
  equal(await compared('# A credential used by a deploy\n' + original), [])
  equal(await compared(original.replace('limit = 5', 'limit = 2')), ['*'])
  equal(await compared('[[ratelimits]'), ['*'])
})

test('a listing changes with the paths a change adds or removes, not those it edits', async () => {
  let dir = await Deno.makeTempDir()
  try {
    let run = (args: string[]) => git(['-C', dir, ...args])
    await Deno.writeTextFile(`${dir}/edited.ts`, '1')
    await Deno.writeTextFile(`${dir}/removed.ts`, '1')
    await run(['init', '-q'])
    await run(['add', '.'])
    await run([
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-qm',
      'a',
    ])
    let at = (await run(['rev-parse', 'HEAD'])).trim()
    await Deno.writeTextFile(`${dir}/edited.ts`, '2')
    await Deno.remove(`${dir}/removed.ts`)
    await Deno.writeTextFile(`${dir}/added.ts`, '1')
    equal(await listed({ run, at }), ['removed.ts', 'added.ts'])
    equal(await changes({ run, at }), ['edited.ts', 'removed.ts', 'added.ts'])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})
