// Document validation: the storable profile and reserved names. Each refusal
// names the fix.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { loadVocab, reserved, storable } from './mod.ts'
import type { PropSchema, VocabDoc } from './mod.ts'
import slice from './fleet/slice.schema.json' with { type: 'json' }

// Every fixture here is a component, so the marker is said once, in the
// helper. What the marker itself decides is its own test, at the bottom.
let doc = (defs: VocabDoc['$defs']): VocabDoc => ({
  $defs: Object.fromEntries(
    Object.entries(defs ?? {}).map(([n, s]) => [n, { component: true, ...s }]),
  ),
})

test('the slice is storable', () => {
  assertEquals(storable(slice), [])
})

test('storable explains property spelling and reserved names separately', () => {
  let media = (prop: string) =>
    storable(
      doc({ lovedfirst_media: { properties: { [prop]: { type: 'string' } } } }),
    )
  let [spelling] = media('blobHash')
  assert(spelling.includes('lowercase'))
  assert(spelling.includes('"blob_hash"'))
  assert(!spelling.includes('"eid"'))
  assertEquals(media('blob_hash'), [])
  assert(media('eid')[0].includes('reserved name "eid"'))
})

test('entity-named references are storable properties', () => {
  assertEquals(
    storable(doc({
      during: {
        type: 'object',
        properties: {
          entity: { type: 'string', ref: 'entity', death: 'keep' },
        },
      },
    })),
    [],
  )
})

test('JSON text and JSON values are storable', () => {
  let schema = (value: PropSchema) =>
    doc({ config: { type: 'object', properties: { value } } })
  let ok: PropSchema[] = [
    { type: 'string', format: 'json' },
    { type: 'object', properties: { a: { type: 'number' } } },
    { type: 'array', items: { type: 'string' } },
    { type: ['string', 'object', 'null'] },
  ]
  for (let s of ok) assertEquals(storable(schema(s)), [])
  let said = (s: PropSchema) => storable(schema(s)).join('; ')
  assertEquals(
    said({ type: 'object', default: 1 }),
    'config.value holds JSON and takes no default',
  )
  assertEquals(
    said({ type: 'string', properties: {} }),
    'config.value has properties — say "type": "object"',
  )
  assertEquals(
    said({ type: 'object', items: {} }),
    'config.value has items — say "type": "array"',
  )
  assertEquals(
    said({ type: 'null' }),
    "config.value has type 'null' — one of string, number, integer, boolean, object, array",
  )
})

test('storable refuses what a table cannot lower', () => {
  let errs = storable(doc({
    'Bad Name': { type: 'object' },
    recipe: {
      type: 'object',
      properties: {
        untyped: { enum: ['a', 'b'] },
        nested: { properties: { deep: { type: 'string' } } },
        linked: { $ref: '#/$defs/recipe' },
        eid: { type: 'string' },
        bellTwo: { type: 'string' },
        numbered: { type: 'number', enum: ['1'] },
      },
    },
  }))
  let said = errs.join('\n')
  assert(said.includes('"Bad Name" is not a component name'))
  assert(
    said.includes('recipe.untyped declares no type — say "type": "string"'),
  )
  assert(said.includes('recipe.nested declares no type'))
  assert(said.includes('recipe.linked uses $ref'))
  assert(said.includes('recipe."eid" uses the reserved name "eid"'))
  assert(said.includes('starting with a lowercase letter'))
  assert(
    said.includes('Name it "bell_two", and read and write it by that name'),
  )
  assert(
    said.includes('recipe.numbered enum must list one or more number values'),
  )
})

test('a reference refusal shows how to spell its deletion behavior', () => {
  let cited = (death?: string) =>
    storable(doc({
      loan: {
        properties: { item: { type: 'string', ref: 'entity', death } },
      },
    }))
  for (let death of ['detach', 'cascade', 'release', 'keep']) {
    assertEquals(cited(death), [])
  }
  let [missing] = cited()
  assert(missing.startsWith('loan.item is a reference without a death word'))
  assert(missing.includes('set "death": "detach" alongside "ref"'))
  let [invalid] = cited('explode')
  assert(invalid.startsWith('loan.item has invalid "death" value "explode"'))
  assert(invalid.includes('set "death": "detach" alongside "ref"'))
})

test('only a stored reference sustains its target', () => {
  let home = (prop: Record<string, unknown>) =>
    storable(doc({
      person: { properties: { home: { type: 'string', ...prop } } },
    }))
  let ref = { ref: 'entity', death: 'detach', sustains: true }
  assertEquals(home(ref), [])
  assert(home({ sustains: true })[0].startsWith('person.home sustains nothing'))
})

test("a CamelCase component is a UX component's, and stays in the page", () => {
  let named = (sync?: string) =>
    storable(doc({ Edit: { type: 'object', sync, properties: {} } }))
  assertEquals(named('none'), [])
  assert(named()[0].startsWith('Edit is CamelCase'))
  assert(named('peers')[0].startsWith('Edit is CamelCase'))
})

test('storable refuses an index over a property that is not there', () => {
  let errs = storable(doc({
    recipe: {
      type: 'object',
      unique: [['serves', 'oven']],
      index: [['serves']],
      properties: { serves: { type: 'number' } },
    },
  }))
  assertEquals(errs, ['recipe indexes oven, which is no property of recipe'])
})

test('storable refuses a mark a client could sign', () => {
  let mark = (stamped: boolean) => ({
    baked: {
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped },
        via: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  })
  assertEquals(storable(doc(mark(true))), [])
  assert(
    storable(doc(mark(false)))[0].startsWith('baked.by is wire-writable'),
  )
  // Two of the three is an ordinary vocabulary, and says nothing about marks.
  assertEquals(
    storable(doc({
      sent: {
        type: 'object',
        properties: {
          at: { type: 'string', format: 'date-time' },
          via: { type: 'string' },
        },
      },
    })),
    [],
  )
})

test('storable refuses an identity nothing could derive', () => {
  let errs = storable(doc({
    page: {
      type: 'object',
      identity: ['slug'],
      properties: { title: { type: 'string' } },
    },
    release: {
      type: 'object',
      properties: {
        version: { type: 'string', identity: true, stamped: true },
        rank: { type: 'number', identity: true, computed: true },
      },
    },
  }))
  assertEquals(errs, [
    'page is identified by slug, which is no property of it',
    'release.version is server-owned — an identity is derived from what the ' +
    'writer states',
    'release.rank is computed — an identity is derived from what the writer ' +
    'states',
  ])
})

test('storable refuses search on anything but stored prose', () => {
  let errs = storable(doc({
    recipe: {
      type: 'object',
      properties: {
        note: { type: 'string', search: true },
        serves: { type: 'number', search: true },
        cook: { type: 'string', ref: 'entity', death: 'detach', search: true },
        course: { type: 'string', enum: ['starter', 'main'], search: true },
        made: { type: 'string', format: 'date-time', search: true },
        rank: { type: 'number', computed: true, search: true },
      },
    },
  }))
  assertEquals(errs, [
    'recipe.serves is searched but holds no prose — "search": true is for a stored text property',
    'recipe.cook is searched but holds no prose — "search": true is for a stored text property',
    'recipe.course is searched but holds no prose — "search": true is for a stored text property',
    'recipe.made is searched but holds no prose — "search": true is for a stored text property',
    'recipe.rank is searched but holds no prose — "search": true is for a stored text property',
  ])
})

test('reserved names refuse against a base vocabulary', () => {
  let base = loadVocab(slice)
  let app = doc({
    doc: { type: 'object' },
    recipe: { type: 'object', properties: { serves: { type: 'number' } } },
  })
  assertEquals(reserved(app, base.all), [
    "'doc' is a word the platform already owns — pick another name",
  ])
  assertEquals(reserved(doc({ recipe: { type: 'object' } }), base.all), [])
})

test('storable refuses a required or present property that is not there', () => {
  let errs = storable(doc({
    output: {
      type: 'object',
      required: ['key', 'rank'],
      unique: [{ props: ['key'], present: ['ghost'] }],
      properties: {
        key: { type: 'string' },
        rank: { type: 'number', computed: true },
      },
    },
  }))
  assertEquals(errs, [
    'output indexes ghost, which is no property of output',
    'output.rank is computed — it cannot be required',
  ])
})

test('storable admits a literal or clock default and refuses the rest', () => {
  let one = (props: Record<string, PropSchema>) =>
    storable(doc({ row: { type: 'object', properties: props } }))
  assertEquals(one({ a: { type: 'string', default: 'x' } }), [])
  assertEquals(one({ a: { type: 'boolean', default: true } }), [])
  assertEquals(
    one({
      at: { type: 'string', format: 'date-time', default: { now: true } },
    }),
    [],
  )
  assertEquals(one({ a: { type: 'string', default: { now: true } } }), [
    'row.a defaults to now but is no date-time property',
  ])
  assertEquals(one({ a: { type: 'string', default: ['x'] } }), [
    'row.a has a default no property can hold (a literal, or {"now": true})',
  ])
})

test('a relay keeps a value forever only when the server saves it', () => {
  let one = (comp: PropSchema) => storable(doc({ presence: comp }))
  assertEquals(
    one({ type: 'object', sync: 'peers', durable: 'connection' }),
    [],
  )
  assertEquals(one({ type: 'object', sync: 'peers', durable: '5s' }), [])
  assertEquals(one({ type: 'object', sync: 'none', durable: '250ms' }), [])
  assertEquals(one({ type: 'object', sync: 'peers', durable: 'forever' }), [
    'presence syncs to peers and is durable forever — declare save so the server keeps its latest value, or say "connection" or a duration',
  ])
  assertEquals(one({ type: 'object', sync: 'everyone' }), [
    'presence syncs "everyone" — a component syncs to none, server, peers',
  ])
  assertEquals(one({ type: 'object', sync: 'peers', durable: 'a while' }), [
    'presence is durable "a while" — say "forever", "connection", or a duration such as "5s" or "2m"',
  ])
})

test('save is a query over a permanent peer-relayed component', () => {
  let one = (comp: PropSchema) => storable(doc({ presence: comp }))
  let peers = { type: 'object', sync: 'peers', durable: 'forever' }
  assertEquals(
    one({
      ...peers,
      pace: '100ms',
      save: '!position | .updated.at<="30s ago"',
    }),
    [],
  )
  assertEquals(
    one({ type: 'object', sync: 'peers', save: '.position.x>5' }),
    [],
  )
  for (
    let save of [
      '',
      ' ',
      '30s',
      '0s',
      '0.0ms',
      '-5s',
      '+5s',
      ' 30s ',
      '9'.repeat(400) + 's',
    ]
  ) {
    assertEquals(one({ ...peers, save }), [
      `presence saves "${save}" — say a nonempty query such as !position | .updated.at<="30s ago"`,
    ])
  }
  for (
    let comp of [
      { type: 'object' },
      { type: 'object', sync: 'server' },
      { type: 'object', sync: 'none' },
      { ...peers, durable: 'connection' },
      { ...peers, durable: '5s' },
    ]
  ) {
    assertEquals(one({ ...comp, save: '!position | .updated.at<="30s ago"' }), [
      'presence declares save — saving requires sync "peers" and durable "forever"',
    ])
  }
})

test('a pace is how often a value is taken, so what nobody takes has none', () => {
  let one = (comp: PropSchema) => storable(doc({ presence: comp }))
  let peers = { type: 'object', sync: 'peers', durable: 'connection' }
  assertEquals(one({ ...peers, pace: '100ms' }), [])
  assertEquals(one({ type: 'object', pace: '1s' }), [])
  assertEquals(one({ ...peers, pace: 'often' }), [
    'presence is paced "often" — say a duration such as "100ms" or "1s"',
  ])
  assertEquals(one({ type: 'object', sync: 'none', pace: '100ms' }), [
    "presence is paced but syncs to none — a pace is how often a relay or a store takes a writer's value, and nobody takes this one; sync it, or drop the pace",
  ])
})

test('a $defs entry says what it is, or it is no table', () => {
  // The ordinary JSON Schema use of $defs: a subschema something $refs. It
  // declares no properties, so nothing here has anything to say about it.
  assertEquals(storable({ $defs: { unit: { type: 'string' } } }), [])
  // A tool declaration is a tool, checked as a tool, never lowered to a table.
  assertEquals(
    storable({
      $defs: {
        session_list: {
          tool: true,
          noun: 'session',
          verb: 'list',
          description: 'List sessions.',
          input: {},
        },
      },
    }),
    [],
  )
  // And the forgotten marker: properties, no word for what they are.
  assertEquals(
    storable({
      $defs: { recipe: { properties: { serves: { type: 'number' } } } },
    }),
    [
      'recipe has properties but says no "component": true — mark it a ' +
      'component, or it is an ordinary subschema and no table',
    ],
  )
})

test('expire needs a nonempty query and stored rows', () => {
  assertEquals(storable(doc({ item: { expire: '.item' } })), [])
  for (let expire of ['', ' ', '7d']) {
    assert(storable(doc({ item: { expire } })).length)
  }
  assert(storable(doc({ item: { computed: true, expire: '.item' } })).length)
})
