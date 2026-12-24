import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { safe, toolHelp, toolLines } from './show.ts'
import type { Listed as Tool } from './tool.ts'

test('content off the wire cannot speak to the terminal', () => {
  // The escape and the bell go; the printable bytes after them stay, a tab
  // becomes spaces chosen here, and a newline still means one.
  assertEquals(safe('a\x1b[31mred\x07\nb\tc'), 'a[31mred\nb  c')
  assertEquals(safe('plain'), 'plain')
})

let tools: Tool[] = [
  { name: 'app_list', title: 'Your apps' },
  { name: 'graph_query', description: 'Read this store. Filters and all.' },
]

test('help describes schema-derived field clearing', () => {
  let help = toolHelp({
    name: 'edit',
    inputSchema: {
      type: 'object',
      properties: {
        body: { type: ['string', 'null'] },
      },
    },
  })
  assertStringIncludes(help, '[--clear <field>]')
  assertStringIncludes(help, 'Clear body; repeat for more.')
})

test('a listing is a name and the one word that says what it is', () => {
  assertEquals(
    toolLines(tools),
    '  app_list     Your apps\n  graph_query  Read this store.',
  )
})

test('a tool help is its own schema, read out', () => {
  assertEquals(
    toolHelp({
      name: 'graph_query',
      description: 'Read this store.',
      inputSchema: {
        type: 'object',
        required: ['q'],
        properties: {
          q: { type: 'string', description: 'the query line' },
          limit: { type: 'number', default: 50 },
          deep: { type: 'boolean' },
        },
      },
    }),
    [
      'Usage: yak graph_query --q <string> [--limit <number>] [--deep]',
      '',
      '  Read this store.',
      '',
      'Options:',
      '  --q <string>      required  the query line',
      '  --limit <number>            default 50',
      '  --deep',
      '',
      '  A value written @path is read from that file, and - from stdin,',
      '  so text of several lines (a list, a body) needs no shell quoting.',
      '',
      'Global options: yak help --global',
    ].join('\n'),
  )
  assertEquals(
    toolHelp({ name: 'app_list' }),
    'Usage: yak app_list\n\n  (no arguments)\n\n' +
      'Global options: yak help --global',
  )
})

test('help writes each argument and option as it is typed', () => {
  let help = toolHelp({
    name: 'auth',
    description: 'List integrations or sign in.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'integration name or title' },
        key: { type: 'boolean', description: 'paste a key' },
        as: { type: 'string', description: 'outside account' },
      },
    },
    positional: ['name'],
  })
  assertEquals(
    help,
    [
      'Usage: yak auth [name] [--key] [--as <string>]',
      '',
      '  List integrations or sign in.',
      '',
      'Arguments:',
      '  [name]  integration name or title',
      '',
      'Options:',
      '  --key          paste a key',
      '  --as <string>  outside account',
      '',
      '  A value written @path is read from that file, and - from stdin,',
      '  so text of several lines (a list, a body) needs no shell quoting.',
      '',
      'Global options: yak help --global',
    ].join('\n'),
  )
})

test('help shows a secret as prompted for, never as an option to type', () => {
  let help = toolHelp({
    name: 'secret_set',
    positional: ['name'],
    inputSchema: {
      type: 'object',
      required: ['name', 'value'],
      properties: {
        name: { type: 'string' },
        value: { type: 'string', secret: true },
      },
    },
  })
  assertEquals(help.split('\n')[0], 'Usage: yak secret_set <name>')
  assertStringIncludes(
    help,
    'Input:\n  value  read from a hidden prompt, or stdin',
  )
  assertEquals(help.includes('Options:'), false)
  assertEquals(help.includes('@path'), false)
})

test('help leaves out an argument the tool only still takes', () => {
  let help = toolHelp({
    name: 'send',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        say: { type: 'string', deprecated: true },
      },
    },
  })
  assertStringIncludes(help, '--text')
  assertEquals(help.includes('--say'), false)
})
