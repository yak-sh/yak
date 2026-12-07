// The schema a vocabulary implies: one identity table, one graveyard, one table
// per component, and the doc view (search indexes belong to @yaks/fts).

import { indexName } from '@yaks/sql/core'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import { graph, identityEid } from '@yaks/graph'
import { loadVocab, type Vocab } from '@yaks/vocab'
import { parse } from '@yaks/query'
import {
  by,
  col,
  compile,
  type Driver,
  eq,
  type Expr,
  fn,
  insert,
  render,
  scan,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql'
import memberDoc from '../member/vocab.json' with { type: 'json' }
import { analyzing, schema, SMALL, tables } from './ddl.ts'
import { open } from './db.ts'
import {
  analyzed,
  columns as cols,
  objects,
  storage,
  type Store,
} from './mod.ts'
import { mem, shop, spy } from './testing.ts'
import { work } from './owe.ts'

let text = (stmts: Stmt[]) => stmts.map((s) => render(s).sql)
let all = text(schema(shop)).join('\n')

// A store holding every table, as one whose every word was written does: a
// component's table is otherwise made by its first write (./raise.ts).
let whole = (d: Driver, vocab: Vocab): Store => {
  let s = storage(d, vocab)
  s.install()
  s.raise()
  return s
}

test('editing a returned table list leaves stored component reads intact', () => {
  let vocab = loadVocab({
    $defs: {
      memo: { component: true, properties: { text: { type: 'string' } } },
    },
  })
  let s = storage(mem(), vocab)
  s.install()
  s.tx((tx) => tx.patch([{ entity: { eid: 'one' }, memo: { text: 'kept' } }]))
  tables(vocab).length = 0
  assertEquals(s.get(['one'])[0].memo, { text: 'kept' })
})

let lookWords = (ref = false) =>
  loadVocab({
    $defs: {
      player: { component: true, properties: {} },
      seen: { component: true, properties: { level: { type: 'string' } } },
      look: {
        component: true,
        properties: {
          player: ref
            ? { type: 'string', ref: 'player', death: 'cascade' }
            : { type: 'string' },
          name: { type: 'string' },
        },
      },
    },
  })

test('a look survives reference upgrades and rollbacks', () => {
  let d = mem(), old = lookWords(), next = lookWords(true)
  let before = storage(d, old)
  before.install()
  graph({ storage: before, vocab: old }).apply([
    { entity: { eid: 'hero' }, player: {}, seen: { level: 'vale' } },
    { entity: { eid: 'face' }, look: { player: 'hero', name: 'Ada' } },
  ])

  let after = storage(d, next)
  after.install()
  assertEquals(after.read('.look.player.seen.level=vale&*'), [{
    entity: { eid: 'face' },
    look: { player: 'hero', name: 'Ada' },
  }])
  let rolled = storage(d, old)
  rolled.install()
  assertEquals(rolled.read('.look.player=hero&*')[0].look, {
    player: 'hero',
    name: 'Ada',
  })
  after.install()
  assertEquals(after.read('.look.player.seen.level=vale&*')[0].look, {
    player: 'hero',
    name: 'Ada',
  })
})

// `tower.design`'s index and the `tower_design` table would share a name.
let towerWords = (design = true) =>
  loadVocab({
    $defs: {
      ...design && {
        tower_design: {
          component: true,
          properties: { name: { type: 'string' } },
        },
      },
      tower: {
        component: true,
        properties: {
          design: { type: 'string', ref: 'entity', death: 'keep' },
        },
      },
    },
  })

// Each schema history owns its installed and seeded database. The timed
// subject is reading through the index beside the colliding component table.
for (let design of [true, false]) {
  let d = open(':memory:')
  let before = storage(d, towerWords(design))
  before.install()
  before.tx((tx) =>
    tx.patch([{ entity: { eid: 't' }, tower: { design: 'd' } }])
  )
  let s = storage(d, towerWords())
  s.install()
  s.tx((tx) =>
    tx.patch([{ entity: { eid: 'd' }, tower_design: { name: 'x' } }])
  )
  test(
    design
      ? 'an index reads where its name is a component table'
      : 'an index reads when a component takes its former name',
    () => {
      assertEquals(s.read('.tower.design=d').map((b) => b.entity.eid), ['t'])
    },
  )
  test(
    design
      ? 'a component reads beside a colliding index name'
      : 'a component reads after taking an index name',
    () => {
      try {
        assertEquals(s.read('.tower_design').map((b) => b.entity.eid), ['d'])
      } finally {
        d.close()
      }
    },
  )
}

test('a changed identity retires its old unique index', () => {
  let shape = (identity: string[]) =>
    loadVocab({
      $defs: {
        build: {
          component: true,
          type: 'object',
          identity,
          properties: {
            builder: { type: 'string' },
            match: { type: 'string' },
            variant: { type: 'string' },
          },
        },
      },
    })
  let d = mem()
  let old = shape(['builder', 'variant'])
  let before = storage(d, old)
  before.install()
  graph({ storage: before, vocab: old }).apply([{
    entity: { eid: identityEid('build', ['b', 'main']) },
    build: { builder: 'b', variant: 'main' },
  }])
  d.query({
    t: 'create index',
    name: 'build_lookup',
    on: 'build',
    cols: [col('builder')],
  })

  let next = shape(['builder', 'match', 'variant'])
  let after = storage(d, next)
  after.install()
  graph({ storage: after, vocab: next }).apply([
    {
      entity: { eid: identityEid('build', ['b', '["a"]', 'main']) },
      build: { builder: 'b', match: '["a"]', variant: 'main' },
    },
    {
      entity: { eid: identityEid('build', ['b', '["c"]', 'main']) },
      build: { builder: 'b', match: '["c"]', variant: 'main' },
    },
  ])
  assertEquals(after.read('.build&*').length, 3)
  let names = objects(d, { type: 'index' }).map((i) => i.name)
  assert(!names.includes('build_builder_variant'))
  assert(names.includes('build_builder_match_variant'))
  assert(names.includes('build_lookup'))
})

test('a changed constraint replaces the index with the same name', () => {
  let words = (unique: boolean) =>
    loadVocab({
      $defs: {
        label: {
          component: true,
          type: 'object',
          properties: {
            name: {
              type: 'string',
              ...unique ? { unique: true } : { index: true },
            },
            alias: { type: 'string', index: true },
          },
        },
      },
    })
  let d = mem(), old = words(false)
  let before = storage(d, old)
  before.install()
  graph({ storage: before, vocab: old }).apply([{
    entity: { eid: 'one' },
    label: { name: 'north', alias: 'compass' },
  }])
  let next = words(true), after = storage(d, next)
  after.install()
  let index = d.query({ t: 'pragma', name: 'index_list', arg: 'label' })
    .find((i) => i.name == 'label_name')
  assertEquals(index?.unique, 1)
  assertThrows(() =>
    graph({ storage: after, vocab: next }).apply([{
      entity: { eid: 'two' },
      label: { name: 'north' },
    }])
  )
  graph({ storage: after, vocab: next }).apply([{
    entity: { eid: 'south' },
    label: { name: 'south', alias: 'compass' },
  }])
  let rolled = storage(d, old)
  rolled.install()
  graph({ storage: rolled, vocab: old }).apply([{
    entity: { eid: 'two' },
    label: { name: 'north', alias: 'compass' },
  }])
  assertEquals(rolled.read('.label.name=north').length, 2)
})

test('an orphan scalar eid refuses conversion and keeps its bytes', () => {
  let d = mem(), old = lookWords(), next = lookWords(true)
  let before = storage(d, old)
  before.install()
  graph({ storage: before, vocab: old }).apply([{
    entity: { eid: 'face' },
    look: { player: 'missing', name: 'Ada' },
  }])
  let errors: Error[] = []
  storage(d, next, { report: (e) => errors.push(e) }).install()
  assertEquals(errors.map((e) => e.message.split(' Set ')[0]), [
    'look keeps its old shape: look.player names an entity now, and face ' +
    'holds "missing", which names none.',
  ])
  assertEquals(before.read('.look&*'), [{
    entity: { eid: 'face' },
    look: { player: 'missing', name: 'Ada' },
  }])
})

test('the shop vocabulary loads with its kinds and death words', () => {
  assertEquals(shop.all.includes('product'), true)
  assertEquals(shop.deaths('cascade'), [['review', 'product']])
  assertEquals(shop.deaths('detach'), [['product', 'maker']])
  assertEquals(shop.deaths('release'), [['bookmark', 'of']])
})

test('the spine and the graveyard are always present', () => {
  assert(all.includes('create table if not exists "entity" ('), all)
  assert(all.includes('create table if not exists "tombstone"'), all)
})

test('every component gets a table keyed by an entity owner', () => {
  for (let comp of ['doc', 'product', 'review', 'bookmark']) {
    assert(
      new RegExp(`create table if not exists "${comp}" \\(`).test(all),
      `${comp} table missing`,
    )
  }
  // The spine component is the identity table, not a component table.
  assert(!all.includes('"entity" ("entity" integer'), all)
})

test('a reference column stores an integer with a foreign key', () => {
  // product.maker is a reference — an integer id pointing at the spine.
  assert(all.includes('"maker" integer references "entity"("id")'), all)
})

test('a boolean column takes integer affinity, a text column text', () => {
  assert(/"available" integer/.test(all), all)
  assert(/"title" text/.test(all), all)
  assert(/"price" real/.test(all), all)
})

test('a doc vocabulary gets a read view but no implicit search index', () => {
  assert(all.includes('create view if not exists "doc_value"'), all)
  assert(!all.includes('fts5'), all)
  assert(!all.includes('create trigger if not exists "doc'), all)
})

test('a resolved doc column is read as text by the view', () => {
  let words = (stored: Expr) =>
    sub(select({
      cols: [col('words')],
      from: table('stash'),
      where: eq(col('k'), stored),
    }))
  let resolved = text(schema(shop, {
    'doc.body': { tag: 'text', expr: words, text: words },
  })).join('\n')
  assert(resolved.includes(`"k" = "body") as "body"`), resolved)
  // The view still publishes every stored column for whole-document reads.
  for (let col of ['"entity"', '"title" as "title"', 'as "body"']) {
    assert(resolved.includes(col), col)
  }
})

test('a store reopened with other read overrides raises its view again', () => {
  let d = mem()
  let view = () =>
    String(objects(d, { type: 'view', name: 'doc_value' })[0].sql)
  whole(d, shop)
  assert(!view().includes('upper'), view())
  let loud = (stored: Expr) => fn('upper', stored)
  let derived = { 'doc.body': { tag: 'text', expr: loud, text: loud } } as const
  storage(d, shop, { derived }).install()
  assert(view().includes('upper'), view())
})

test('the statements list in dependency order — spine first', () => {
  let stmts = text(schema(shop))
  assertEquals(stmts[0].includes('create table if not exists "entity" ('), true)
})

test('a property marked unique gets a unique index named after it', () => {
  assert(
    all.includes(
      'create unique index if not exists "product_sku" on "product" ("sku")',
    ),
    all,
  )
})

test('a component declares its composite unique and its index', () => {
  assert(
    all.includes(
      'create unique index if not exists "shelf_aisle_slot" ' +
        'on "shelf" ("aisle", "slot")',
    ),
    all,
  )
  assert(
    all.includes(
      'create index if not exists "shelf_aisle_height" ' +
        'on "shelf" ("aisle", "height")',
    ),
    all,
  )
})

test('an index comes after the table it covers', () => {
  let stmts = text(schema(shop))
  let table = stmts.findIndex((s) => s.includes('exists "shelf"'))
  let index = stmts.findIndex((s) => s.includes('shelf_aisle_slot'))
  assert(table >= 0 && index > table, `${table} ${index}`)
})

// A vocabulary that grew: `create table if not exists` is silent about a table
// that is already there, so a property added to a word has to arrive by
// `alter table` or every read naming it fails at the engine.
test('a property a component grew is added to the live table', () => {
  let spine = {
    component: true,
    type: 'object',
    wire: false,
    properties: {},
  } as const
  let text = { type: 'string' } as const
  let d = mem()
  let was = loadVocab({
    $defs: {
      entity: spine,
      book: {
        component: true,
        type: 'object',
        properties: { title: text },
      },
    },
  })
  let now = loadVocab({
    $defs: {
      entity: spine,
      book: {
        component: true,
        type: 'object',
        properties: {
          title: text,
          isbn: text,
          of: { type: 'string', ref: 'entity', death: 'detach' },
        },
      },
    },
  })
  whole(d, was)
  assertEquals(cols(d, 'book'), ['entity', 'title'])
  // The grown vocabulary over the same database: the two new columns arrive,
  // the reference carrying its foreign key, and nothing already there moves.
  let grew = storage(d, now)
  grew.install()
  assertEquals(cols(d, 'book'), ['entity', 'title', 'isbn', 'of'])
  assertEquals(
    objects(d, { type: 'index', name: 'book_of' }).map((o) => o.name),
    ['book_of'],
  )
  // And a wake under a vocabulary the tables already match adds nothing.
  assertEquals(grew.grown(), [])
})

test('reference indexes are installed on new and existing member stores', () => {
  let vocab = loadVocab(memberDoc)
  for (let existing of [false, true]) {
    let d = mem()
    let s = storage(d, vocab)
    s.install()
    s.raise()
    if (existing) {
      // A database created before references were indexed by default.
      for (
        let [comp, prop] of [
          ['member', 'space'],
          ['member', 'person'],
          ['grant', 'app'],
          ['grant', 'person'],
        ]
      ) {
        d.query({
          t: 'drop',
          kind: 'index',
          name: indexName(vocab, comp, [prop]),
        })
      }
    }
    s.tx((tx) =>
      tx.patch([
        { entity: { eid: 'person' } },
        { entity: { eid: 'space' } },
        { entity: { eid: 'app' } },
        {
          entity: { eid: 'seat' },
          member: { person: 'person', space: 'space' },
        },
        {
          entity: { eid: 'permission' },
          grant: { person: 'person', app: 'app' },
        },
      ])
    )
    // Reopening installs missing indexes additively; repeated installs are safe.
    s = storage(d, vocab)
    s.install()
    s.install()
    for (
      let [comp, prop, value, expected] of [
        ['member', 'person', 'person', 'seat'],
        ['member', 'space', 'space', 'seat'],
        ['grant', 'person', 'person', 'permission'],
        ['grant', 'app', 'app', 'permission'],
      ]
    ) {
      let query = `.${comp}.${prop}=${value}`
      let plan = d.query({
        t: 'explain query plan',
        of: compile(parse(query), vocab),
      }).map((r) => String(r.detail)).join('\n')
      assert(
        /SEARCH/.test(plan) && plan.includes(indexName(vocab, comp, [prop])),
        plan,
      )
      assertEquals(s.read(query).map((b) => b.entity.eid), [expected])
      assertEquals(
        s.read(`.${comp}.${prop}=missing`).map((b) => b.entity.eid),
        [],
      )
      assertEquals(
        s.read(`${query},missing`).map((b) => b.entity.eid),
        [expected],
      )
    }
  }
})

// What the vocabulary can say about a table beyond its columns' types, with
// native JSON Schema where it has a word: `required` is NOT NULL, `default` is
// the row's fallback (the clock written `{now: true}`), `enum` is a check,
// `integer` keeps its affinity, and a composite may be partial.
let strict = loadVocab({
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: {},
    },
    created: {
      component: true,
      type: 'object',
      required: ['at'],
      properties: {
        at: { type: 'string', format: 'date-time', default: { now: true } },
        by: { type: 'string', ref: 'entity', death: 'keep' },
      },
    },
    repo: {
      component: true,
      type: 'object',
      required: ['base', 'push'],
      properties: {
        base: { type: 'string', default: 'main' },
        push: { type: 'boolean', default: false },
        seq: { type: 'integer' },
        state: {
          type: 'string',
          enum: ['stopped', 'running'],
          aliases: { on: 'running' },
        },
      },
    },
    output: {
      component: true,
      type: 'object',
      unique: [{ props: ['key'], present: ['key'] }],
      properties: { key: { type: 'string' }, source: { type: 'integer' } },
    },
  },
})

test('the engine holds what the vocabulary said', () => {
  let d = mem()
  whole(d, strict)
  d.query(insert('entity', { id: 1, eid: 'a' }, { id: 2, eid: 'b' }, {
    id: 3,
    eid: 'c',
  }))
  // A default fills what the writer omitted; the clock stamps an instant.
  d.query(insert('created', { entity: 1 }))
  d.query(insert('repo', { entity: 1 }))
  let [row] = scan(d, 'repo', by({ entity: 1 }), ['base', 'push'])
  assertEquals(row, { base: 'main', push: 0 })
  let [at] = scan(d, 'created', by({ entity: 1 }), ['at'])
  assert(/^\d{4}-\d\d-\d\dT.*Z$/.test(String(at.at)), String(at.at))
  // NOT NULL and CHECK refuse at the engine.
  assertThrows(() => d.query(insert('created', { entity: 2, at: null })))
  assertThrows(() => d.query(insert('repo', { entity: 2, state: 'flying' })))
  d.query(insert('repo', { entity: 2, state: 'on' }))
  // A partial unique lets keyless rows be many and keyed rows be one.
  d.query(insert('output', { entity: 1 }, { entity: 2 }))
  d.query(insert('output', { entity: 3, key: 'k' }))
  assertThrows(() =>
    d.query({
      t: 'update',
      table: 'output',
      set: { key: val('k') },
      where: by({ entity: 2 }),
    })
  )
})

test('a grown column keeps a literal default, takes the clock only ahead', () => {
  let d = mem()
  let was = loadVocab({
    $defs: {
      entity: {
        component: true,
        type: 'object',
        wire: false,
        properties: {},
      },
      created: {
        component: true,
        type: 'object',
        properties: {},
      },
      repo: {
        component: true,
        type: 'object',
        properties: {},
      },
    },
  })
  whole(d, was)
  d.query(insert('entity', { id: 1, eid: 'a' }))
  d.query(insert('repo', { entity: 1 }))
  d.query(insert('created', { entity: 1 }))
  let grew = storage(d, strict)
  let stmts = text(grew.grown())
  // A NOT NULL with a literal default is added as such (the literal fills the
  // rows already there); the clock is not a constant SQLite can add, so that
  // column arrives nullable and unstamped for the rows already written.
  assert(
    stmts.includes(
      `alter table "repo" add column "base" text not null default 'main'`,
    ),
    stmts.join('\n'),
  )
  assert(
    stmts.includes(`alter table "created" add column "at" text`),
    stmts.join('\n'),
  )
  grew.install()
  assertEquals(scan(d, 'repo', undefined, ['base']), [{ base: 'main' }])
  assertEquals(scan(d, 'created', undefined, ['at']), [{ at: null }])
})

test('refitting preserves undeclared columns, empty or populated', () => {
  let d = mem()
  whole(d, shop)
  d.query(insert('entity', { id: 1, eid: 'm' }, { id: 2, eid: 'p' }))
  d.query(insert('product', { entity: 2, maker: 1 }))
  d.query({
    t: 'alter table',
    table: 'product',
    add: { name: 'old', type: 'text' },
  })
  d.query({
    t: 'alter table',
    table: 'product',
    add: { name: 'used', type: 'text' },
  })
  d.query({ t: 'update', table: 'product', set: { used: val('kept') } })
  storage(d, shop).install()
  assertEquals(cols(d, 'product').includes('old'), true)
  assertEquals(cols(d, 'product').includes('used'), true)
  assertEquals(scan(d, 'product', undefined, ['used']), [{ used: 'kept' }])
  storage(d, shop).install()
  assertEquals(cols(d, 'product').includes('used'), true)
})

// A pet whose properties are `said`, of which `required` must be given.
let pets = (said: string[], required = said) =>
  loadVocab({
    $defs: {
      entity: { component: true, type: 'object', wire: false, properties: {} },
      pet: {
        component: true,
        type: 'object',
        properties: Object.fromEntries(
          said.map((p) => [p, { type: 'string' }]),
        ),
        required,
      },
    },
  })

test('a property no longer required clears without automatic column deletion', () => {
  let d = mem()
  let s = storage(d, pets(['name', 'sound']))
  s.install()
  let rex = (pet: Record<string, unknown>) =>
    s.tx((tx) => tx.patch([{ entity: { eid: 'rex' }, pet }]))
  rex({ name: 'Rex', sound: 'woof' })
  // kept for the value it holds, as a deploy keeps a word it stopped naming
  s = storage(d, pets(['name', 'sound'], ['name']))
  s.install()
  rex({ sound: null })
  // and forgotten once it holds nothing
  s = storage(d, pets(['name']))
  s.install()
  assertEquals(cols(d, 'pet').includes('sound'), true)
  assertEquals(s.read('.pet').map((b) => b.pet), [{ name: 'Rex' }])
})

test('a required column its vocabulary forgot while full can be cleared', () => {
  let d = mem()
  whole(d, pets(['name', 'sound']))
  d.query(insert('entity', { id: 1, eid: 'rex' }))
  d.query(insert('pet', { entity: 1, name: 'Rex', sound: 'woof' }))
  storage(d, pets(['name'])).install()
  d.query({ t: 'update', table: 'pet', set: { sound: val(null) } })
  assertEquals(scan(d, 'pet', undefined, ['sound']), [{ sound: null }])
})

test('a death word that moved rebuilds its table without the key', () => {
  let d = mem()
  whole(d, shop)
  d.query(insert('entity', { id: 1, eid: 'm' }, { id: 2, eid: 'p' }))
  d.query(insert('product', { entity: 2, maker: 1 }))
  // A column the vocabulary has since forgotten still holds its rows.
  d.query({
    t: 'alter table',
    table: 'product',
    add: { name: 'colour', type: 'text' },
  })
  d.query({ t: 'update', table: 'product', set: { colour: val('red') } })
  let kept = loadVocab({
    $defs: {
      ...(shop.docs[0].$defs as Record<string, never>),
      product: {
        component: true,
        ...(shop.docs[0].$defs!.product as Record<string, never>),
        properties: {
          ...(shop.docs[0].$defs!.product.properties as Record<string, never>),
          // the maker outlives the product's memory of it
          maker: { type: 'string', ref: 'entity', death: 'keep' },
        },
      },
    },
  })
  let keys = () =>
    d.query({ t: 'pragma', name: 'foreign_key_list', arg: 'product' })
      .map((r) => r.from).sort()
  assertEquals(keys(), ['entity', 'maker'])
  storage(d, kept).install()
  assertEquals(keys(), ['entity'])
  assertEquals(scan(d, 'product', undefined, ['maker', 'colour']), [
    { maker: 1, colour: 'red' },
  ])
  // and the maker can go without taking the record of it
  d.query({ t: 'delete', from: 'entity', where: by({ id: 1 }) })
  assertEquals(scan(d, 'product', undefined, ['maker']), [{ maker: 1 }])
})

// A connection the way workerd keeps one: once a unit has run, its
// transaction stays open and SQLite ignores `foreign_keys`, so an `on` said
// after a rebuild would leave the keys off.
test('a table its install rebuilt still refuses a dangling reference', () => {
  let d = mem()
  whole(d, shop)
  let query = d.query, held = false
  let workerd: Driver = {
    ...d,
    query: (q) => {
      if (q.t == 'pragma' && q.name == 'foreign_keys' && q.value && held) {
        return []
      }
      held ||= q.t == 'savepoint' || q.t == 'begin'
      return query(q)
    },
  }
  let kept = loadVocab({
    $defs: {
      ...(shop.docs[0].$defs as Record<string, never>),
      product: {
        component: true,
        ...(shop.docs[0].$defs!.product as Record<string, never>),
        properties: {
          ...(shop.docs[0].$defs!.product.properties as Record<string, never>),
          maker: { type: 'string', ref: 'entity', death: 'keep' },
        },
      },
    },
  })
  storage(workerd, kept).install()
  assertEquals(d.query({ t: 'pragma', name: 'foreign_keys' }), [{
    foreign_keys: 1,
  }])
  assertThrows(
    () => d.query(insert('product', { entity: 9 })),
    Error,
    'FOREIGN KEY',
  )
})

// A creature, its kind declared as `kind` says: a list of kinds, or any word.
let creatures = (kind: Record<string, unknown>) =>
  loadVocab({
    $defs: {
      entity: { component: true, type: 'object', wire: false, properties: {} },
      creature: {
        component: true,
        type: 'object',
        properties: { kind: { type: 'string', ...kind } },
      },
    },
  })

// The same file, opened under each vocabulary in turn as a later boot opens it,
// with a creature of each kind in `born` written as it stands.
let life = (...ages: [Record<string, unknown>, string[]][]) => {
  let d = mem()
  let said: Error[] = []
  let s = ages.map(([kind, born]) => {
    let s = storage(d, creatures(kind), { report: (e) => void said.push(e) })
    s.install()
    for (let k of born) {
      s.tx((tx) => tx.patch([{ entity: { eid: k }, creature: { kind: k } }]))
    }
    return s
  }).at(-1)!
  let kinds = s.read('.creature')
    .map((b) => (b.creature as Record<string, unknown>).kind).sort()
  return { d, s, said, kinds }
}

test('a table takes the kinds its vocabulary grew or stopped listing', () => {
  let two = { enum: ['fox', 'owl'] }
  for (let later of [{ enum: ['fox', 'owl', 'hen'] }, {}]) {
    let { kinds, said } = life([two, ['fox']], [later, ['hen']])
    assertEquals(kinds, ['fox', 'hen'])
    assertEquals(said, [])
  }
})

test('a narrowed list refuses the kind it dropped', () => {
  let { s, kinds } = life(
    [{ enum: ['fox', 'owl'] }, ['fox']],
    [{ enum: ['fox'] }, []],
  )
  assertEquals(kinds, ['fox'])
  let owl = [{ entity: { eid: 'owl' }, creature: { kind: 'owl' } }]
  assertThrows(() => s.tx((tx) => tx.patch(owl)), Error, 'CHECK')
})

test('rows a narrowed list would refuse keep their table as it stood', () => {
  let { d, s, kinds, said } = life(
    [{ enum: ['fox', 'owl'] }, ['fox', 'owl']],
    [{ enum: ['fox'] }, []],
  )
  assertEquals(kinds, ['fox', 'owl'])
  assertEquals(said.length, 1)
  assert(said[0].message.startsWith('creature keeps its old shape'))
  // and the table it kept is whole: its rows, its check, and nothing beside it
  let owl = [{ entity: { eid: 'o2' }, creature: { kind: 'owl' } }]
  s.tx((tx) => tx.patch(owl))
  assertEquals(objects(d, { name: 'creature__refit' }), [])
})

test('a table kept for its rows fits on the open after they move', () => {
  let { d } = life(
    [{ enum: ['fox', 'owl'] }, ['fox', 'owl']],
    [{ enum: ['fox'] }, []],
  )
  d.query({ t: 'update', table: 'creature', set: { kind: val('fox') } })
  let s = storage(d, creatures({ enum: ['fox'] }))
  s.install()
  let owl = [{ entity: { eid: 'o2' }, creature: { kind: 'owl' } }]
  assertThrows(() => s.tx((tx) => tx.patch(owl)), Error, 'CHECK')
})

test('a file owes the sizes its planner reads it by, and its upkeep finds them', () => {
  let path = Deno.makeTempFileSync({ suffix: '.sqlite' })
  let d = open(path)
  try {
    whole(d, shop)
    let ids = Array.from({ length: SMALL }, (_, i) => i + 1)
    d.query(insert('entity', ...ids.map((id) => ({ id, eid: `e${id}` }))))
    d.query(insert('product', { entity: 1, sku: 'x' }, { entity: 2, sku: 'y' }))
    // Installation owes the analysis, holding the write lock for none of it;
    // a read never analyzes tables to discover them.
    storage(d, shop).install()
    assertEquals(objects(d, { name: 'sqlite_stat1' }), [])
    while (work(d));
    // The first word of a `stat` is the table's row count, whether the row is
    // an index's or the table's own. One of fewer than SMALL rows has none.
    let rows = (t: string) =>
      scan(d, 'sqlite_stat1', by({ tbl: t }), ['stat']).map((r) =>
        String(r.stat).split(' ')[0]
      )[0]
    assertEquals(rows('entity'), String(SMALL))
    assertEquals(rows('product'), undefined)
  } finally {
    d.close()
    Deno.removeSync(path)
  }
})

test('a store that is not a file is left unmeasured', () => {
  let said: string[] = []
  storage(spy(mem(), (sql) => void said.push(sql)), shop).install()
  assertEquals(
    said.filter((s) => /analysis_limit|optimize|analyze/.test(s)),
    [],
  )
})

// A long-lived new worker and an older CLI open the same file. The CLI must
// neither delete the worker's empty new column nor install during a read.
test('opening an older vocabulary preserves newer empty columns', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-schema-peer-' })
  let old = open(`${dir}/graph.db`), newer = open(`${dir}/graph.db`)
  try {
    let prior = pets(['name'], [])
    let next = pets(['name', 'sound'], [])
    let a = storage(old, prior)
    a.install()
    a.tx((tx) => tx.patch([{ entity: { eid: 'rex' }, pet: { name: 'Rex' } }]))
    let b = storage(newer, next)
    b.install()
    assertEquals(b.get(['rex'])[0].pet, { name: 'Rex' })
    storage(old, prior).install()
    assertEquals(b.get(['rex'])[0].pet, { name: 'Rex' })
    b.tx((tx) => tx.patch([{ entity: { eid: 'rex' }, pet: { sound: 'woof' } }]))
    assertEquals(b.get(['rex'])[0].pet, { name: 'Rex', sound: 'woof' })
  } finally {
    old.close()
    newer.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

// A peer grows the column precisely when this installer acquires its lock.
test('install inspects columns after acquiring the write lock', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-schema-lock-' })
  let a = open(`${dir}/graph.db`), b = open(`${dir}/graph.db`)
  try {
    storage(a, pets(['name'], [])).install()
    let next = pets(['name', 'sound'], [])
    let waited = false
    let peer = storage(b, next)
    let waiting = storage({
      ...a,
      query: (stmt) => {
        if (stmt.t == 'begin' && stmt.mode == 'immediate' && !waited) {
          waited = true
          peer.install()
        }
        return a.query(stmt)
      },
    }, next)
    waiting.install()
    assertEquals(waited, true)
    waiting.tx((tx) =>
      tx.patch([
        { entity: { eid: 'rex' }, pet: { name: 'Rex', sound: 'woof' } },
      ])
    )
    assertEquals(peer.get(['rex'])[0].pet, { name: 'Rex', sound: 'woof' })
  } finally {
    a.close()
    b.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

// A long-lived process and the commands started after a land that added a
// component: each reads on, neither installs over the other again, and one
// more opening finds its objects in place and changes nothing.
test('two vocabularies open on one file leave its schema at rest', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-schema-rest-' })
  let a = open(`${dir}/graph.db`), b = open(`${dir}/graph.db`)
  let c = open(`${dir}/graph.db`)
  let words = (...more: string[]) =>
    loadVocab({
      $defs: Object.fromEntries([
        ['entity', { component: true, wire: false, properties: {} }],
        ['doc', { component: true, properties: { title: { type: 'string' } } }],
        ...more.map((c) => [c, { component: true, properties: {} }]),
      ]),
    })
  let version = () =>
    a.query({ t: 'pragma', name: 'schema_version' })[0].schema_version
  try {
    let older = storage(a, words()), newer = storage(b, words('refusal'))
    older.install()
    newer.install()
    older.get(['x'])
    newer.get(['x'])
    older.get(['x'])
    let was = version()
    for (let i = 0; i < 3; i++) {
      newer.get(['x'])
      older.get(['x'])
    }
    storage(c, words()).get(['x'])
    assertEquals(version(), was)
  } finally {
    a.close()
    b.close()
    c.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a read never repairs an index, even after a writer releases its lock', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-schema-read-' })
  let a = open(`${dir}/graph.db`), b = open(`${dir}/graph.db`)
  let sku = () => objects(a, { type: 'index', name: 'product_sku' }).length
  try {
    let s = storage(a, shop)
    s.install()
    s.raise()
    a.query({ t: 'pragma', name: 'busy_timeout', value: 0 })
    s.get(['x'])
    b.query({ t: 'drop', kind: 'index', name: 'product_sku' })
    b.query({ t: 'begin', mode: 'immediate' })
    assertEquals(s.get(['x']), [])
    assertEquals(sku(), 0)
    b.query({ t: 'rollback' })
    s.get(['x'])
    assertEquals(sku(), 0)
    s.install()
    assertEquals(sku(), 1)
  } finally {
    a.close()
    b.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

test('explicit installation repairs a column; reading does not', () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-schema-repair-' })
  let a = open(`${dir}/graph.db`), b = open(`${dir}/graph.db`)
  try {
    let s = storage(a, pets(['name', 'sound'], []))
    s.install()
    s.tx((tx) => tx.patch([{ entity: { eid: 'rex' }, pet: { name: 'Rex' } }]))
    b.query({ t: 'alter table', table: 'pet', drop: 'sound' })
    assertEquals(s.get(['rex'])[0].pet, { name: 'Rex' })
    assertEquals(cols(a, 'pet').includes('sound'), false)
    s.install()
    assertEquals(s.get(['rex'])[0].pet, { name: 'Rex' })
  } finally {
    a.close()
    b.close()
    Deno.removeSync(dir, { recursive: true })
  }
})

// A receipt names tables by name, and one may be dropped before the next
// installation reads it: the journal an app store stopped keeping (T-131164).
test('statistics forget a table remembered empty once it is dropped', () => {
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  d.query({
    t: 'create table',
    name: 'kept',
    cols: [{ name: 'id', type: 'integer', pk: true }],
  })
  let previous = { bytes: 1, empty: ['kept', 'gone'], owed: [] }
  assertEquals(analyzed(d, previous, true), {
    bytes: 1,
    empty: ['kept'],
    owed: [],
  })
  assertEquals(analyzed(d, { ...previous, empty: ['kept'] }, true), undefined)
})

// SQLite probes a table its statistics say holds one row by scanning it, so
// one that grew since is owed an analysis, the store's bytes aside, though no
// receipt names it: a copy's far end analyzes every table it fills (bug
// b5285b5d).
test('statistics owe a table analyzed at one row once it holds more', () => {
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  for (let [name, rows] of [['one', 1], ['grew', 3], ['many', 3]] as const) {
    d.query({
      t: 'create table',
      name,
      cols: [{ name: 'id', type: 'integer', pk: true }],
    })
    for (let id = 1; id <= rows; id++) d.query(insert(name, { id }))
  }
  d.query({ t: 'analyze' })
  d.query({
    t: 'update',
    table: 'sqlite_stat1',
    set: { stat: val('1') },
    where: eq(col('tbl'), val('grew')),
  })
  let previous = { bytes: 1, empty: [], owed: [] }
  assertEquals(analyzed(d, previous, true), { ...previous, owed: ['grew'] })
  d.query(insert('one', { id: 2 }))
  assertEquals(analyzed(d, { ...previous, owed: ['grew'] }, true), {
    ...previous,
    owed: ['grew', 'one'],
  })
  // A receipt kept with the list this read replaced is written anew.
  let kept = { ...previous, owed: ['grew', 'one'] }
  assertEquals(analyzed(d, kept, true), undefined)
  assertEquals(analyzed(d, { ...kept, few: [] } as typeof kept, true), kept)
})

// In a wide join SQLite scans a table whose statistics say it holds two or
// three rows too (bug 16830a75), so each said to hold fewer than SMALL is owed
// an analysis once it holds twice as many; a larger statistic is not probed.
test('statistics owe a table analyzed at a few rows once it doubles', () => {
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  // Each table's rows when analyzed, and now.
  let rows = { short: [3, 5], doubled: [3, 6], big: [SMALL, 999] }
  let fill = (name: string, from: number, to: number) => {
    for (let id = from + 1; id <= to; id++) d.query(insert(name, { id }))
  }
  for (let [name, [at]] of Object.entries(rows)) {
    d.query({
      t: 'create table',
      name,
      cols: [{ name: 'id', type: 'integer', pk: true }],
    })
    fill(name, 0, at)
  }
  d.query({ t: 'analyze' })
  for (let [name, [at, now]] of Object.entries(rows)) fill(name, at, now)
  let previous = { bytes: 1, empty: [], owed: [] }
  assertEquals(analyzed(d, previous, true), { ...previous, owed: ['doubled'] })
  assertEquals(analyzed(d, previous), { ...previous, owed: ['doubled'] })
})

// So an analysis never writes one: a table of fewer than SMALL rows is left
// unanalyzed, remembered as empty, and owed once it holds that many. A store
// analyzed as it was made, `entity` at two rows, scanned it for every row it
// joined by key once it held 660 (bug 79a23127).
test('statistics are never taken of a table holding fewer than SMALL rows', () => {
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  d.query({
    t: 'create table',
    name: 'few',
    cols: [{ name: 'id', type: 'integer', pk: true }],
  })
  let held = 0
  let fill = (to: number) => {
    while (held < to) d.query(insert('few', { id: ++held }))
  }
  let stat = () =>
    d.query({ t: 'pragma', name: 'table_list', arg: 'sqlite_stat1' }).length
      ? scan(d, 'sqlite_stat1', undefined, ['tbl', 'stat'])
      : []
  let owed = { bytes: 1, empty: [], owed: ['few'] }
  let empty = { ...owed, empty: ['few'], owed: [] }
  for (let rows of [1, 2, SMALL - 1]) {
    fill(rows)
    assertEquals(analyzing(d, owed, 1), empty, `${rows} rows`)
    assertEquals(stat(), [], `${rows} rows`)
    assertEquals(analyzed(d, empty, true), undefined, `${rows} rows`)
  }
  fill(SMALL)
  assertEquals(analyzed(d, empty, true), owed)
  assertEquals(analyzing(d, owed, 1), { ...owed, owed: [] })
  assertEquals(stat(), [{ tbl: 'few', stat: String(SMALL) }])
})

// A Durable Object may not delete a statistic, so one that stands, written
// before this rule, is replaced by an analysis however few rows its table
// holds, or a statistic of two rows would stand for four.
test('a table whose statistics stand is analyzed again under SMALL rows', () => {
  let d = Object.assign(mem(), { statistics: { bytes: () => 1 } })
  d.query({
    t: 'create table',
    name: 'few',
    cols: [{ name: 'id', type: 'integer', pk: true }],
  })
  d.query(insert('few', { id: 1 }, { id: 2 }))
  d.query({ t: 'analyze' })
  d.query(insert('few', { id: 3 }, { id: 4 }))
  let owed = { bytes: 1, empty: [], owed: ['few'] }
  assertEquals(analyzing(d, owed, 1), { ...owed, owed: [] })
  assertEquals(scan(d, 'sqlite_stat1', undefined, ['tbl', 'stat']), [
    { tbl: 'few', stat: '4' },
  ])
})

// A Durable Object's statistics list Cloudflare's own tables, and its
// authorizer refuses any statement naming one, so the decision never probes
// them (bug c95c5a57).
test("statistics never probe the engine's own tables", () => {
  let d = mem()
  for (let name of ['one', '_cf_KV']) {
    d.query({
      t: 'create table',
      name,
      cols: [{ name: 'id', type: 'integer', pk: true }],
    })
    d.query(insert(name, { id: 1 }))
  }
  d.query({ t: 'analyze' })
  let refusing = Object.assign(Object.create(d), {
    statistics: { bytes: () => 1 },
    query: (s: Parameters<typeof d.query>[0]) => {
      if (JSON.stringify(s).includes('_cf_')) throw new Error('SQLITE_AUTH')
      return d.query(s)
    },
  })
  let previous = { bytes: 1, empty: [], owed: [] }
  assertEquals(analyzed(refusing, previous, true), undefined)
  // Nor when a receipt already names one.
  assertEquals(
    analyzed(refusing, { ...previous, empty: ['_cf_KV'] }, true),
    previous,
  )
})
