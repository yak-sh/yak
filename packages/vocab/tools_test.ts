import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import {
  publicToolSchema,
  toolDefinition,
  toolsIn,
  validateToolInput,
  validateToolOutput,
} from './tools.ts'
import { meta } from './testing.ts'

const draft7 = 'http://json-schema.org/draft-07/schema#'
test('copied tool declarations keep their schema when the author edits the next version', () => {
  const authored = {
    description: 'Say a value.',
    outputSchema: {
      type: 'object',
      properties: { value: { type: 'string' } },
    },
  }
  const first = toolDefinition(authored)
  const again = toolDefinition(authored)
  authored.outputSchema.properties.value.type = 'number'
  const next = toolDefinition(authored)
  for (const tool of [first, again]) {
    validateToolOutput(tool, { value: 'one' })
    assertThrows(() => validateToolOutput(tool, { value: 1 }))
  }
  validateToolOutput(next, { value: 1 })
  assertThrows(() => validateToolOutput(next, { value: 'one' }))
})

const inputSchema = {
  $schema: draft7,
  type: 'object',
  properties: {
    pair: {
      type: 'array',
      items: [{ type: 'string' }, { type: 'integer' }],
      additionalItems: false,
    },
  },
  required: ['pair'],
}
const outputSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: {
    pair: { type: 'array', prefixItems: [{ type: 'string' }], items: false },
  },
}
test('tool schemas preserve draft-07 tuple semantics beside 2020 schemas', () => {
  assertEquals(validateToolInput({ inputSchema }, { pair: ['x', 1] }), {
    pair: ['x', 1],
  })
  assertThrows(() => validateToolInput({ inputSchema }, { pair: [1, 'x'] }))
  toolDefinition({
    noun: 'example',
    verb: 'run',
    description: 'Example',
    inputSchema,
  })

  validateToolOutput({ outputSchema }, { pair: ['x'] })
  assertThrows(() => validateToolOutput({ outputSchema }, { pair: ['x', 'y'] }))
})
test('draft-07 outputs validate without defaults and unsupported dialects fail clearly', () => {
  const outputSchema = {
    $schema: draft7,
    type: 'object',
    properties: { text: { type: 'string', default: 'no' } },
    required: ['text'],
  }
  validateToolOutput({ outputSchema }, { text: 'about' })
  const value = {}
  assertThrows(() => validateToolOutput({ outputSchema }, value))
  assertEquals(value, {})
  assertThrows(
    () =>
      validateToolInput({
        inputSchema: { $schema: 'https://example.test/unknown' },
      }, {}),
    Error,
    'Unsupported tool JSON Schema dialect',
  )
  assertThrows(() =>
    validateToolInput({
      inputSchema: { $ref: 'https://example.test/external' },
    }, {})
  )
})

test('2019 schema semantics and independent identical IDs use selected dialect', () => {
  const inputSchema = {
    $schema: 'https://json-schema.org/draft/2019-09/schema',
    type: 'object',
    dependentRequired: { a: ['b'] },
    properties: { a: { type: 'string' }, b: { type: 'string' } },
  }
  assertThrows(() => validateToolInput({ inputSchema }, { a: 'x' }))
  assertEquals(validateToolInput({ inputSchema }, { a: 'x', b: 'y' }), {
    a: 'x',
    b: 'y',
  })
  for (const type of ['string', 'integer']) {
    const schema = {
      $schema: draft7,
      $id: 'https://example.test/same',
      type: 'object',
      properties: { x: { type } },
    }
    validateToolOutput({ outputSchema: schema }, {
      x: type === 'string' ? 'x' : 1,
    })
  }
})

test('a vocabulary carries tool declarations beside its components', () => {
  let doc = {
    $defs: {
      session: { component: true, type: 'object', properties: {} },
      helper: { type: 'string' },
      session_list: {
        tool: true,
        noun: 'session',
        verb: 'list',
        description: 'List sessions.',
        input: { scope: { type: 'string' }, limit: { type: 'integer' } },
        required: ['scope'],
        positional: ['scope'],
        readOnly: true,
        longRunning: true,
        whole: true,
        surfaces: ['cli'],
      },
    },
  }
  let [t] = toolsIn(doc)
  assertEquals(toolsIn(doc).length, 1) // the component and the subschema pass by
  assertEquals(t.name, 'session_list')
  assertEquals(t.readOnly, true)
  assertEquals(t.longRunning, true)
  assertEquals(t.whole, true)
  assertEquals(t.surfaces, ['cli'])
  assertEquals(
    toolDefinition({ description: 'Code calls it.', surfaces: [] }).surfaces,
    [],
  )
  assertThrows(
    () => toolDefinition({ description: 'No.', surfaces: ['fax'] }),
    Error,
    'Invalid tool arguments',
  )
  // `input` is one schema per argument; what travels is the object schema
  // every door downstream already reads.
  assertEquals(t.inputSchema, {
    type: 'object',
    additionalProperties: false,
    properties: { scope: { type: 'string' }, limit: { type: 'integer' } },
    required: ['scope'],
  })
  assertEquals(validateToolInput(t, { scope: 'root' }), { scope: 'root' })
  assertThrows(
    () => validateToolInput(t, { scope: 'root', limit: 'lots' }),
    Error,
    'Invalid tool arguments',
  )
})

test('a rest option names one of the tool inputs', () => {
  let tool = {
    description: 'Keep words together.',
    inputSchema: { type: 'object', properties: { body: { type: 'string' } } },
    positional: ['body...'],
  }
  assertEquals(toolDefinition(tool).positional, ['body...'])
  assertThrows(
    () => toolDefinition({ ...tool, positional: ['missing...'] }),
    Error,
    'Positional references unknown property: missing',
  )
})

test('a tool may be one word: a noun alone, or a verb alone', () => {
  // Either word alone is a whole declaration — `history` is a noun nobody
  // needs a verb for, `land` a verb nobody needs a noun for.
  assertEquals(
    toolsIn({
      $defs: {
        history: { tool: true, noun: 'history', description: 'What happened.' },
        land: { tool: true, verb: 'land', description: 'Land the branch.' },
      },
    }).map((t) => [t.name, t.noun, t.verb]),
    [['history', 'history', undefined], ['land', undefined, 'land']],
  )
  // And the word is still one lowercase word.
  assertThrows(
    () => toolDefinition({ noun: 'Two Words', description: 'No.' }),
    Error,
    'Invalid tool arguments',
  )
})

test('a tool can forward raw arguments to a later schema', () => {
  let doc = {
    $defs: {
      call: {
        tool: true,
        description: 'Run a command whose schema is fetched later.',
        input: { args: { type: 'array', items: { type: 'string' } } },
        forward: 'args',
      },
    },
  }
  assertEquals(meta().check(doc), true)
  let [tool] = toolsIn(doc)
  let args = ['--count', '4', '@body.txt', '--', '--literal']
  assertEquals(validateToolInput(tool, { args }), { args })
  assertThrows(() => validateToolInput(tool, { args: ['--count', 4] }))
  assertThrows(() => toolDefinition({ ...tool, forward: 'missing' }))
  assertThrows(() =>
    toolDefinition({
      ...tool,
      inputSchema: { type: 'object', properties: { args: { type: 'object' } } },
    })
  )
})

test('grammar validates rest order, named inputs and unique short flags', () => {
  let tool = {
    description: 'Write a note.',
    positional: ['title', 'body...'],
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string', short: 'b' },
        count: { type: 'number', short: 'n' },
      },
    },
  }
  assertEquals(toolDefinition(tool).positional, ['title', 'body...'])
  for (
    let positional of [['body...', 'title'], ['title', 'title...'], [
      'count...',
    ]]
  ) {
    assertThrows(() => toolDefinition({ ...tool, positional }))
  }
  for (let short of ['bb', 'b', 1]) {
    assertThrows(() =>
      toolDefinition({
        ...tool,
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            ...tool.inputSchema.properties,
            count: { type: 'number', short },
          },
        },
      })
    )
  }
  assertThrows(() => toolDefinition({ ...tool, options: {} }))
})

test('published input schemas omit short flags without changing declarations', () => {
  let schema = {
    type: 'object',
    properties: {
      count: { type: 'integer', short: 'n', minimum: 1 },
      data: { type: 'object', properties: { short: { type: 'string' } } },
      blocked: false,
    },
  }
  let published = publicToolSchema(schema)
  assertEquals(published, {
    type: 'object',
    properties: {
      count: { type: 'integer', minimum: 1 },
      data: schema.properties.data,
      blocked: false,
    },
  })
  assertEquals(schema.properties.count.short, 'n')
  assertThrows(() =>
    validateToolInput({ inputSchema: published }, { count: 0 })
  )
})

test('a deprecated argument is still taken, and offered nowhere', () => {
  let schema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      task: { type: 'string' },
      brief: { type: 'string', deprecated: true },
    },
  }
  let sent = { task: 't', brief: 'Look here.' }
  assertEquals(validateToolInput({ inputSchema: schema }, sent), sent)
  let published = publicToolSchema(schema)
  assertEquals(published, {
    type: 'object',
    properties: { task: { type: 'string' } },
  })
  // A caller checked against what was published is let through too.
  assertEquals(validateToolInput({ inputSchema: published }, sent), sent)
  assertThrows(
    () => validateToolInput({ inputSchema: schema }, { nope: 1 }),
    Error,
    'nope: not one of task',
  )
})

// A schema shaped like graph_apply's and graph_schema's arguments together.
const apply = {
  type: 'object',
  additionalProperties: false,
  required: ['bundles'],
  properties: {
    bundles: {
      type: 'array',
      items: {
        type: 'object',
        required: ['entity'],
        properties: { entity: { type: 'object' } },
      },
    },
    component: {
      anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    },
    body: { anyOf: [{ type: 'string' }, { type: 'object' }] },
    mode: { enum: ['a', 'b'] },
    check: { type: 'boolean' },
  },
}
// The harness's `wait`: one of several arguments, whichever is given.
const wait = {
  type: 'object',
  properties: { process: { type: 'string' }, tasks: { type: 'array' } },
  oneOf: [{ required: ['process'] }, { required: ['tasks'] }],
}
const argued = (
  args: Record<string, unknown>,
  inputSchema: Record<string, unknown> = apply,
) => {
  try {
    return validateToolInput({ inputSchema }, args)
  } catch (e) {
    return (e as Error).message.replace('Invalid tool arguments: ', '')
  }
}

test('an argument sent as a string holding its JSON is the value it spells', () => {
  let bundles = [{ entity: { eid: 'a' } }]
  for (
    let [args, read] of [
      [{ bundles: JSON.stringify(bundles) }, { bundles }],
      [{ bundles: [JSON.stringify(bundles[0])] }, { bundles }],
      [{ bundles: JSON.stringify(bundles[0]) }, { bundles }],
      [{ bundles, component: '["topic", "edge"]' }, {
        bundles,
        component: ['topic', 'edge'],
      }],
      [{ bundles, component: 'topic' }, { bundles, component: 'topic' }],
      [{ bundles, body: '{"a": 1}' }, { bundles, body: '{"a": 1}' }],
      [{ bundles, check: 'true' }, { bundles, check: true }],
    ]
  ) assertEquals(argued(args), read)
})

test('a refusal says which argument wants what, in plain words', () => {
  for (
    let [args, said] of [
      [{}, 'missing bundles'],
      [{ bundles: 'many' }, 'bundles.0: wants an object, not a string'],
      [{ bundles: [{}] }, 'bundles.0: missing entity'],
      [{ bundles: [], check: 'yes' }, 'check: wants a boolean, not a string'],
      [{ bundles: [], mode: 'c' }, 'mode: wants one of "a", "b", not "c"'],
      [
        { bundles: [], component: 3 },
        'component: wants a string or an array, not a number',
      ],
      [
        { bundles: [], nope: 1 },
        'nope: not one of bundles, component, body, mode, check',
      ],
    ] as const
  ) assertEquals(argued(args), said)
  assertEquals(argued({}, wait), 'wants exactly one of process or tasks')
  // An open object's key is admitted; what is wrong is inside it.
  let named = { type: 'object', additionalProperties: { $ref: '#/$defs/c' } }
  let c = { type: 'object', dependentRequired: { ref: ['death'] } }
  assertEquals(
    argued({ a: { ref: 'b' } }, { ...named, $defs: { c } }),
    'a: Instance has "ref" but does not have "death"',
  )
})

// The engine's words for why are its own; where, and what to send, are ours.
test('text that is not the JSON it means to be is shown around where it broke', () => {
  let one = '{"entity": {"eid": "a"}}'
  for (
    let [bundles, near] of [
      [
        `[${one}, ${one}}, ${one}]`,
        `51, here: … {"eid": "a"}}, {"entity": {"eid": "a"}}<here>}, ` +
        `{"entity": {"eid"…`,
      ],
      [
        `[${one}, ${one}`,
        `51, here: … {"eid": "a"}}, {"entity": {"eid": "a"}}<here>`,
      ],
    ]
  ) {
    assertEquals(
      String(argued({ bundles })).replace(/JSON: .* at character/, 'JSON: at'),
      `bundles: wants an array, not a string that is not valid JSON: at ` +
        `${near}. Send an array itself, not text that spells one`,
    )
  }
})

test('a date or date-time argument is read in the time grammar into one form', () => {
  // Local noon, so a day's phrase names the same date in every zone.
  const now = +new Date(2026, 10, 6, 12)
  const read = (format: string, value: unknown) =>
    validateToolInput(
      {
        inputSchema: {
          type: 'object',
          properties: { at: { type: 'string', format } },
        },
      },
      { at: value },
      undefined,
      now,
    ).at
  const cases: [string, string, string][] = [
    ['date', '2026-10-13', '2026-10-13'],
    ['date', 'today', '2026-11-06'],
    ['date', 'yesterday', '2026-11-05'],
    ['date', '3 days ago', '2026-11-03'],
    ['date', '3-days-ago', '2026-11-03'],
    ['date', 'last week', '2026-10-26'],
    ['date-time', '2026-10-01T22:10:00+02:00', '2026-10-01T20:10:00.000Z'],
    ['date-time', 'now', new Date(now).toISOString()],
    ['date-time', '3 hours ago', new Date(now - 3 * 3_600_000).toISOString()],
    ['date-time', 'in 5m', new Date(now + 5 * 60_000).toISOString()],
  ]
  for (const [format, said, stored] of cases) {
    assertEquals(read(format, said), stored, `${format} ${said}`)
  }
  assertThrows(
    () => read('date', 'someday'),
    Error,
    'at: wants a day, like 2026-10-13, yesterday or 3 days ago, not "someday"',
  )
  assertThrows(() => read('date-time', 'soon'), Error, 'wants a time')
})

test('a vocabulary may mark a tool input secret', () => {
  let [tool] = toolsIn(
    {
      $defs: {
        secret_set: {
          tool: true,
          description: 'Keep a key.',
          input: { value: { type: 'string', secret: true } },
        },
      },
    } as Parameters<typeof toolsIn>[0],
  )
  assertEquals(
    (tool.inputSchema!.properties as Record<string, unknown>).value,
    { type: 'string', secret: true },
  )
})

test('a tool carries its recall requests from the vocabulary through validation', () => {
  let [tool] = toolsIn({
    $defs: {
      print: {
        tool: true,
        description: 'Print a page.',
        asks: ['Put this on paper.'],
      },
    },
  })
  assertEquals(tool.asks, ['Put this on paper.'])
  assertThrows(() => toolDefinition({ description: 'Print.', asks: [''] }))
})
