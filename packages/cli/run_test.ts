/// <reference lib="deno.ns" />
// The runner at its pure seam: a list of tools is the whole registry, the
// first to name a word wins, one usage draws them all, a two-word tool answers
// to either order, and an app's command becomes the `command` call it stands
// for. Nothing here opens a socket — `ask` is a function that records what it
// was asked.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import type { Tool } from '@yaks/graph'
import { toolDefinition } from '@yaks/vocab/tools'
import { argsFor, type Reads, Usage } from './args.ts'
import { appStray, appTools } from './commands.ts'
import { Unauthorized } from './rpc.ts'
import { commands } from './platform.ts'
import { globals as adminGlobals } from '../admin/cli.ts'
import { adminDoc } from '../admin/vocab.ts'
import { toolsIn } from '@yaks/vocab/tools'
import {
  callOver,
  cli,
  type Command,
  commandFor,
  globals,
  helpTool,
  nouns,
  nounUsage,
  type Opts,
  parentVia,
  unique,
  usage,
  via,
} from './run.ts'
import { commandOf } from './tool.ts'

let asked: { name: string; arguments: Record<string, unknown> }[] = []
let printed: string[] = []

let reads: Reads = { file: () => 'FILE', stdin: () => 'STDIN' }

let ran = (tools: Command[], argv: string[], opts: Opts = {}) => {
  asked = []
  printed = []
  return cli(tools, {
    argv,
    host: 'yaks.test',
    reads,
    out: (l) => printed.push(l),
    note: (l) => printed.push(l),
    env: () => undefined,
    ask: (method, params) => {
      if (method == 'tools/list') return Promise.resolve({ tools: [] })
      asked.push(params as typeof asked[number])
      let result = { content: [{ type: 'text', text: 'done' }] }
      let { name, arguments: given } = params as typeof asked[number]
      // The host has one app, recipes: any other name is no app of its.
      if (name == 'commands' && given.app && given.app != 'recipes') {
        return Promise.resolve({
          ...result,
          structuredContent: {
            result: [{
              entity: { eid: '$commands' },
              output: { value: { commands: [] } },
            }],
          },
        })
      }
      if ((params as { name: string }).name == 'commands') {
        return Promise.resolve({
          ...result,
          structuredContent: {
            result: [{
              entity: { eid: '$commands' },
              output: {
                value: {
                  commands: [{
                    name: 'add_recipe',
                    at: 'recipes',
                    input: {
                      type: 'object',
                      required: ['title'],
                      properties: {
                        title: { type: 'string' },
                        serves: { type: 'integer' },
                      },
                    },
                  }],
                },
              },
            }],
          },
        })
      }
      return Promise.resolve(result)
    },
    ...opts,
  })
}

let saying = (name: string): Command[] => [
  { name, description: `the ${name} word`, run: () => 0 },
  {
    name: 'both',
    description: `${name}’s both`,
    run: () => (printed.push(name), 0),
  },
]

let TAIL = "\n\nyak <command> --help  a command's arguments and options" +
  '\nyak help --global     the options every command takes'

let one = saying('one')
let two = saying('two')

test('a flag a command declares is its own once its name is typed', async () => {
  let install = commands({
    tools: [{
      name: 'app_install',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, as: { type: 'string' } },
        required: ['name'],
      },
    }],
  })
  // Before the name the flag selects the account; after it, it is the tool's.
  for (let copy of [['--as', 'my-books'], ['--as=my-books'], ['as=my-books']]) {
    let selected: (string | undefined)[] = []
    assertEquals(
      await ran(
        [],
        ['--as', 'installer', 'app_install', '--name', 'reading-list', ...copy],
        { more: (c) => (selected.push(c.as), install) },
      ),
      0,
    )
    assertEquals(selected, ['installer'])
    assertEquals(asked, [{
      name: 'app_install',
      arguments: { name: 'reading-list', as: 'my-books' },
    }])
  }
  assertEquals(await ran(install, ['app_install', '--help']), 0)
  assert(printed[0].includes('[--as <string>]'))
  assert(!printed[0].includes('as='))
  assert(!usage([{ tools: install }]).includes('as='))
})

test('auth takes its own --as, and its help lists the name as an argument', async () => {
  let received: Record<string, unknown> | undefined
  let seen: string | undefined
  let auth: Command = {
    name: 'auth',
    description: 'List integrations or sign in.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'integration name or title' },
        as: { type: 'string', description: 'outside account' },
      },
    },
    positional: ['name'],
    run: (args, c) => {
      received = args
      seen = c.as
      return 0
    },
  }
  assertEquals(await ran([auth], ['auth', 'x', '--as', 'y']), 0)
  assertEquals(received, { name: 'x', as: 'y' })
  assertEquals(seen, undefined)
  assertEquals(await ran([auth], ['auth', '--help']), 0)
  let [head, rest] = printed[0].split('Arguments:')
  let [args, options] = rest.split('Options:')
  assert(head.startsWith('Usage: yak auth [name] [--as <string>]'), head)
  assert(args.includes('  [name]  integration name or title'), args)
  assert(options.includes('  --as <string>  outside account'), options)
  assert(!printed[0].includes('--name'))
  assert(!printed[0].includes('as='))
})

test('admin tools explicitly receive the account selector', async () => {
  let fee = toolsIn(adminDoc).find((t) => t.name == 'admin_fee')!
  let received: Record<string, unknown> | undefined
  assertEquals(
    await ran([{
      ...fee,
      globals: adminGlobals?.[fee.name!],
      run: (args) => {
        received = args
        return 0
      },
    }], ['admin', 'fee', '--as', 'installer']),
    0,
  )
  assertEquals(received, { as: 'installer' })
})

test('YAK_AS selects the account for a process, and --as outranks it', () => {
  let env = harness({ YAK_AS: 'probe@bot.yak.sh' })
  assertEquals(globals([], env).as, 'probe@bot.yak.sh')
  assertEquals(globals(['--as', 'admin'], env).as, 'admin')
  assertEquals(globals([], harness({ YAK_AS: '' })).as, undefined)
})

test('one list is the registry, and the first to name a word wins', async () => {
  assertEquals(await ran([...one, ...two], ['one']), 0)
  assertEquals(await ran([...one, ...two], ['both']), 0)
  assertEquals(printed, ['one'])
  assertEquals(await ran([...two, ...one], ['both']), 0)
  assertEquals(printed, ['two'])
  assertEquals(await ran([...one, ...two], ['neither']), 2)
  assert(printed.join('\n').includes('no command called neither'), printed[0])
})

test('two tools that answer to one line are refused, either order', () => {
  let t = { noun: 'session', verb: 'list', description: '', run: () => 0 }
  unique([t])
  assertThrows(() => unique([t, t]), Error, 'two tools answer to')
  assertThrows(
    () => unique([t, { ...t, noun: 'list', verb: 'session' }]),
    Error,
    'two tools answer to',
  )
})

test('a two-word tool answers to either order, and gives up both words', () => {
  let t = { noun: 'session', verb: 'list', description: '', run: () => 0 }
  assertEquals(commandFor([t], ['session', 'list', '--all'])?.args, ['--all'])
  assertEquals(commandFor([t], ['list', 'session', '--all'])?.args, ['--all'])
  assertEquals(commandFor([t], ['list']), undefined)
  assertEquals(commandFor([t], ['session_list', '--all'])?.args, ['--all'])
})

test('a flat name is typed as two words, and still answers to itself', () => {
  let declared = { 'yak.sh/command': { noun: 'app', verb: 'files' } }
  let tools = commands({
    tools: [
      { name: 'app_list' },
      { name: 'gallery_code_review' },
      { name: 'about' },
      { name: 'store_files', _meta: declared },
      // Its split is the pair `store_files` declared, so it stays one word.
      { name: 'app_files' },
    ],
  })
  let named = (argv: string[]) => {
    let found = commandFor(tools, argv)
    return found && [found.verb.name, found.args]
  }
  assertEquals(named(['app', 'list', '--all']), ['app_list', ['--all']])
  assertEquals(named(['app_list', '--all']), ['app_list', ['--all']])
  assertEquals(named(['gallery', 'code_review']), ['gallery_code_review', []])
  assertEquals(named(['gallery_code_review']), ['gallery_code_review', []])
  assertEquals(named(['about']), ['about', []])
  assertEquals(named(['app', 'files']), ['store_files', []])
  assertEquals(named(['app_files']), ['app_files', []])
  assertEquals(nouns(tools).map(([noun, said]) => [noun, said.length]), [
    ['', 2],
    ['app', 2],
    ['gallery', 1],
  ])
  assert(
    nounUsage(tools, 'app', { nouns: { app: 'Apps' } })!.startsWith(
      'app  Apps\n  list',
    ),
  )
})

test('a tool that said one word answers to that word, and eats one', () => {
  let noun = { noun: 'history', description: '', run: () => 0 }
  let verb = { verb: 'land', description: '', run: () => 0 }
  assertEquals(commandOf(noun), 'history')
  assertEquals(commandOf(verb), 'land')
  assertEquals(commandFor([noun], ['history', 'T-5'])?.args, ['T-5'])
  assertEquals(commandFor([verb], ['land', '--allow-revert=x'])?.args, [
    '--allow-revert=x',
  ])
  unique([noun, verb])
  assertThrows(() => unique([noun, noun]), Error, 'two tools answer to')
})

test('one usage draws every tool, one column throughout', async () => {
  await ran([...one, ...appTools], [], { about: 'the head' })
  let page = printed.join('\n')
  assert(page.startsWith('the head'), page)
  assert(page.endsWith(TAIL), page)
  // `both` is named once and drawn once, under the tool that answers for it.
  assertEquals(page.match(/^ {2}both\b/gm)?.length, 1)
  assert(page.includes('one’s both'), page)
  // A row is a command and its title: arguments are on its own help page.
  assert(!page.includes('--app'), page)
})

test('a table that cannot be had is a reason on the page, not no page', async () => {
  await ran(one, [], {
    more: () => {
      throw new Error('no server')
    },
  })
  let page = printed.join('\n')
  assert(page.includes('the one word'), page)
  assert(page.includes('(no server)'), page)
})

test('a line nothing placed, on a machine with no graph, is told how to start one', async () => {
  let more = () => {
    throw new Error('sign in')
  }
  let nowhere = 'no graph here: init one'
  // The page and a line the host would have answered both say it, in place of
  // the host's refusal.
  await ran(one, [], { more, nowhere })
  assert(printed.join('\n').endsWith(`(${nowhere})`), printed.join('\n'))
  assertEquals(await ran(one, ['task', 'list'], { more, nowhere }), 1)
  assertEquals(printed, [`yak: ${nowhere}`])
  // A line that named its host hears the host.
  await ran(one, ['--host', 'yaks.test', 'task', 'list'], { more, nowhere })
  assertEquals(printed, ['yak: sign in'])
})

test('a command not offered here is off the page, and still runs and helps', async () => {
  let box: Command = {
    name: 'restart',
    description: 'roll the box',
    offered: () => false,
    run: () => (printed.push('rolled'), 0),
  }
  let help = helpTool()
  await ran([help, ...one, box], [])
  assert(!printed.join('\n').includes('roll the box'), printed.join('\n'))
  await ran([help, ...one, box], ['help', 'restart'])
  assert(printed.join('\n').includes('roll the box'), printed.join('\n'))
  assertEquals(await ran([help, ...one, box], ['restart']), 0)
  assertEquals(printed, ['rolled'])
})

test('a table that costs a round trip is not asked on a line that misses it', async () => {
  let asks = 0
  let more = () => {
    asks++
    return [{ name: 'far', description: 'over there', run: () => 0 }]
  }
  assertEquals(await ran(one, ['one'], { more }), 0)
  assertEquals(asks, 0)
  assertEquals(await ran(one, ['far'], { more }), 0)
  assertEquals(asks, 1)
})

test('a word a cached table lacks is asked past the cache before it is an app', async () => {
  let fresh: boolean[] = []
  let more: Opts['more'] = (_c, o) => {
    fresh.push(!!o?.fresh)
    return [
      o?.fresh
        ? { noun: 'task', verb: 'list', description: '', run: () => 7 }
        : { name: 'task_list', description: '', run: () => 0 },
    ]
  }
  assertEquals(await ran([], ['task', 'list'], { more, stray: appStray }), 7)
  assertEquals(fresh, [false, true])
  assertEquals(asked, [])
})

test('an argument a cached schema lacks is read against the server\u2019s list once', async () => {
  let ship = (props: string[]): Command => ({
    name: 'ship',
    description: '',
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(props.map((p) => [p, { type: 'string' }])),
    },
    run: (args) => (args.into ? 7 : 0),
  })
  // The host's list, asked from the host itself or past a graph at home that
  // lacks the tool.
  let fresh: boolean[] = []
  let more: Opts['more'] = (c, o) => {
    if (c.config) return []
    fresh.push(!!o?.fresh)
    return [ship(o?.fresh ? ['app', 'into'] : ['app'])]
  }
  let home = (name: string) => name == 'YAK_CONFIG' ? 'home.json' : undefined
  for (let env of [() => undefined, home]) {
    fresh = []
    assertEquals(await ran([], ['ship', '--into=web'], { more, env }), 7)
    assertEquals(fresh, [false, true])
    // Still unknown on the server's own list: refused, after one extra ask.
    fresh = []
    assertEquals(await ran([], ['ship', '--nope=1'], { more, env }), 2)
    assertEquals(fresh, [false, true])
  }
})

test('`yak command` builds the command call, with the app it was given', async () => {
  assertEquals(
    await ran(appTools, [
      'command',
      'add_recipe',
      '--app',
      'recipes',
      '--title=Lemon cake',
      '--serves=4',
    ]),
    0,
  )
  assertEquals(asked, [{ name: 'commands', arguments: { app: 'recipes' } }, {
    name: 'command',
    arguments: {
      name: 'add_recipe',
      app: 'recipes',
      args: { title: 'Lemon cake', serves: 4 },
    },
  }])
})

test('`yak <app> <command>` is the same call, the app named by the word', async () => {
  assertEquals(
    // Aimed at a host: a machine with its own graph opens that instead.
    await ran(appTools, [
      '--host',
      'yaks.test',
      'recipes',
      'add_recipe',
      '--title=@page.md',
    ], { stray: appStray }),
    0,
  )
  assertEquals(asked, [{ name: 'commands', arguments: { app: 'recipes' } }, {
    name: 'command',
    // @path is that file, the same syntax every value here takes.
    arguments: { name: 'add_recipe', app: 'recipes', args: { title: 'FILE' } },
  }])
})

test('`yak tool <name>` is `yak command <name>`, not an app named tool', async () => {
  assertEquals(
    await ran(appTools, [
      'tool',
      'add_recipe',
      '--app',
      'recipes',
      '--title=Pie',
    ], { stray: appStray }),
    0,
  )
  assertEquals(asked, [{ name: 'commands', arguments: { app: 'recipes' } }, {
    name: 'command',
    arguments: { name: 'add_recipe', app: 'recipes', args: { title: 'Pie' } },
  }])
})

test('a host whose tool list fails says why, and reads no arguments', async () => {
  let refused = () => Promise.reject(new Error('connection refused'))
  assertEquals(
    await ran(appTools, ['graph', 'show', 'M-4455'], {
      stray: appStray,
      more: refused,
    }),
    1,
  )
  assertEquals(printed, ['yak: connection refused'])
  assertEquals(asked, [])
})

test('a stray needs a second word, and a tool of its own is never one', async () => {
  // One word alone names nothing: `yak recipes` is a typo, not a command.
  assertEquals(await ran(appTools, ['recipes'], { stray: appStray }), 2)
  assertEquals(
    await ran(appTools, ['recipes', '--json'], {
      stray: appStray,
    }),
    2,
  )
  assertEquals(asked, [])
  // And a table that names the word answers before any stray is asked.
  assertEquals(
    await ran([...one, ...appTools], ['one', 'add_recipe'], {
      stray: appStray,
    }),
    2,
  )
  assertEquals(asked, [])
})

test('a line that opened a graph asks no host about a word the graph lacks', async () => {
  assertEquals(
    await ran(appTools, ['--config', 'here.json', 'show', 'T-1'], {
      stray: appStray,
    }),
    2,
  )
  assertEquals(asked, [])
  assert(printed.join('\n').includes('no command called show'))
})

test('a word the graph found at home lacks is the host’s, run as the host’s', async () => {
  // The graph here lists `mine`; the host lists `theirs`. `more` answers by
  // where it was aimed, the way yak.ts's table does.
  let aimedAt: (string | undefined)[] = []
  let more: Opts['more'] = (c) => {
    aimedAt.push(c.config)
    return [{
      name: c.config ? 'mine' : 'theirs',
      description: '',
      run: (_args, c) => (printed.push(`ran at ${c.config ?? c.host}`), 0),
    }]
  }
  let home = (name: string) => name == 'YAK_CONFIG' ? 'home.json' : undefined
  assertEquals(await ran([], ['theirs'], { more, env: home }), 0)
  assertEquals(printed, ['ran at yaks.test'])
  assertEquals(await ran([], ['mine'], { more, env: home }), 0)
  assertEquals(printed, ['ran at home.json'])
  // A word neither has is a usage error naming both.
  assertEquals(await ran([], ['nobody'], { more, env: home }), 2)
  assert(printed.join('\n').includes('no command called nobody'))
  // A config the line named is the one place it means: no host is asked.
  aimedAt = []
  assertEquals(
    await ran([], ['--config', 'here.json', 'theirs'], { more, env: home }),
    2,
  )
  assertEquals(aimedAt.includes(undefined), false)
})

test('a word the host’s cached list lacks is asked of the host again', async () => {
  // The host's cache predates a tool its release added; the fresh list has it.
  let more: Opts['more'] = (c, o) =>
    c.config ? [] : [{
      name: o?.fresh ? 'added' : 'old',
      description: '',
      run: () => (printed.push('ran added'), 0),
    }]
  let home = (name: string) => name == 'YAK_CONFIG' ? 'home.json' : undefined
  assertEquals(await ran([], ['added'], { more, env: home }), 0)
  assertEquals(printed, ['ran added'])
})

test('a word nothing here has says where commands are listed, and how to sign in to the host', async () => {
  let home = (name: string) => name == 'YAK_CONFIG' ? 'home.json' : undefined
  let more = (failure: Error): Opts['more'] => (c) => {
    if (!c.config) throw failure
    return []
  }
  for (
    let [failure, why] of [
      [
        new Unauthorized('sign in at a page'),
        'sign in to it with `yak auth yaks.test`',
      ],
      [new Error('connection refused'), 'connection refused'],
    ] as const
  ) {
    assertEquals(
      await ran([], ['nonsense'], { more: more(failure), env: home }),
      1,
    )
    assertEquals(printed, [
      'yak: home.json has nothing called nonsense (`yak help` lists what ' +
      `it has), and yaks.test could not be asked: ${why}`,
    ])
  }
})

test('an undeclared positional is refused after fetching the app schema', async () => {
  assertEquals(await ran(appTools, ['command', 'add_recipe', 'lemon']), 2)
  assert(
    printed.join('\n').includes('Unexpected argument lemon'),
    printed.join('\n'),
  )
  assertEquals(asked, [{ name: 'commands', arguments: {} }])
})

test('an invalid argument shows the command’s usage with its error', async () => {
  let list: Command = {
    noun: 'session',
    verb: 'list',
    description: 'List sessions',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer' } },
    },
    run: () => 0,
  }
  assertEquals(await ran([list], ['session', 'list', '--limit=nope']), 2)
  assert(printed[0].includes('--limit wants a number, got nope'))
  assert(printed[0].includes('yak session list [--limit <integer>]'))
})

// One declaration, read by a command line the way a transport reads it.
let t: Tool = {
  ...toolDefinition({
    noun: 'session',
    verb: 'list',
    description: 'sessions',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['scope'],
      properties: {
        scope: { type: 'string' },
        limit: { type: 'integer', minimum: 1, default: 20, short: 'n' },
        all: { type: 'boolean', short: 'a' },
        status: { type: 'string', enum: ['open', 'done'] },
      },
    },
    positional: ['scope'],
  }),
  run: () => [],
}
let said = (argv: string[]) => argsFor(t, argv, reads)

test('JSON schema arguments provide typed options and defaults', async () => {
  assertEquals(
    await said(['root', '-n', '3', '-a', '--status=done']),
    { scope: 'root', limit: 3, all: true, status: 'done' },
  )
  assertEquals(await said(['root']), { scope: 'root', limit: 20 })
  assertEquals((await said(['--', '--literal'])).scope, '--literal')
})

test('JSON schema arguments refuse what the schema does not allow', async () => {
  await assertRejects(() => said(['root', '--limit=0']), Usage, 'Invalid tool')
  await assertRejects(() => said([]), Usage, 'Invalid tool')
  await assertRejects(
    () => said(['root', '--status=bad']),
    Usage,
    'Invalid tool',
  )
  await assertRejects(
    () => said(['root', '--limit=1.5']),
    Usage,
    'Invalid tool',
  )
})

test('an option the schema does not declare is refused', async () => {
  await assertRejects(
    () => said(['root', '--unknown']),
    Usage,
    '--unknown is not an option.',
  )
})

let verbs: Command[] = ['list', 'new'].map((verb) => ({
  noun: 'session',
  verb,
  ...verb == 'new' ? { example: `--title 'Fix it'` } : {},
  description: `${verb} sessions`,
  inputSchema: {
    type: 'object',
    properties: { title: { type: 'string' }, limit: { type: 'integer' } },
  },
  run: () => 0,
}))
let secret: Command = { name: 'secret', description: 'keys', run: () => 0 }

test('an unknown first word names the nearest commands', async () => {
  let flat: Command = { name: 'secret_set', description: '', run: () => 0 }
  assertEquals(
    await ran([secret], ['sesion'], { more: () => [...verbs, flat] }),
    2,
  )
  assertEquals(printed, [
    'yak: no command called sesion.\nDid you mean: session?\n' +
    '`yak` lists every command.',
  ])
  assertEquals(await ran([secret, ...verbs], ['secert']), 2)
  assert(printed[0].includes('Did you mean: secret?'), printed[0])
  assertEquals(await ran([secret], ['secret_st'], { more: () => [flat] }), 2)
  assert(printed[0].includes('Did you mean: secret_set?'), printed[0])
  assertEquals(await ran([secret, ...verbs], ['bogus']), 2)
  assertEquals(printed, [
    'yak: no command called bogus.\n`yak` lists every command.',
  ])
})

test('an unknown verb names the nearest of its noun’s, then the noun’s table', async () => {
  let groups = () =>
    Promise.resolve({ session: 'Sessions: start one, list them.' })
  assertEquals(await ran(verbs, ['session', 'lst'], { nouns: groups }), 2)
  let [first, blank, ...table] = printed[0].split('\n')
  assertEquals(
    [first, blank],
    ['yak: session has no verb called lst. Did you mean: list?', ''],
  )
  assertEquals(table[0], 'session  Sessions: start one, list them.')
  assert(table[1].includes('list sessions'), table[1])
  assertEquals(
    await ran([...verbs, helpTool()], ['help', 'session', 'nw'], {
      nouns: groups,
    }),
    2,
  )
  assert(printed[0].includes('no verb called nw. Did you mean: new?'))
})

test('an unknown option names the nearest one and the line to type, not the whole page', async () => {
  assertEquals(await ran(verbs, ['session', 'new', '--titel', 'x']), 2)
  assertEquals(printed, [
    'yak session new: --titel is not an option. Did you mean --title?\n\n' +
    'Usage: yak session new [--title <string>] [--limit <integer>]\n' +
    "Example: yak session new --title 'Fix it'\n" +
    '`yak session new --help` shows every option',
  ])
})

test('declaration is JSON Schema validated without component association', () => {
  assertThrows(
    () => toolDefinition({ noun: ['session'], verb: 'list', description: '' }),
    Error,
  )
  assertThrows(
    () =>
      toolDefinition({
        noun: 'session',
        verb: 'list',
        description: '',
        positional: ['absent'],
      }),
    Error,
    'unknown property',
  )
})

test('a usage page with no head is the tools and where help is', () => {
  assertEquals(
    usage([{ tools: one }]),
    '  one   the one word\n  both  one’s both' + TAIL,
  )
})

// A noun is one row holding its verbs, and a tool that said one word alone
// is a row of its own: `search` is not a kind of `graph`.
let tiered: Command[] = [
  { name: 'search', verb: 'search', description: 'Search', run: () => 0 },
  { noun: 'graph', verb: 'apply', description: 'Apply', run: () => 0 },
  { noun: 'graph', verb: 'query', description: 'Query', run: () => 0 },
]

test('a usage page is one row per noun and per single command', () => {
  assertEquals(
    usage([{ tools: tiered, nouns: { graph: 'The graph.' } }]),
    '  search  Search\n  graph   The graph.' + TAIL,
  )
})

// A single-word command and a noun group of one name are one row, drawn with
// the group’s line. The command still answers to its one word.
test('a command and a noun group of one name are one row, with the group’s line', () => {
  let same: Command[] = [
    { name: 'visualize', description: 'Read the anatomy', run: () => 0 },
    {
      noun: 'visualize',
      verb: 'anatomy',
      description: 'Anatomy',
      run: () => 0,
    },
    {
      noun: 'visualize',
      verb: 'activity',
      description: 'Activity',
      run: () => 0,
    },
  ]
  assertEquals(
    usage([{ tools: same, nouns: { visualize: 'Reads the platform.' } }]),
    '  visualize  Reads the platform.' + TAIL,
  )
  assert(commandFor(same, ['visualize']) !== undefined)
})

// 200 tools as yaks.app lists them: flat names under 25 nouns, some declared
// as two words, and a few single words with long titles.
let many: Command[] = Array.from({ length: 200 }, (_, i) => {
  let noun = `noun${i % 25}`
  let verb = `verb_number_${i}`
  let description = `Does thing ${i} ` + 'with many words '.repeat(8) + 'ok.'
  let run = () => 0
  return i % 40 == 39
    ? { name: `single${i}`, description, run }
    : i % 2
    ? { noun, verb, description, run }
    : { name: `${noun}_${verb}`, description, run }
})

test('200 tools list in under 70 lines, none over the width', () => {
  for (let columns of [80, 100, 60]) {
    let page = usage([
      {
        heading: 'This box (~/.yak/yak.json)',
        tools: tiered,
        nouns: { graph: 'The graph.' },
      },
      {
        heading: 'yaks.app (signed in as a@b.test)',
        tools: many,
        nouns: Object.fromEntries(
          Array.from(
            { length: 25 },
            (_, i) => [`noun${i}`, `Noun ${i}, its verbs on its own page.`],
          ),
        ),
      },
    ], { columns }).split('\n')
    assert(page.length < 70, `${page.length} lines`)
    assertEquals(page.filter((l) => l.length > columns), [])
    // Every noun is one row, cut with how many verbs it has.
    assertEquals(page.filter((l) => /^ {2}noun\d+ /.test(l)).length, 25)
    assert(
      page.some((l) =>
        /^ {2}noun0 +Noun 0, its verbs on its own page[.]$/.test(l)
      ),
      page.join('\n'),
    )
    assert(page.includes('yaks.app (signed in as a@b.test)'))
  }
})

test('yak lists the host from the list on disk, and never asks for it', async () => {
  let asks = 0
  let more = () => (asks++, [])
  let env = (name: string) =>
    name == 'YAK_CONFIG'
      ? '/home/a/yak.json'
      : name == 'HOME'
      ? '/home/a'
      : undefined
  await ran(one, [], {
    more,
    env,
    elsewhere: () => Promise.resolve(many),
    account: () => Promise.resolve('a@b.test'),
  })
  let page = printed.join('\n')
  assert(page.startsWith('This box (~/yak.json)\n  one '), page)
  assert(page.includes('\n\nyaks.test (signed in as a@b.test)\n  noun0 '), page)
  assertEquals(asked, [])
  // A line aimed at the host asks nothing either: its rows are the kept ones.
  asks = 0
  await ran(one, ['--host', 'yaks.test'], {
    more,
    elsewhere: () => Promise.resolve(undefined),
  })
  assertEquals(asks, 0)
  page = printed.join('\n')
  assert(
    page.includes('\n\nyaks.test (not signed in: yak auth yaks.test)\n\n'),
    page,
  )
  assert(page.endsWith(TAIL), page)
})

let graphPage = 'graph  The graph.\n  apply  Apply\n  query  Query\n\n' +
  "`yak graph <verb> --help` shows a verb's options"

test('a noun’s page is two aligned columns that fit the terminal', () => {
  let verbs: Command[] = Array.from({ length: 23 }, (_, i) => ({
    noun: 'session',
    verb: `verb${i}`,
    description: `Does thing ${i} ` + 'with many words '.repeat(i % 7) + 'ok.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string' },
        prompt: { type: 'string' },
        model: { type: 'string' },
        all: { type: 'boolean' },
      },
      required: i % 2 ? ['task'] : [],
    },
    positional: i % 3 ? ['task'] : i % 2 ? ['task', 'prompt'] : [],
    run: () => 0,
  }))
  let page = nounUsage(verbs, 'session', { columns: 80 })!.split('\n')
  let rows = page.slice(1, -2)
  assertEquals(page.filter((l) => l.length > 80), [])
  assert(rows.length > 23, 'some descriptions wrapped')
  let heads = rows.filter((l) => l[2] != ' ')
  assertEquals(heads.length, 23)
  let at = heads[0].indexOf('Does')
  assertEquals(heads.map((l) => l.indexOf('Does')), heads.map(() => at))
  assertEquals(rows.filter((l) => l.slice(0, at).includes('--')), [])
  assertEquals(
    rows.filter((l) => l[2] == ' ').filter((l) =>
      l.slice(0, at).trim() || l[at] == ' '
    ),
    [],
  )
  assert(heads.some((l) => l.startsWith('  verb3 <task> [prompt]  ')))
  assert(page.at(-1)!.includes('yak session <verb> --help'))
  assert(
    nounUsage(verbs, 'session', { columns: 50 })!.split('\n')
      .every((l) => l.length <= 50),
  )
})

test('a bare noun and both spellings of help show the same verbs', async () => {
  let nouns = () => Promise.resolve({ graph: 'The graph.' })
  assertEquals(await ran(tiered, ['graph'], { nouns }), 0)
  assertEquals(printed, [graphPage])
  assertEquals(
    await ran([helpTool(), ...tiered], ['help', 'graph'], { nouns }),
    0,
  )
  assertEquals(printed, [graphPage])
  // `yak graph --help` is the same line with the flag lifted off it.
  assertEquals(await ran(tiered, ['graph', '--help'], { nouns }), 0)
  assertEquals(printed, [graphPage])
  // And a word nobody holds is still a usage error.
  assertEquals(await ran(tiered, ['nonsense'], { nouns }), 2)
})

test('a known noun answers an unknown word before any app stray', async () => {
  let noun: Command = {
    noun: 'admin',
    verb: 'errors',
    description: 'Errors',
    run: () => 0,
  }
  for (let source of ['built-in', 'graph', 'host']) {
    let tools = source == 'built-in' ? [noun, ...appTools] : appTools
    let opts: Opts = {
      nouns: () => Promise.resolve({ admin: 'The admin commands.' }),
      stray: appStray,
      more: (c) =>
        source == 'built-in' || source == 'host' && c.config ? [] : [noun],
      env: (name) =>
        source == 'host' && name == 'YAK_CONFIG' ? 'home.json' : undefined,
    }
    assertEquals(await ran(tools, ['admin'], opts), 0)
    let page = printed.join('\n')
    assert(page.includes('The admin commands.'), page)
    assert(page.includes('errors'), page)
    assertEquals(await ran(tools, ['admin', 'about', '--as', 'admin'], opts), 2)
    let error = printed.join('\n')
    assert(error.includes('about'), error)
    assert(error.includes('admin  The admin commands.'), error)
    assertEquals(asked, [])
  }
})

// Which run a command line speaks for, from what its harness put around it.
let harness = (vars: Record<string, string>) => (name: string) => vars[name]
let subagent = harness({
  CLAUDE_CODE_SESSION_ID: 'parent',
  AI_AGENT: 'claude-code_2_agent',
})
for (
  let [said, env, cwd, run] of [
    [
      'a subagent in its worktree',
      subagent,
      '/r/.claude/worktrees/agent-a1b2/p',
      'a1b2',
    ],
    ["a subagent in its parent's directory", subagent, '/r/p', 'parent'],
    [
      "the session itself in a subagent's worktree",
      harness({ CLAUDE_CODE_SESSION_ID: 'parent' }),
      '/r/.claude/worktrees/agent-a1b2',
      'parent',
    ],
    ['a native session', harness({ TASKS_SESSION: 'native' }), '/r', 'native'],
    ['Codex', harness({ CODEX_THREAD_ID: 'thread' }), '/r', 'thread'],
    ['a keyboard', harness({}), '/r', undefined],
  ] as const
) {
  test(`${said} speaks for ${run ?? 'nobody'}`, () => {
    assertEquals(via(env, cwd), run)
  })
}

test("a line runs under its shell's call only as that shell's session", () => {
  let env = harness({ TASKS_SESSION: 'native', TASKS_CALL: 'call' })
  assertEquals(callOver(env, 'native'), 'call')
  assertEquals(callOver(env, 'claude'), undefined)
  assertEquals(callOver(harness({ TASKS_CALL: 'call' })), undefined)
})

test('a local MCP client names the session of its Claude Code parent', () => {
  let paths: string[] = []
  let read = (path: string) => {
    paths.push(path)
    return '{"sessionId":"claude-parent"}'
  }
  assertEquals(
    parentVia(harness({ HOME: '/home/person' }), 42, read),
    'claude-parent',
  )
  assertEquals(
    parentVia(harness({ CLAUDE_CONFIG_DIR: '/custom' }), 7, read),
    'claude-parent',
  )
  assertEquals(paths, [
    '/home/person/.claude/sessions/42.json',
    '/custom/sessions/7.json',
  ])
  assertEquals(via(harness({}), '/r', () => 'claude-parent'), 'claude-parent')
  assertEquals(
    via(harness({ CODEX_THREAD_ID: 'codex' }), '/r', () => 'claude-parent'),
    'codex',
  )
})

test('a parent without a Claude Code session record names nobody', () => {
  let env = harness({ HOME: '/home/person' })
  assertEquals(
    parentVia(env, 42, () => {
      throw new Error('missing')
    }),
    undefined,
  )
  assertEquals(parentVia(env, 42, () => '{'), undefined)
  assertEquals(parentVia(env, 42, () => '{"sessionId":12}'), undefined)
})

test('a word that is no command and no app is an unknown word, not the connector door', async () => {
  assertEquals(
    await ran(appTools, ['--host', 'yaks.test', 'secret', 'set'], {
      stray: appStray,
    }),
    2,
  )
  let said = printed.join('\n')
  assert(said.includes('no command called secret'), said)
  assert(!said.includes('Run a connector tool'), said)
  assertEquals(asked, [{ name: 'commands', arguments: { app: 'secret' } }])
})

test('`yak <app> <command> --help` is that command’s own page', async () => {
  assertEquals(
    await ran(appTools, [
      '--host',
      'yaks.test',
      'recipes',
      'add_recipe',
      '--help',
    ], { stray: appStray }),
    0,
  )
  let page = printed.join('\n')
  assert(page.startsWith('Usage: yak recipes add_recipe'), page)
  assert(page.includes('--title <string>'), page)
  assert(page.includes('--serves'), page)
  assert(!page.includes('Run a connector tool'), page)
})

test('a command an app lacks names the commands it has', async () => {
  assertEquals(
    await ran(appTools, ['--host', 'yaks.test', 'recipes', 'bake'], {
      stray: appStray,
    }),
    2,
  )
  assertEquals(printed, [
    'yak: recipes has no command called bake. Its commands: add_recipe.',
  ])
})

let run = () => 0
let placed = (place: string | undefined, flat = false): Command => ({
  ...(flat ? { name: 'task_list' } : { noun: 'task', verb: 'list' }),
  description: 'List tasks',
  place,
  run: () => 0,
})
let home = (name: string) =>
  name == 'YAK_CONFIG'
    ? '/home/a/yak.json'
    : name == 'HOME'
    ? '/home/a'
    : undefined

test('a help page says the box it runs on, and how to reach the host’s', async () => {
  let opts: Opts = {
    env: home,
    more: () => [placed('/home/a/yak.json')],
    elsewhere: () => Promise.resolve([placed('yaks.test', true)]),
  }
  assertEquals(await ran([], ['task', 'list', '--help'], opts), 0)
  assertEquals(printed.join('\n').split('\n').slice(0, 3), [
    'Usage: yak task list',
    'Runs on this box (~/yak.json)',
    'yaks.test has one too: yak --host yaks.test task_list',
  ])
  // The help command prints the same page.
  await ran([helpTool(opts)], ['help', 'task', 'list'], opts)
  assertEquals(
    printed.join('\n').split('\n')[1],
    'Runs on this box (~/yak.json)',
  )
  // A host with no such command is not named.
  await ran([], ['task', 'list', '--help'], {
    ...opts,
    elsewhere: () => Promise.resolve([]),
  })
  let page = printed.join('\n').split('\n')
  assertEquals(page[1], 'Runs on this box (~/yak.json)')
  assertEquals(page[2], '')
})

test('the help command answers for a command only the host has', async () => {
  let opts: Opts = {
    env: home,
    more: () => [placed('/home/a/yak.json')],
    elsewhere: () =>
      Promise.resolve([
        { name: 'mcp_connect', description: 'Connect a server', run: () => 0 },
        { name: 'app_list', noun: 'app', verb: 'list', description: '', run },
      ]),
  }
  let help = (...words: string[]) =>
    ran([helpTool(opts)], ['help', ...words], opts)
  assertEquals(await help('mcp_connect'), 0)
  assertEquals(printed.join('\n').split('\n')[1], 'Runs on yaks.test')
  // A group only the host has lists its verbs.
  assertEquals(await help('app'), 0)
  assert(printed.join('\n').includes('yak app <verb> --help'))
})

test('a help page says the host and account it runs as, and the box’s twin', async () => {
  let opts: Opts = {
    env: home,
    more: (c) => [placed(c.config ?? c.host, !c.config)],
    account: () => Promise.resolve('a@b.test'),
  }
  await ran([], ['--host', 'yaks.test', 'task_list', '--help'], opts)
  assertEquals(printed.join('\n').split('\n').slice(0, 3), [
    'Usage: yak task_list',
    'Runs on yaks.test as a@b.test',
    'This box has one too: yak task list',
  ])
})

test('a help page renders where the host is named and there is no config', async () => {
  // A sandbox: YAKS_HOST set, and nothing under HOME.
  let opts: Opts = {
    env: (name) =>
      name == 'YAKS_HOST'
        ? 'https://yaks.test'
        : name == 'HOME'
        ? '/nowhere'
        : undefined,
    more: (c) => [placed(c.host, true)],
  }
  assertEquals(await ran([], ['task_list', '--help'], opts), 0)
  assertEquals(printed.join('\n').split('\n').slice(0, 3), [
    'Usage: yak task_list',
    'Runs on https://yaks.test',
    '',
  ])
})

test('a terminal-only command’s help says it runs in this terminal', async () => {
  await ran(one, ['one', '--help'])
  assertEquals(printed.join('\n').split('\n')[1], 'Runs in this terminal')
})
