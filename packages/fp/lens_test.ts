import { equal, ok, test, throws } from '@yaks/testing'
import {
  document,
  type DocumentLens,
  format,
  type Json,
  type Op,
} from './lens.ts'
import tools from './lens.fixture.json' with { type: 'json' }

let frozen = new WeakSet<object>()
let freeze = <T>(value: T): T => {
  if (value && typeof value == 'object' && !frozen.has(value)) {
    for (let child of Object.values(value)) freeze(child)
    Object.freeze(value)
    frozen.add(value)
  }
  return value
}
let roundtripCase = (lens: DocumentLens, before: Json, after: Json) => {
  let old = freeze(structuredClone(before)),
    current = freeze(structuredClone(after))
  return () => {
    equal(lens.put(old), after)
    equal(lens.get(current), before)
    equal(old, before)
    equal(current, after)
  }
}
let roundtrip = (ops: Op[], before: Json, after: Json) =>
  roundtripCase(document(ops), before, after)()

test('JSON renames are reversible at any depth and preserve null and omitted data', () => {
  roundtrip(
    [{ rename: { from: 'settings.title', to: 'settings.name' } }],
    { settings: { title: null, keep: [1, true] }, untouched: false },
    { settings: { name: null, keep: [1, true] }, untouched: false },
  )
  let lens = document([{
    rename: { from: ['literal.dot', 'a'], to: ['literal.dot', 'b'] },
  }])
  equal(lens.put({ 'literal.dot': { a: 0 } }), { 'literal.dot': { b: 0 } })
  let untouched = { settings: { keep: [] } }
  ok(lens.put(untouched) === untouched)
  ok(lens.get(null) === null)
  ok(document([]).put(5) === 5)
})

test('hoist and plunge compose and reverse without changing neighboring data', () => {
  roundtrip(
    [
      { hoist: { from: 'a.b.value', to: 'a.value' } },
      { plunge: { from: 'a.value', to: 'a.c.title' } },
    ],
    { a: { b: { value: 'cake' }, c: {}, keep: 1 } },
    { a: { b: {}, c: { title: 'cake' }, keep: 1 } },
  )
})

test('default operations preserve omission and refuse loss of nondefault data', async () => {
  roundtrip(
    [{ remove: { path: 'obsolete', default: false } }, {
      add: { path: 'mode', default: 'safe' },
    }],
    { obsolete: false, keep: null },
    { mode: 'safe', keep: null },
  )
  let add = document([{ add: { path: 'prefs', default: { enabled: false } } }])
  let value = freeze(add.put({}))
  equal(value, { prefs: { enabled: false } })
  let mutable = add.put({}) as { prefs: { enabled: boolean } }
  mutable.prefs.enabled = true
  equal(add.put({}), { prefs: { enabled: false } })
  equal(add.put({ prefs: null }), { prefs: null })
  await throws(() => add.get({ prefs: { enabled: true } }))
  await throws(() =>
    document([{ remove: { path: 'saved', default: {} } }]).put({
      saved: { input: 'precious' },
    })
  )
})

let names = document([{
  concat: { from: ['first', 'last'], to: 'full', separator: ' ' },
}])
let appended = document([{
  concat: { from: ['rest', { value: '...' }], to: 'positional', append: true },
}])
let separated = document([{
  concat: { from: ['a', 'b'], to: 'c', separator: '/' },
}])

// Refused fixed inputs are outcomes of the configured lenses, prepared once.
let refusal = (run: () => unknown): unknown => {
  try {
    run()
  } catch (error) {
    return error
  }
}
let concatFailures = [
  refusal(() =>
    document([{ concat: { from: ['first', 'last'], to: 'full' } }])
  ),
  refusal(() => separated.put({ a: 'one/two', b: 'three' })),
  refusal(() => appended.put({ rest: null })),
  refusal(() => separated.get({ c: 'one/two/three' })),
]

let joined = roundtripCase(
  names,
  { first: 'Ada', last: 'Lovelace', keep: 7 },
  { full: 'Ada Lovelace', keep: 7 },
)
let suffixed = roundtripCase(
  appended,
  { rest: 'files', positional: ['app'] },
  { positional: ['app', 'files...'] },
)
test('concat splits values and consumes sources, with explicit separators and literals', () => {
  joined()
  suffixed()
  let lens = appended
  equal(lens.get({ positional: ['app'] }), { positional: ['app'] })
  equal(lens.put({ rest: 'files' }), { positional: ['files...'] })
  equal(lens.get({ positional: ['files...'] }), { rest: 'files' })
  let omitted = { keep: 4 }
  ok(lens.put(omitted) === omitted)
  for (let error of concatFailures) ok(error instanceof Error)
})

test(
  'scatter gathers by property name and preserves input schemas',
  roundtripCase(
    document([{ scatter: { from: 'aliases', to: 'input', keyword: 'short' } }]),
    {
      aliases: { limit: 'n' },
      input: { limit: { type: 'number' }, all: { type: 'boolean' } },
    },
    {
      input: {
        limit: { type: 'number', short: 'n' },
        all: { type: 'boolean' },
      },
    },
  ),
)

let inverted = document([{
  scatter: { from: 'aliases', to: 'input', keyword: 'short', key: 'value' },
}])
test(
  'scatter gathers by inverted map value',
  roundtripCase(
    inverted,
    { aliases: { n: 'limit' }, input: { limit: { type: 'number' } } },
    { input: { limit: { type: 'number', short: 'n' } } },
  ),
)

test('scatter refuses a missing target, a held keyword and a shared value', async () => {
  await throws(() => inverted.put({ aliases: { n: 'missing' }, input: {} }))
  await throws(() =>
    inverted.put({ aliases: { n: 'limit' }, input: { limit: { short: 'x' } } })
  )
  await throws(() =>
    inverted.get({ input: { a: { short: 'n' }, b: { short: 'n' } } })
  )
})

let declaration: Op[] = [
  { rename: { from: 'options.positional', to: 'positional' } },
  {
    scatter: {
      from: 'options.short',
      to: 'input',
      keyword: 'short',
      key: 'value',
    },
  },
  {
    concat: {
      from: ['options.rest', { value: '...' }],
      to: 'positional',
      append: true,
    },
  },
  { remove: { path: 'options', default: {} } },
]

let declarationLens = document([{ in: { path: '$defs.*', ops: declaration } }])
let declarationBefore = freeze(structuredClone(tools))

test('T-64134 declarations from graph, builders and spawn translate both ways as a document', () => {
  let lens = declarationLens, before = declarationBefore
  let current = lens.put(before) as {
    $defs: Record<
      string,
      { positional?: string[]; input: Record<string, { short?: string }> }
    >
  }
  equal(current.$defs.graph_query.positional, ['q'])
  equal(current.$defs.graph_query.input.limit.short, 'n')
  equal(current.$defs.graph_show.positional, ['ids...'])
  equal(current.$defs.builder_build.positional, ['builder', 'only...'])
  equal(current.$defs.builder_build.input.model.short, 'm')
  equal(current.$defs.builder_build.input.provider.short, 'p')
  equal(current.$defs.session_spawn.input.provider.short, 'p')
  for (let tool of Object.values(current.$defs)) ok(!('options' in tool))
  equal(lens.get(freeze(current)), tools)
  equal(before, tools)
})

test('nested array documents transform by index and wildcard without mutating inputs', () => {
  roundtrip(
    [{
      in: {
        path: ['items', '*'],
        ops: [{ rename: { from: 'before', to: 'after' } }],
      },
    }],
    { items: [{ before: 'one' }, { before: null }, { keep: true }] },
    { items: [{ after: 'one' }, { after: null }, { keep: true }] },
  )
  roundtrip(
    [{ rename: { from: ['items', 0, 'x'], to: ['items', 0, 'y'] } }],
    { items: [{ x: true }] },
    { items: [{ y: true }] },
  )
})

test('compiled document changes keep their paths, options and defaults after author edits', () => {
  let rename = { from: ['old'], to: ['new'] }
  let suffix = { value: '...' }
  let concat = { from: ['rest', suffix], to: 'args', append: true }
  let scatter = {
    from: 'short',
    to: 'input',
    keyword: 'short',
    key: 'value' as 'name' | 'value',
  }
  let add = { path: 'prefs', default: { enabled: false } }
  let ops: Op[] = [{ rename }, { concat }, { scatter }, { add }]
  let lens = document(ops)
  rename.from[0] = 'missing'
  rename.to[0] = 'elsewhere'
  concat.append = false
  suffix.value = '!'
  scatter.keyword = 'changed'
  scatter.key = 'name'
  add.default.enabled = true
  ops.pop()
  let before = {
    old: 1,
    rest: 'files',
    short: { n: 'limit' },
    input: { limit: {} },
  }
  let after = {
    new: 1,
    args: ['files...'],
    input: { limit: { short: 'n' } },
    prefs: { enabled: false },
  }
  equal(lens.put(before), after)
  equal(lens.get(after), before)
})

test('conflicts, malformed paths and irreversible moves refuse without partial mutation', async () => {
  let lens = document([{ rename: { from: 'a.title', to: 'b.title' } }])
  let before = freeze({ a: { title: 'Cake' }, b: { title: 'Other' } })
  await throws(() => lens.put(before))
  equal(before, { a: { title: 'Cake' }, b: { title: 'Other' } })
  await throws(() => document([{ rename: { from: 'a', to: 'a.title' } }]))
  await throws(() => document([{ rename: { from: '', to: 'title' } }]))
  await throws(() => document([{ hoist: { from: 'title', to: 'a.title' } }]))
  await throws(() => lens.put({ a: { title: 'Cake' }, b: null }))
})

test('JSON prototype names stay ordinary keys through paths and scatter in both directions', () => {
  let old = JSON.parse('{"constructor":{"polluted":true},"safe":"ok"}') as Json
  let current = JSON.parse(
    '{"__proto__":{"polluted":true},"safe":"ok"}',
  ) as Json
  roundtrip(
    [{ rename: { from: 'constructor', to: '__proto__' } }],
    old,
    current,
  )
  let renamed = document([{ rename: { from: 'constructor', to: '__proto__' } }])
    .put(old)
  ok(Object.hasOwn(renamed as object, '__proto__'))
  ok(Object.getPrototypeOf(renamed) === Object.prototype)

  roundtrip(
    [{ scatter: { from: 'aliases', to: 'input', keyword: '__proto__' } }],
    JSON.parse(
      '{"aliases":{"constructor":"c","__proto__":"p"},"input":{"constructor":{"type":"string"},"__proto__":{"type":"number"}}}',
    ),
    JSON.parse(
      '{"input":{"constructor":{"type":"string","__proto__":"c"},"__proto__":{"type":"number","__proto__":"p"}}}',
    ),
  )
  roundtrip(
    [{
      scatter: { from: 'aliases', to: 'input', keyword: 'short', key: 'value' },
    }],
    JSON.parse(
      '{"aliases":{"__proto__":"constructor"},"input":{"constructor":{"type":"string"}}}',
    ),
    JSON.parse(
      '{"input":{"constructor":{"type":"string","short":"__proto__"}}}',
    ),
  )
  let added = document([{
    add: { path: 'constructor.prototype.polluted', default: true },
  }]).put({})
  equal(added, { constructor: { prototype: { polluted: true } } })
  equal(({} as Record<string, unknown>).polluted, undefined)
})

test('JSON timestamp chains translate only the ordered suffix and reverse it', async () => {
  let { documentChain } = await import('./lens.ts')
  let early = 20261003140000, late = 20261004102000
  let steps: { step: number; ops: Op[] }[] = [
    { step: late, ops: [{ rename: { from: 'name', to: 'heading' } }] },
    { step: early, ops: [{ rename: { from: 'title', to: 'name' } }] },
  ]
  let all = documentChain(steps), suffix = documentChain(steps, early)
  equal(all.put({ title: 'Cake' }), { heading: 'Cake' })
  equal(all.get({ heading: 'Cake' }), { title: 'Cake' })
  equal(suffix.put({ name: 'Cake' }), { heading: 'Cake' })
  equal(suffix.get({ heading: 'Cake' }), { name: 'Cake' })
  let current = { heading: 'Cake' }
  ok(documentChain(steps, late).put(current) === current)
  steps[0].ops[0] = { rename: { from: 'broken', to: 'bad' } }
  equal(suffix.put({ name: 'Cake' }), current)
})

let notes = format('notes', [
  { step: 20261003140000, ops: [{ rename: { from: 'title', to: 'name' } }] },
  { step: 20261004102000, ops: [{ rename: { from: 'name', to: 'heading' } }] },
])
let current = { notes: '2026-10-04T10:20:00Z' }

test('a format runs the steps a document does not hold, and says which it now does', () => {
  equal(notes.read<object>({ title: 'Cake' }), {
    heading: 'Cake',
    $speaks: current,
  })
  let held = {
    name: 'Cake',
    $speaks: { notes: '2026-10-03T14:00Z', other: 'kept' },
  }
  equal(notes.read<object>(held), {
    heading: 'Cake',
    $speaks: { ...current, other: 'kept' },
  })
  let old = { title: 'Cake' }
  ok(notes.read(old) === notes.read(old))
})

test('a format leaves alone what no step changes, and what is newer than it', () => {
  for (
    let doc of [
      { heading: 'Cake' },
      { title: 'Cake', $speaks: current },
      { title: 'Cake', $speaks: { notes: '2027-01-01T00:00Z' } },
    ]
  ) ok(notes.read(doc) === doc)
  equal(notes.write<object>({ heading: 'Cake' }), {
    heading: 'Cake',
    $speaks: current,
  })
})

test('a format refuses a $speaks that names no moment', async () => {
  await throws(() => notes.read({ $speaks: { notes: 'soon' } }), 'timestamp')
})

test('in changes only the children its where names, and says which refused', async () => {
  let lens = document([{
    in: {
      path: '*',
      where: { tool: true },
      ops: [{ rename: { from: 'a', to: 'b' } }],
    },
  }])
  equal(lens.put({ x: { tool: true, a: 1 }, y: { a: 2 } }), {
    x: { tool: true, b: 1 },
    y: { a: 2 },
  })
  await throws(() => lens.put({ x: { tool: true, a: 1, b: 2 } }), 'x: ')
})
