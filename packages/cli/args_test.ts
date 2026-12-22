import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import {
  appGrammar,
  argsFor,
  type Grammar,
  type Reads,
  saidIn,
  Usage,
  valueOf,
} from './args.ts'
import type { Listed as Tool } from './tool.ts'
import { refused } from '@yaks/tracker/report'

let reads: Reads = {
  file: (path) => `<${path}>`,
  stdin: () => 'from stdin',
}

let tool: Tool = {
  name: 'app_files',
  inputSchema: {
    type: 'object',
    required: ['app'],
    properties: {
      app: { type: 'string' },
      path: { type: 'string' },
      content: { type: 'string' },
      files: { type: 'array', items: { type: 'string' } },
      limit: { type: 'number' },
      deploy: { type: 'boolean' },
      meta: { type: 'object' },
    },
  },
}

let args = (argv: string[]) => argsFor(tool, argv, reads)

test('a line splits into options, values and bare words', () => {
  assertEquals(saidIn(['--q', '.recipe']), {
    opts: [['q', '.recipe']],
    words: [],
  })
  // A flag is a name with nothing after it, or a name followed by another
  // option; `--name=value` is how a value starting with -- is given at all.
  assertEquals(saidIn(['--deploy', '--app', 'x']), {
    opts: [['deploy', true], ['app', 'x']],
    words: [],
  })
  assertEquals(saidIn(['--q=--weird', 'stray']), {
    opts: [['q', '--weird']],
    words: ['stray'],
  })
})

test('a value is what its property says it is', () => {
  // A string stays a string even when it looks like JSON.
  assertEquals(valueOf('a', '42', { type: 'string' }), '42')
  assertEquals(valueOf('a', '42', { type: 'number' }), 42)
  assertEquals(valueOf('a', 'true', { type: 'boolean' }), true)
  assertEquals(valueOf('a', '{"x":1}', { type: 'object' }), { x: 1 })
  assertEquals(valueOf('a', '["x"]', { type: 'array' }), ['x'])
  // One item for an array is the item, wrapped — repeating the option is how
  // a list is typed without quoting brackets past a shell.
  assertEquals(valueOf('a', '.doc', { type: 'array' }), ['.doc'])
  // A union with null reads by the type that is not null.
  assertEquals(valueOf('a', '7', { type: ['number', 'null'] }), 7)
  assertThrows(() => valueOf('a', 'null', { type: ['number', 'null'] }), Usage)
  assertEquals(valueOf('a', 'null', { type: ['string', 'null'] }), 'null')
  assertEquals(valueOf('a', 'null', { type: 'string' }), 'null')
  assertThrows(() => valueOf('a', 'lots', { type: 'number' }), Usage)
  assertThrows(() => valueOf('a', 'nope', { type: 'object' }), Usage)
})

let nullable = {
  name: 'change',
  inputSchema: {
    type: 'object',
    properties: {
      body: { type: ['string', 'null'] },
      priority: { type: ['number', 'null'] },
      title: { type: 'string' },
      choice: { type: ['string', 'null'], enum: ['one'] },
      note: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    },
  },
}

test('nullable text keeps literal null, including file contents', async () => {
  for (let body of ['null', '@body']) {
    assertEquals(
      await argsFor(nullable, ['--body', body], {
        file: () => 'null',
        stdin: () => '',
      }),
      { body: 'null' },
    )
  }
})

test('clear writes null to nullable fields in argument order', async () => {
  assertEquals(
    await argsFor(nullable, [
      '--body',
      'earlier',
      '--clear',
      'body',
      '--clear=priority',
      '--clear',
      'note',
    ]),
    { body: null, priority: null, note: null },
  )
  assertEquals(await argsFor(nullable, ['--clear', 'body', '--body', 'null']), {
    body: 'null',
  })
})

test('clear checks its field and preserves a declared clear argument', async () => {
  for (
    let words of [['--clear'], ['--clear', 'title'], ['--clear', 'choice'], [
      '--clear',
      'missing',
    ]]
  ) {
    await assertRejects(() => argsFor(nullable, words), Usage)
  }
  let declared = {
    ...nullable,
    inputSchema: {
      ...nullable.inputSchema,
      properties: {
        ...nullable.inputSchema.properties,
        clear: { type: 'string' },
      },
    },
  }
  assertEquals(await argsFor(declared, ['--clear', 'body']), { clear: 'body' })
})

test('@file inflates, - is stdin, and both happen before the type', async () => {
  assertEquals(await args(['--app', 'r', '--content', '@index.html']), {
    app: 'r',
    content: '<index.html>',
  })
  assertEquals(await args(['--app', 'r', '--content', '-']), {
    app: 'r',
    content: 'from stdin',
  })
  // An object read out of a file is still parsed as one.
  assertEquals(
    await argsFor(tool, ['--app', 'r', '--meta', '@m.json'], {
      ...reads,
      file: () => '{"x":1}',
    }),
    { app: 'r', meta: { x: 1 } },
  )
})

test('a repeated option builds the list its property asked for', async () => {
  assertEquals(await args(['--app', 'r', '--files', 'a', '--files', 'b']), {
    app: 'r',
    files: ['a', 'b'],
  })
  // Where the list also takes the bare words, they join it.
  let listing = { ...tool, positional: ['app', 'files...'] }
  assertEquals(
    await argsFor(listing, ['r', '--files', 'a', 'b', 'c'], reads),
    { app: 'r', files: ['a', 'b', 'c'] },
  )
})

test('a bare flag is a boolean, and only a boolean', async () => {
  assertEquals(await args(['--app', 'r', '--deploy']), {
    app: 'r',
    deploy: true,
  })
  await assertRejects(() => args(['--app', 'r', '--path']), Usage)
})

test('the command line is refused before the round trip', async () => {
  // A name the tool does not declare, a required one nobody gave, and a bare
  // word where a name belongs.
  await assertRejects(
    () => args(['--app', 'r', '--pth', 'x']),
    Usage,
    '--pth is not an option of app_files. Did you mean --path?',
  )
  await assertRejects(() => args(['--path', 'index.html']), Usage)
  await assertRejects(() => args(['recipes']), Usage)
})

test('a tool with no schema takes nothing', async () => {
  assertEquals(await argsFor({ name: 'app_list' }, [], reads), {})
  await assertRejects(
    () => argsFor({ name: 'app_list' }, ['--app', 'r'], reads),
    Usage,
  )
})

// Each typed value exercises all spellings through the same tool grammar.
for (
  let [name, value, expected] of [
    ['deploy', 'false', false],
    ['deploy', 'true', true],
    ['deploy', '0', false],
    ['limit', '-2', -2],
    ['meta', '{"x":1}', { x: 1 }],
    ['path', 'two words', 'two words'],
  ] as const
) {
  test(`all named forms parse ${name}=${value} as the same typed argument`, async () => {
    for (
      let words of [
        ['--app', 'r', `--${name}`, value],
        ['--app=r', `--${name}=${value}`],
        ['app=r', `${name}=${value}`],
      ]
    ) {
      assertEquals(await args(words), { app: 'r', [name]: expected })
    }
  })
}

test('both named file forms parse false as a boolean', async () => {
  for (let flag of [['--deploy', '@bool'], ['--deploy=@bool']]) {
    assertEquals(
      await argsFor(tool, ['--app', 'r', ...flag], {
        ...reads,
        file: () => 'false',
      }),
      { app: 'r', deploy: false },
    )
  }
})

test('unknown options stay refused without a declared object rest', async () => {
  for (
    let grammar of [
      tool,
      { ...tool, positional: ['files...'] },
      { ...tool, positional: ['path...'] },
      { name: 'empty', positional: ['args...'] },
    ]
  ) {
    for (
      let words of [['--unknown=1'], ['--unknown', '1']]
    ) {
      await assertRejects(
        () => argsFor(grammar, words),
        Usage,
        'is not an option of',
      )
    }
  }
  let listing = { ...tool, positional: ['app', 'files...'] }
  assertEquals(
    await argsFor(listing, ['r', '--', '--literal=1', '--other', '2']),
    {
      app: 'r',
      files: ['--literal=1', '--other', '2'],
    },
  )
})

test('a trailing text input takes remaining words around either flag form', async () => {
  let grammar = {
    name: 'summon',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        at: { type: 'string' },
      },
    },
    positional: ['text...'],
  }
  for (let flags of [['--at', 'square'], ['--at=square']]) {
    assertEquals(
      await argsFor(grammar, ['a', 'large', ...flags, 'polar', 'bear']),
      { text: 'a large polar bear', at: 'square' },
    )
  }
  assertEquals(await argsFor(grammar, ['a large polar bear']), {
    text: 'a large polar bear',
  })
})

test('equals words are positional unless their name is declared', async () => {
  for (
    let [name, field, word] of [
      ['graph_query', 'query', '.task.status=open'],
      ['task_list', 'query', '.filed.project=P-19'],
      ['task_new', 'title', 'Fix x=y'],
    ]
  ) {
    let grammar = {
      name,
      inputSchema: {
        type: 'object',
        properties: {
          [field]: { type: 'string' },
          limit: { type: 'number' },
        },
      },
      positional: [field],
    }
    assertEquals(await argsFor(grammar, [word, 'limit=5']), {
      [field]: word,
      limit: 5,
    })
  }
  let grammar = {
    name: 'task_new',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
    positional: ['title...'],
  }
  assertEquals(await argsFor(grammar, ['x=y', 'and', 'z=w']), {
    title: 'x=y and z=w',
  })
})

test('trailing text inflates each remaining word before joining', async () => {
  let grammar = {
    name: 'note',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    positional: ['text...'],
  }
  assertEquals(await argsFor(grammar, ['begin', '@letter', '-', '@-'], reads), {
    text: 'begin <letter> from stdin from stdin',
  })
})

test('an app uses its declared positionals, shorts and named arguments', async () => {
  let declaration = {
    input: {
      person: { type: 'string' },
      text: { type: 'string' },
      limit: { type: 'number', short: 'n' },
    },
    required: ['person', 'text'],
  }
  let declared = appGrammar('tell', {
    ...declaration,
    positional: ['person', 'text...'],
  })
  assertEquals(await argsFor(declared, ['matt', 'hello', '-n', '2', 'there']), {
    person: 'matt',
    text: 'hello there',
    limit: 2,
  })
  let flags = appGrammar('tell', declaration)
  assertEquals(await argsFor(flags, ['--person=matt', '--text', 'hello']), {
    person: 'matt',
    text: 'hello',
  })
  await assertRejects(() => argsFor(flags, ['matt', 'hello']), Usage)
  assertEquals(await argsFor(flags, ['person=matt', 'text=hello']), {
    person: 'matt',
    text: 'hello',
  })
  await assertRejects(() => argsFor(flags, ['--person=matt']), Usage)
})

test('a forwarding grammar keeps remote words intact while taking its selector', async () => {
  let forwarded = {
    name: 'command',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        app: { type: 'string' },
        args: { type: 'array', items: { type: 'string' } },
      },
    },
    positional: ['name'],
    forward: 'args',
  }
  let words = [
    'add',
    '--text',
    '@letter',
    '-n',
    '2',
    '--enabled',
    '--',
    '--app',
    '-',
  ]
  for (let selector of [['--app=recipes'], ['--app', 'recipes']]) {
    let expanded = 0
    assertEquals(
      await argsFor(forwarded, ['add', ...selector, ...words.slice(1)], {
        file: () => {
          expanded++
          return 'file'
        },
        stdin: () => {
          expanded++
          return 'stdin'
        },
      }),
      { name: 'add', app: 'recipes', args: words.slice(1) },
    )
    assertEquals(expanded, 0)
  }
  assertEquals(
    await argsFor(forwarded, ['app_versions', 'space=yourname', 'app=vale']),
    {
      name: 'app_versions',
      app: 'vale',
      args: ['space=yourname'],
    },
  )
  // A tool's own name, once the command's is given, goes to the tool.
  assertEquals(
    await argsFor(forwarded, ['app_install', 'name=township', '--name', 'x']),
    { name: 'app_install', args: ['name=township', '--name', 'x'] },
  )
})

test('rest array words follow the declared item type', async () => {
  let grammar = appGrammar('total', {
    positional: ['values...'],
    input: { values: { type: 'array', items: { type: 'integer' } } },
  })
  assertEquals(await argsFor(grammar, ['1', '2', '--values=3', '4']), {
    values: [1, 3, 2, 4],
  })
  await assertRejects(() => argsFor(grammar, ['1', 'nope']), Usage)
})

test('a usage mistake is a refusal, never a reported defect', () => {
  assertEquals(
    refused(new Usage('No tool or app command named space_list')),
    true,
  )
})

// The graph's declaration owns this spelling, also when listed remotely.
test('graph apply accepts a query line, a leading address or bundles', async () => {
  let { declared } = await import('@yaks/graph/vocab')
  let apply = declared().find((tool) => tool.name == 'graph_apply')!
  assertEquals(await argsFor(apply, ['.entity.eid=T-1 .book.pages=500']), {
    q: '.entity.eid=T-1 .book.pages=500',
  })
  assertEquals(await argsFor(apply, ['T-1', '.book.pages=500', '--check']), {
    q: 'T-1 .book.pages=500',
    check: true,
  })
  assertEquals(
    await argsFor(apply, [
      '--bundles',
      '[{"entity":{"eid":"$new"},"book":{}}]',
    ]),
    {
      bundles: [{ entity: { eid: '$new' }, book: {} }],
    },
  )
})

test('graph apply refuses a mistyped rehearsal flag with the available arguments', async () => {
  let { declared } = await import('@yaks/graph/vocab')
  let apply = declared().find((tool) => tool.name == 'graph_apply')!
  try {
    await argsFor(apply, ['--bundles', '[]', '--dry'])
    throw new Error('accepted dry')
  } catch (e) {
    assert(e instanceof Usage)
    assert(e.message.includes('dry'))
    assert(e.message.includes('check'))
    assert(!e.message.includes('\n'))
  }
})

test('a checkout tool receives the command directory before validating required inputs', async () => {
  let tool = {
    name: 'land',
    inputSchema: {
      type: 'object',
      required: ['cwd'],
      properties: { cwd: { type: 'string' } },
    },
  }
  let local = { ...reads, cwd: () => '/child' }
  assertEquals(await argsFor(tool, [], local), { cwd: '/child' })
  assertEquals(await argsFor(tool, ['--cwd=/other'], local), { cwd: '/other' })
  await assertRejects(() => argsFor(tool, [], reads), Usage)
  assertEquals(await argsFor({ name: 'bare' }, [], local), {})
})

test('a name=value the schema lacks is refused, never taken as a positional', async () => {
  let update = { ...tool, positional: ['app', 'path'] }
  await assertRejects(
    () => argsFor(update, ['id=T-1', 'x']),
    Usage,
    'id is not an option of app_files.',
  )
  assertEquals(await argsFor(update, ['app=a', 'p/q=r']), {
    app: 'a',
    path: 'p/q=r',
  })
  assertEquals(await argsFor(update, ['--', 'id=T-1']), { app: 'id=T-1' })
})

let keyed: Grammar = {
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
}

test('a secret property is pasted at a hidden prompt on a terminal', async () => {
  let asked: string[] = []
  assertEquals(
    await argsFor(keyed, ['openai'], {
      ...reads,
      hidden: (prompt) => (asked.push(prompt), ' sk-pasted\n'),
    }),
    { name: 'openai', value: 'sk-pasted' },
  )
  assertEquals(asked.length, 1)
  assert(asked[0].includes('value'))
})

test('a secret property is read from stdin where nobody is at a terminal', async () => {
  assertEquals(
    await argsFor(keyed, ['openai'], { ...reads, stdin: () => 'sk-piped\n' }),
    { name: 'openai', value: 'sk-piped' },
  )
})

test('a secret property named on the line is refused before anything is read', async () => {
  for (
    let argv of [
      ['openai', '--value', 'sk-typed'],
      ['openai', '--value=sk-typed'],
      ['openai', 'value=sk-typed'],
      ['openai', '--value', '-'],
    ]
  ) {
    let read = 0
    let error = await assertRejects(
      () =>
        argsFor(keyed, argv, {
          ...reads,
          stdin: () => (read++, 'sk-piped'),
          hidden: () => (read++, 'sk-pasted'),
        }),
      Usage,
      '--value is never typed on the command line: run it without --value and paste, or pipe the value in',
    )
    assert(!error.message.includes('sk-typed'))
    assertEquals(read, 0)
  }
})

test('a required secret that arrives empty is a usage error', async () => {
  await assertRejects(
    () => argsFor(keyed, ['openai'], { ...reads, stdin: () => '\n' }),
    Usage,
    'got no value',
  )
})
