import { equal, ok, test } from '@yaks/testing'
import { assertRejects, assertThrows } from '@std/assert'
import { run, RuntimeError } from '@gabrielbryk/jq-ts'
import { CallError } from '@yaks/tools/errors'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { callDoc } from '@yaks/tools'
import { contextDoc } from './vocab.ts'
import { keepResult, readResult, resultValue } from './kept-result.ts'
import { jqOver, RESULT_LIMIT, resultBytes, resultSummary } from './result.ts'
import { queryResult } from './result-query.ts'
import { outputView } from './output.ts'

let vocab = loadVocab([callDoc, contextDoc])
let g = graph({ vocab, storage: ram(vocab) })
let person = crypto.randomUUID()
let source = { entity: { eid: crypto.randomUUID() } }
let data = Array.from({ length: 100 }, (_, id) => ({
  id,
  name: 'row ' + id,
  body: '🦦'.repeat(500),
}))
let summary = await keepResult(g, { result: data }, source, person)
let array = await keepResult(g, ['private row', 42], {
  entity: { eid: crypto.randomUUID() },
}, person)
let scalar = await keepResult(g, 'private text', {
  entity: { eid: crypto.randomUUID() },
}, person)
let narrowed = await queryResult(
  g,
  summary.id,
  '.result | map(select(.id >= 98) | {id, name})',
  person,
)
let repeated = await queryResult(g, summary.id, '.', person)
let answer = [{
  entity: source.entity,
  content: { body: 'z'.repeat(300_000) },
  output: { value: { total: 100 } },
}]
let prose = await keepResult(
  g,
  resultValue(answer, {
    name: 'sample',
    description: 'A sample',
    outputSchema: { type: 'object' },
    run: () => [],
  }),
  source,
  person,
)

test('large results retain all Unicode data and describe the shape with a bounded preview', async () => {
  equal(summary.bytes, resultBytes({ result: data }))
  equal(summary.shape, {
    type: 'object',
    keys: ['result'],
    rows: 100,
    path: '.result',
    columns: ['id', 'name', 'body'],
  })
  ok(resultBytes(summary) < RESULT_LIMIT)
  equal(await readResult(g, summary.id, person), { result: data })
})

test('jq narrows kept data and returns full query outputs to programs', () => {
  equal(narrowed, {
    values: [[{ id: 98, name: 'row 98' }, { id: 99, name: 'row 99' }]],
  })
  equal(repeated, { values: [{ result: data }] })
})

test('a jq refusal of null names the path that was null and where rows are', () => {
  let value = { result: [{ name: 'a', tags: ['x'] }, { name: 'b' }] }
  let refusal = (query: string) =>
    assertThrows(() => jqOver(query, value), Error).message
  for (
    let [query, path] of [
      ['.rows | keys', '.rows'],
      ['.rows | map(.name)', '.rows'],
      ['.result[] | .missing | test("a")', '.result[] | .missing'],
      ['.result[] | .tags | join(",")', '.result[] | .tags'],
    ]
  ) {
    let said = refusal(query)
    ok(
      said.endsWith(` ${path} evaluated to null. The rows are at .result.`),
      said,
    )
  }
  // The input it failed on was a string; a null elsewhere is not the reason.
  let said = refusal('(.result[0].name, null) | keys')
  ok(!said.includes('evaluated to null'), said)
})

test('a jq refusal says the type of the value it refused, not the value', () => {
  let value = { result: [{ body: 'private '.repeat(1_000) }] }
  for (
    let query of [
      'test("a")',
      '.result | @tsv',
      '@csv',
      '.result[0].body | @base64d',
      '.result[0].body | tonumber',
      '.result[0].body | fromdate',
    ]
  ) {
    let said = assertThrows(() => jqOver(query, value), Error).message
    ok(!said.includes('private'), said.slice(0, 500))
  }
  // What a filter raises itself is its own words, cut to a line.
  let said = assertThrows(() => jqOver('error(.)', value), Error).message
  ok(said.length < 300, `${said.length}`)
})

test('jq length treats null inputs and missing values as empty', () => {
  equal(run('null | length', null), [0])
  equal(run('.result | map(.missing | length)', { result: [{}, {}] }), [[0, 0]])
})

test('jq accepts regex escapes alongside valid jq escapes', async () => {
  let query = '# Keep \\. as written here\n' +
    '(.result[0].name + "?\\nrow 0!") | split("\\n") | ' +
    'map(select(test("^row \\d+\\?|env\\\\.FILES"; "i")))'
  equal(
    await queryResult(g, summary.id, query, person),
    { values: [['row 0?']] },
  )
  equal(
    await queryResult(
      g,
      summary.id,
      '.result[0].name + "?" | test("[?]")',
      person,
    ),
    { values: [true] },
  )
})

test('jq counts regex search against its step limit', () => {
  let search = (maxSteps: number) =>
    run('test("[^x]{0,300}y")', 'a'.repeat(1_000), { limits: { maxSteps } })
  assertThrows(() => search(500), RuntimeError, 'Step limit exceeded')
})

test('a jq regex too large to compile is refused with a cheaper way to search', async () => {
  let error = await assertRejects(
    () =>
      queryResult(
        g,
        scalar.id,
        'test("((a{0,1000}){0,1000}){0,1000}")',
        person,
      ),
    CallError,
  )
  ok(error.message.includes('Step limit exceeded'), error.message)
  ok(error.message.includes('indices("word")'), error.message)
})

test('a jq syntax refusal names the error past a repaired escape, and a key written as a path', async () => {
  for (
    let [query, said] of [
      ['.result[] | select(.name | test("row\\.")) | {', 'column 46'],
      ['.result[] | {.name}', 'write {name} or {name: .name} for {.name}'],
    ]
  ) {
    let error = await assertRejects(
      () => queryResult(g, summary.id, query, person),
      CallError,
    )
    ok(error.message.includes('as object key'), error.message)
    ok(!error.message.includes('Invalid escape'), error.message)
    ok(error.message.includes(said), error.message)
  }
})

test('a jq slice refusal supplies a query that can read the sliced target', async () => {
  for (
    let [query, path, type, values] of [
      ['.[:1]', '.', 'object', [data.slice(0, 1)]],
      ['0 as $i | .[$i:($i+1)]', '.', 'object', [data.slice(0, 1)]],
      [
        '(.result | map(.name) | index("row 1")) as $i | .[$i-1:$i+1]',
        '.',
        'object',
        [data.slice(0, 2)],
      ],
      ['.result[0][:3]', '.result[0]', 'object', [['body', 'id', 'name']]],
      ['.result[0].id | .[:3]', '.result[0].id', 'number', [0]],
    ] as const
  ) {
    let error = await assertRejects(
      () => queryResult(g, summary.id, query, person),
      CallError,
    )
    equal(error.code, 'arguments')
    ok(error.message.includes('Slice expected string or array'), error.message)
    ok(error.message.includes('Input root is an object with keys ["result"]'))
    ok(
      error.message.includes(`Slice target ${path} has type ${type}`),
      error.message,
    )
    ok(!error.message.includes('row 0'))
    let edit = / write (.+) for (.+), and retry/.exec(error.message)
    let next = edit ? query.replace(edit[2], edit[1]) : JSON.parse(
      error.message.split('same id and ')[1].slice(0, -1),
    ).query
    equal(await queryResult(g, summary.id, next, person), {
      values: [...values],
    })
  }
})

test('a jq to_entries refusal describes the input without printing values', async () => {
  for (
    let [id, query, shape, privateValue] of [
      [array.id, '.[1] | to_entries', 'an array of length 2', 'private row'],
      [scalar.id, 'to_entries', 'a string', 'private text'],
    ]
  ) {
    let error = await assertRejects(
      () => queryResult(g, id, query, person),
      CallError,
    )
    equal(error.code, 'arguments')
    ok(error.message.includes('to_entries expects array or object'))
    ok(error.message.includes('Input root is ' + shape), error.message)
    ok(!error.message.includes(privateValue))
  }
})

test('a jq subtraction refusal names the null operand in a slice', async () => {
  let query = '.result | map(.name) | . as $l | ' +
    '(to_entries | map(select(.value | contains("missing")))[0].key) as $i | ' +
    '$l[$i-5:$i+30]'
  let error = await assertRejects(
    () => queryResult(g, summary.id, query, person),
    CallError,
  )
  equal(error.code, 'arguments')
  ok(error.message.includes('$i evaluated to null'), error.message)
  let fallback = /\(\$i \/\/ 0\)/.exec(error.message)?.[0]
  ok(fallback, error.message)
  let result = await queryResult(
    g,
    summary.id,
    query.replace('$i-5', fallback! + '-5'),
    person,
  )
  equal(result.values, [[]])
})

test('a kept result reports jq syntax locations and gives a working filter', async () => {
  for (
    let [query, location] of [
      ['.result |\n select("x)', 'line 2, column 9'],
      ['.result ]', 'line 1, column 9'],
    ]
  ) {
    let error = await assertRejects(
      () => queryResult(g, summary.id, query, person),
      CallError,
    )
    equal(error.code, 'arguments')
    ok(error.message.includes(location), error.message)
    let retry = JSON.parse(/Try (\{[^}]+\})/.exec(error.message)![1])
    equal(
      await queryResult(g, summary.id, retry.query, person),
      { values: [data.slice(0, 3)] },
    )
  }
})

test('a private result query names the recovery for a missing result or a different caller', async () => {
  let withReader = (id: string, reader: string) =>
    assertRejects(() => queryResult(g, id, '.', reader), CallError)
  let missing = await withReader(crypto.randomUUID(), person)
  equal(missing.code, 'missing')
  ok(missing.message.includes('the space and app its summary names'))
  ok(missing.message.includes('scope: "catalogue"'))
  let denied = await withReader(summary.id, crypto.randomUUID())
  equal(denied.code, 'access')
  ok(denied.message.includes('session that made it'))
})

test("a code_mode receipt's call id read as a kept result says it names a call", async () => {
  let call = crypto.randomUUID()
  await g.apply([{ entity: { eid: call }, call: { name: 'app_preview' } }], {
    trusted: true,
  })
  let error = await assertRejects(() => readResult(g, call, person), CallError)
  equal(error.code, 'arguments')
  ok(error.message.includes('names a tool call'), error.message)
})

test('a kept result is read by the start of its id', async () => {
  let start = '#' + scalar.id.replaceAll('-', '').slice(0, 10)
  equal(await readResult(g, start, person), 'private text')
})

test('a miscopied id is answered with the kept id that begins the same', async () => {
  let last = scalar.id.endsWith('0') ? '1' : '0'
  let slipped = scalar.id.slice(0, -1) + last
  let error = await assertRejects(
    () => readResult(g, slipped, person),
    CallError,
  )
  equal(error.code, 'arguments')
  ok(error.message.includes(scalar.id), error.message)
  let other = await assertRejects(
    () => readResult(g, slipped, crypto.randomUUID()),
    CallError,
  )
  equal(other.code, 'missing')
})

test('a public result query cannot discover private results', async () => {
  let publicly = (id: string) =>
    assertRejects(
      () => queryResult(g, id, '.', 'public:catalogue'),
      CallError,
    )
  let present = await publicly(summary.id)
  let missing = await publicly(crypto.randomUUID())
  equal(present.code, missing.code)
  equal(present.message, missing.message)
})

test('retained custom answers preserve all accompanying prose', async () => {
  ok(prose)
  equal(await readResult(g, prose!.id, person), {
    structuredContent: { total: 100 },
    content: [{ type: 'text', text: 'z'.repeat(300_000) }],
  })
})

test('nested cells and long keys cannot expand the model summary beyond its budget', () => {
  let value: unknown = { ['key'.repeat(30_000)]: 'x'.repeat(100_000) }
  for (let i = 0; i < 8; i++) value = [value, value, value, value]
  ok(resultBytes(resultSummary('sample', value, 100_000)) < RESULT_LIMIT)
  let wide = Array.from({ length: 3 }, () =>
    Object.fromEntries(
      Array.from(
        { length: 30 },
        (_, i) => [i + '界'.repeat(200), '界'.repeat(1000)],
      ),
    ))
  ok(resultBytes(resultSummary('wide', wide, 100_000)) < RESULT_LIMIT)
})

test('custom answer keys survive accompanying text and image content', () => {
  let images = [{ data: 'full-image-bytes', mime_type: 'image/png' }]
  let value = {
    count: 1,
    said: 'Structured prose',
    images: ['Structured image'],
  }
  equal(
    resultValue([{
      entity: source.entity,
      content: { body: 'An image' },
      output: { value, images },
    }], {
      name: 'image',
      description: 'Image',
      outputSchema: { type: 'object' },
      run: () => [],
    }),
    {
      structuredContent: value,
      content: [{ type: 'text', text: 'An image' }],
      images,
    },
  )
})

let gone = await keepResult(g, { rows: ['old listing'] }, {
  entity: { eid: crypto.randomUUID() },
}, person)
await g.apply([{
  entity: { eid: gone.id },
  context_output: { body: null },
  expired: { days: 30, size: 24 },
}], { trusted: true })

test('a kept result deleted for its age says so', async () => {
  await assertRejects(
    () => readResult(g, gone.id, person),
    CallError,
    'deleted after 30 days',
  )
})

// Each request words every result in its window again, so a copy already kept
// is found without its text and is not written again (bug 1e43f434).
test('viewing a result again neither loads nor rewrites its kept copy', async () => {
  let loaded = 0, applied = 0
  let counting =
    <A extends unknown[], R>(run: (...a: A) => Promise<R>) =>
    async (
      ...a: A
    ) => {
      let found = await run(...a)
      loaded += JSON.stringify(found).length
      return found
    }
  let counted = {
    ...g,
    read: counting(g.read.bind(g) as (...a: unknown[]) => Promise<unknown>),
    get: counting(g.get.bind(g) as (...a: unknown[]) => Promise<unknown>),
    apply: (...a: Parameters<typeof g.apply>) => (applied++, g.apply(...a)),
  } as typeof g
  let entry = {
    entity: { eid: crypto.randomUUID() },
    content: { body: JSON.stringify({ rows: ['x'.repeat(100_000)] }) },
  }
  let views = [
    () => outputView(counted, entry),
    () =>
      outputView(
        counted,
        entry,
        undefined,
        (value, from) => keepResult(counted, value, from, person),
      ),
  ]
  for (let view of views) {
    applied = 0
    let first = await view()
    equal(applied, 1)
    loaded = 0
    equal(await view(), first)
    equal(applied, 1)
    ok(loaded < 1000, `${loaded} characters loaded`)
  }
})
