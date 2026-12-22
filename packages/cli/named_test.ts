import { equal, test } from '@yaks/testing'
import { reported, unknownIn } from './named.ts'
import { cli, type Command, GLOBALS, helpTool } from './run.ts'

let run = () => 0
let tools: Command[] = [
  { name: 'task_list', noun: 'task', verb: 'list', description: '', run },
  { name: 'session_new', noun: 'session', verb: 'new', description: '', run },
  { name: 'auth', description: '', run },
  { name: 'logs', description: '', run },
]
let said = (text: string) =>
  unknownIn(text, tools, GLOBALS.properties).map((u) => u.said)

test('a command nothing answers to is found, with its line and the nearest', () => {
  equal(unknownIn('Sign in:\n\nrun `yak login` or `yak lgos`.', tools), [
    { line: 3, said: 'yak login', nearest: ['yak logs'] },
    { line: 3, said: 'yak lgos', nearest: ['yak logs'] },
  ])
})

test('a command, a noun alone and a flat name are not found', () => {
  equal(said('`yak task list --all`, `yak session`, `yak task_list`'), [])
  equal(said('`yak auth github`, `yak list task`, `yak`, `yak <app> …`'), [])
})

test('global options and their values are skipped', () => {
  equal(said('`yak --config x.json task list`'), [])
  equal(said('`yak --json --host=yaks.app -h task list`'), [])
  equal(said('`yak --config x.json login`'), ['yak login'])
})

test('a noun with a word that is none of its verbs is found', () => {
  equal(unknownIn('`yak session nw --model x`', tools), [
    { line: 1, said: 'yak session nw', nearest: ['yak session new'] },
  ])
})

test('fenced code is read a command line at a time, prose is not read', () => {
  let text = [
    'yak login is prose.',
    '```sh',
    '$ YAK_AS=me yak login && yak task list | yak secret set',
    '# yak is a comment here',
    '```',
    ' * ```',
    ' * yak signin',
    ' * ```',
  ].join('\n')
  equal(unknownIn(text, tools).map((u) => [u.line, u.said]), [
    [3, 'yak login'],
    [3, 'yak secret'],
    [7, 'yak signin'],
  ])
})

test('a finding reads as file:line, what was said and what was meant', () => {
  equal(
    reported({ line: 3, said: 'yak login', nearest: ['yak auth'] }, 'a.md'),
    'a.md:3  yak login  (did you mean: yak auth?)',
  )
  equal(reported({ line: 3, said: 'yak login', nearest: [] }), '3  yak login')
})

let files: Record<string, string> = {
  'good.md': "`yak task list` and the host's `yak app list`",
  'bad.md': 'x\n`yak session nw`',
}
let far: Command[] = [
  { name: 'app_list', noun: 'app', verb: 'list', description: '', run },
]
let checked = async (...names: string[]) => {
  let printed: string[] = []
  let elsewhere = () => Promise.resolve(far)
  let code = await cli([helpTool({ elsewhere }), ...tools], {
    argv: ['help', '--check', ...names],
    host: 'yaks.test',
    reads: { file: (path) => files[path], stdin: () => '' },
    out: (l) => printed.push(l),
    note: (l) => printed.push(l),
    env: () => undefined,
    ask: () => Promise.resolve({ tools: [] }),
  })
  return { code, printed }
}

test('yak help --check prints each finding and exits 1', async () => {
  equal(await checked('good.md', 'bad.md'), {
    code: 1,
    printed: ['bad.md:2  yak session nw  (did you mean: yak session new?)'],
  })
})

test('yak help --check exits 0 on files that name only commands', async () => {
  equal(await checked('good.md'), { code: 0, printed: [] })
})
