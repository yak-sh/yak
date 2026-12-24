/// <reference lib="deno.ns" />
// A Store's storage at each wake (migrate.ts), driven through the Store's own
// doors: what the object remembers rewritten into the one shape a deploy takes
// now, a schema that moves re-cut and refilled, and a schema that will not
// stand refused at every door and heard by the tracker.
import { clock, equal, test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import type { Wire } from '@yaks/durable-object'
import { durable } from '../../packages/durable-object/testing.ts'
import {
  at,
  by,
  col,
  fn,
  indexName,
  insert,
  lit,
  scan,
  type Stmt,
} from '@yaks/sql'
import { DIRTY, OWED, TABLE } from '@yaks/embedding'
import {
  bindStorage,
  columns,
  objects as catalogue,
  reclassify,
  storage,
} from '@yaks/sqlite'
import { mem } from '../../packages/sqlite/testing.ts'
import { ddl as journalDdl } from '@yaks/journal'
import type { ServingCopyDoor } from '@yaks/directory/directory-copy'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import { loadVocab } from '@yaks/vocab'
import { documented, respelled, unholed, unworded } from './migrate.ts'
import { passed } from './store-schema.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { ServingCopy } from '@yaks/durable-object/serving-copy'
import { db, keep, slot } from './testing.ts'
import { appWords, storeWords } from './vocab.ts'

// One object's whole state, kept across incarnations: its storage and the
// socket list the runtime holds.
let state = () => {
  let live: Wire[] = []
  return {
    storage: durable(),
    live,
    acceptWebSocket: (ws: Wire) => void live.push(ws),
    getWebSockets: () => live,
  }
}

type State = ReturnType<typeof state>

let APP = 'd0000000-0000-4000-8000-0000000000ab'
let ONE = '10000000-0000-4000-8000-000000000001'
let TWO = '20000000-0000-4000-8000-000000000002'

test('an app deploy turns stored player eids into queryable look references', async () => {
  let ctx = state(), now = newer(ctx, 'ada/vale')
  let words = (ref: boolean) => ({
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
  let deploy = (ref: boolean) =>
    now.door('/vocab', {
      method: 'POST',
      body: JSON.stringify(words(ref)),
    }, APP)
  assertEquals((await deploy(false)).status, 200)
  assertEquals(
    (await now.apply([
      { entity: { eid: ONE }, player: {}, seen: { level: 'vale' } },
      { entity: { eid: TWO }, look: { player: ONE, name: 'Ada' } },
    ], APP)).status,
    200,
  )

  assertEquals((await deploy(true)).status, 200)
  let [look] = await newer(ctx, 'ada/vale').query(
    '.look.player.seen.level=vale&*',
    APP,
  )
  assertEquals(look.look, { player: ONE, name: 'Ada' })

  assertEquals((await deploy(false)).status, 200)
  let [rolled] = await newer(ctx, 'ada/vale').query(
    `.look.player=${ONE}&*`,
    APP,
  )
  assertEquals(rolled.look, { player: ONE, name: 'Ada' })
  assertEquals((await deploy(true)).status, 200)
  let [restored] = await newer(ctx, 'ada/vale').query(
    '.look.player.seen.level=vale&*',
    APP,
  )
  assertEquals(restored.look, { player: ONE, name: 'Ada' })
})

test('a Store retires an old build identity index on its next schema wake', async () => {
  let ctx = state(), app = newer(ctx, 'ada/vale')
  let builder = 'b0000000-0000-4000-8000-000000000001'
  let build = (name: string) => ({
    entity: { eid: crypto.randomUUID() },
    build: { builder, match: `["${name}"]`, variant: 'main' },
  })
  // `build`'s table is made by the first write naming it.
  assertEquals(
    (await app.apply(
      [{ entity: { eid: builder }, builder: {} }, build('a')],
      APP,
    ))
      .status,
    200,
  )
  run(ctx, {
    t: 'create index',
    name: 'build_builder_variant',
    on: 'build',
    cols: [col('builder'), col('variant')],
    unique: true,
  })
  keep(ctx, 'schema', 'older schema')

  let moved = newer(ctx, 'ada/vale')
  await moved.query('.build&*', APP)
  let indexes = catalogue(db(ctx), { type: 'index' }).map((i) => i.name)
  assert(!indexes.includes('build_builder_variant'))
  assertEquals((await moved.apply([build('b')], APP)).status, 200)
  assertEquals((await moved.query('.build&*', APP)).length, 2)
})

// A Store over the object, as a new incarnation, driven through its own doors.
let newer = (ctx: State, name: string, env: Partial<Env> = {}) => {
  let store = new Store(
    ctx as unknown as ConstructorParameters<typeof Store>[0],
    env as never,
  )
  let door = (path: string, init: RequestInit = {}, app?: string) => {
    let req = new Request(`http://store${path}`, init)
    req.headers.set('x-store', name)
    // As the kernel's door (door.ts) sends them: an app and its mode.
    if (app) req.headers.set('x-yak-app', app)
    if (app) req.headers.set('x-yak-access', 'public')
    return store.fetch(req)
  }
  return {
    store,
    door,
    // A write through the kernel's own door, trusted and unsigned.
    apply: (bundles: unknown[], app?: string) =>
      door('/apply', {
        method: 'POST',
        headers: { 'x-yak-kernel': '1' },
        body: JSON.stringify(bundles),
      }, app),
    query: async (line: string, app?: string) => {
      let r = await door(`/query?q=${encodeURIComponent(line)}`, {}, app)
      if (!r.ok) throw new Error(`query refused: ${await r.text()}`)
      return await r.json() as Bundle[]
    },
  }
}

let run = (ctx: State, ...statements: Stmt[]) => {
  let d = db(ctx)
  for (let s of statements) d.query(s)
}

test('a raw writer classifies its changed owner rather than owing a schema census', async () => {
  let ctx = state()
  let before = newer(ctx, PLATFORM_STORE)
  assertEquals(
    (await before.apply([
      { entity: { eid: ONE }, exception: { value: 'report-1' } },
      { entity: { eid: TWO }, doc: { title: 'two' } },
    ])).status,
    200,
  )
  let d = db(ctx)
  let two = Number(scan(d, 'entity', by({ eid: TWO }), ['id'])[0].id)
  // Past every door, as a script or an older Store's own write could.
  ctx.storage.transactionSync(() => {
    run(ctx, insert('exception', { entity: two, value: 'report-2' }))
    reclassify(d, [TWO])
  })
  let reported = async () =>
    (await newer(ctx, PLATFORM_STORE).query('.exception'))
      .map((b) => b.entity.eid).sort()
  assertEquals(await reported(), [ONE, TWO])
  keep(ctx, 'schema', 'older schema')
  assertEquals(await reported(), [ONE, TWO])
})

test('a Store heals vector tables made while their key was named entity', async () => {
  let ctx = state()
  let before = newer(ctx, PLATFORM_STORE)
  assertEquals(
    (await before.apply([{
      entity: { eid: ONE },
      exception: { value: 'report-1' },
    }])).status,
    200,
  )
  let d = db(ctx)
  let id = Number(scan(d, 'entity', by({ eid: ONE }), ['id'])[0].id)
  let tables = [TABLE, DIRTY, OWED]
  run(
    ctx,
    ...tables.map((table): Stmt => ({
      t: 'alter table',
      table,
      rename: { column: 'owner', to: 'entity' },
    })),
    insert(TABLE, {
      entity: id,
      model: 'm',
      hash: 'h',
      vec: new Uint8Array(8),
    }),
  )
  keep(ctx, 'schema', 'older schema')
  await newer(ctx, PLATFORM_STORE).query('.exception')
  for (let t of tables) assert(columns(d, t).includes('owner'), t)
  assertEquals(scan(d, TABLE, undefined, ['owner']), [{ owner: id }])
})

// ---- what the object remembers ---------------------------------------------

// A store that last accepted the short type map remembers it that way. The
// short form is gone from every door, so the slot itself is rewritten as the
// document at the object's next open. The tools slot the same way: a manifest
// accepted while `{{arg}}` was the hole is rewritten with `$arg`.
test(
  'a store holding an old shape is rewritten at its next open',
  async () => {
    let ctx = state()
    await newer(ctx, 'ada/cookbook').query('.doc', APP)
    keep(ctx, 'vocab', '{"recipe":{"title":"text","serves":"number"}}')
    let now = newer(ctx, 'ada/cookbook')
    // The door answers the document, and the app's word reads and writes.
    let said = await (await now.door('/vocab')).json()
    assertEquals(said.$defs.recipe.properties, {
      title: { type: 'string' },
      serves: { type: 'number' },
    })
    let cake = { entity: { eid: ONE }, recipe: { title: 'Cake', serves: 8 } }
    assertEquals((await now.apply([cake], APP)).status, 200)
    assertEquals((await now.query('.recipe.serves=8', APP)).length, 1)
    // And what the object keeps is the document, so nothing reads a short map
    // again — including a later deploy, which would refuse one.
    let held = JSON.parse(slot(ctx, 'vocab') ?? '')
    assertEquals(Object.keys(held), ['$defs'])
    assertEquals(held.$defs.recipe.kind, true)

    keep(
      ctx,
      'tools',
      JSON.stringify({
        serving: {
          description: 'Recipes that serve so many',
          input: { n: 'number' },
          query: '.recipe!&.recipe.serves={{n}}&.doc?',
        },
      }),
    )
    let woke = newer(ctx, 'ada/cookbook')
    let tools = await (await woke.door('/tools')).json()
    // With its clauses in their one spelling (T-39341).
    assertEquals(tools.serving.query, '.recipe&.recipe.serves=$n&?doc')
    // And each argument as the JSON Schema it is now (T-38021).
    assertEquals(tools.serving.input, { n: { type: 'number' } })
    assertEquals(tools.serving.required, ['n'])
  },
)

// The platform keeps learning words, and an app may have declared one first:
// its store wakes with the app's word, its rows read and write, the platform's
// transcript and build words read beside it, and the same manifest redeploys.
test('a word the platform said after the app did stays the app’s', async () => {
  let ctx = state()
  await newer(ctx, 'ada/trip').query('.doc', APP)
  let words = JSON.stringify({
    $defs: {
      cost: {
        properties: { euros: { type: 'number' }, paid: { type: 'boolean' } },
      },
    },
  })
  keep(ctx, 'vocab', words)
  let now = newer(ctx, 'ada/trip')
  let lunch = { entity: { eid: ONE }, cost: { euros: 12, paid: true } }
  let chat = { entity: { eid: TWO }, session: {} }
  let builder = 'b0000000-0000-4000-8000-000000000001'
  let made = {
    entity: { eid: crypto.randomUUID() },
    build: { builder, match: '["a"]', variant: 'main' },
  }
  let wrote = await now.apply(
    [lunch, chat, { entity: { eid: builder }, builder: {} }, made],
    APP,
  )
  assertEquals(wrote.status, 200)
  let [row] = await now.query('.cost.euros=12&*', APP)
  assertEquals(row.cost, { euros: 12, paid: true })
  assertEquals((await now.query('.session&*', APP)).length, 1)
  assertEquals((await now.query('.build&*', APP)).length, 1)
  let deploy = await now.door('/vocab', { method: 'POST', body: words }, APP)
  assertEquals(deploy.status, 200)
})

test('the {{arg}} hole, as the variable it became', () => {
  assertEquals(
    unholed('{"a":{"query":".r.t={{t}}&.r.n={{n_2}}","apply":"{{x}}!"}}'),
    '{"a":{"query":".r.t=$t&.r.n=$n_2","apply":"$x!"}}',
  )
  // Nothing to do: the variable already, `$$`, or braces that hold no name.
  assertEquals(unholed('{"a":{"query":".r.t=$t"}}'), null)
  assertEquals(unholed('{"a":{"query":".r.t=$$5 {{ }} {{T}}"}}'), null)
})

test('each query clause in its one spelling', () => {
  let cases: [string, string | null][] = [
    [`query('.recipe!&.doc?')`, `query('.recipe&?doc')`],
    [`'/query?.art_asset!&.doc?'`, `'/query?.art_asset&?doc'`],
    [`\`.comment.target=\${eid}&.did?\``, `\`.comment.target=\${eid}&?did\``],
    [
      '{"query":".created.by!","q":".guest&.rsvp?"}',
      '{"query":".created.by","q":".guest&?rsvp"}',
    ],
    [`'.edges[requires]!'`, `'.edges[requires]'`],
    // Nothing a query line holds: code, prose, a value, a concatenation.
    [`if (a.done?.x) b.c!`, null],
    [`values.any? &.present?`, null],
    [`'.fobtable.code=' + code + '&.doc'`, null],
    [`'.recipe&?doc'`, null],
  ]
  for (let [text, now] of cases) assertEquals(respelled(text), now, text)
})

test('a tools slot, each argument the JSON Schema it meant', () => {
  assertEquals(
    JSON.parse(
      unworded(JSON.stringify({
        mine: {
          description: 'm',
          input: { n: 'number', at: 'time' },
          query: 'x',
        },
        kind: {
          description: 'k',
          input: { title: 'text', ok: 'bool' },
          optional: ['ok'],
          drop: ['alias'],
          apply: {},
        },
        none: { description: 'n', input: {}, query: 'y' },
      }))!,
    ),
    {
      mine: {
        description: 'm',
        query: 'x',
        input: {
          n: { type: 'number' },
          at: {
            type: 'string',
            description: 'a time, like 2026-09-01 or 2026-09-01T10:00:00Z',
          },
        },
        required: ['n', 'at'],
      },
      kind: {
        description: 'k',
        drop: ['alias'],
        apply: {},
        input: { title: { type: 'string' }, ok: { type: 'boolean' } },
        required: ['title'],
      },
      none: { description: 'n', input: {}, query: 'y' },
    },
  )
  // Nothing to do: schemas already, or nothing a store could parse.
  assertEquals(unworded('{"a":{"input":{"n":{"type":"number"}}}}'), null)
  assertEquals(unworded('{}'), null)
  assertEquals(unworded('not json'), null)
})

test('the short type map, as the document it means', () => {
  assertEquals(
    JSON.parse(documented('{"recipe": {"serves": "number"}}')!),
    {
      $defs: {
        recipe: {
          component: true,
          type: 'object',
          kind: true,
          before: ['doc'],
          properties: { serves: { type: 'number' } },
        },
      },
    },
  )
  // Every word it could spell, and the manifest's one word about itself.
  assertEquals(
    JSON.parse(
      documented(
        '{"t": {"a": "text", "b": "number", "c": "bool", "d": "time", ' +
          '"e": "url"}, "tools": false}',
      )!,
    ).$defs.t.properties,
    {
      a: { type: 'string' },
      b: { type: 'number' },
      c: { type: 'boolean' },
      d: { type: 'string', format: 'date-time' },
      e: { type: 'string', format: 'uri' },
    },
  )
  assertEquals(
    JSON.parse(documented('{"t": {}, "tools": false}')!).tools,
    false,
  )
  // A document whose property says no type says the text it was stored as.
  assertEquals(
    JSON.parse(
      documented(
        '{"$defs": {"r": {"properties": {"a": {"enum": ["x"]}, ' +
          '"b": {"type": "number"}}}, "t": {"tool": true}}, "tools": false}',
      )!,
    ),
    {
      $defs: {
        r: {
          properties: {
            a: { type: 'string', enum: ['x'] },
            b: { type: 'number' },
          },
        },
        t: { tool: true },
      },
      tools: false,
    },
  )
  // Nothing to do: a typed document, an empty slot, or bytes nothing can read.
  assertEquals(documented('{"$defs": {"recipe": {}}}'), null)
  assertEquals(
    documented('{"$defs": {"r": {"properties": {"a": {"type": "string"}}}}}'),
    null,
  )
  assertEquals(documented('{}'), null)
  assertEquals(documented('not json'), null)
})

// ---- the definitions, when the schema moves under them ---------------------

test('a schema that moves re-cuts its definitions and refills', async () => {
  // No old rows here: this is a store already on the packages, whose schema
  // moves — a deploy that grew its vocabulary. `create ... if not exists` says
  // nothing about a trigger or a full-text index that is already standing, so
  // both are dropped and raised again and the index is rebuilt (T-33978).
  let ctx = state()
  let now = newer(ctx, 'ada/cookbook')
  await now.door('/apply', {
    method: 'POST',
    headers: { 'x-yak-kernel': '1' },
    body: JSON.stringify([
      { entity: { eid: ONE }, doc: { title: 'Cake', body: 'three lemons' } },
    ]),
  }, APP)
  assertEquals((await now.query('lemons', APP)).length, 1)

  // The pre-fix definition, put back by hand: a trigger that indexes the column
  // as it is stored, which for a body is its address. A document written under
  // it is findable by its title and not by a word of its prose.
  let d = db(ctx), v = bindStorage(d, appWords().vocab)
  let fts = `${v.stored('doc')}_fts`, trigger = `${fts}_insert`
  let fresh = at('new')
  d.query({ t: 'drop', kind: 'trigger', name: trigger })
  d.query({
    t: 'create trigger',
    name: trigger,
    timing: 'after',
    event: 'insert',
    on: 'doc',
    body: [{
      t: 'insert',
      into: fts,
      cols: ['rowid', v.stored('doc', 'title'), v.stored('doc', 'body')],
      rows: [[
        fresh('entity'),
        ...['title', 'body'].map((c) => fn('coalesce', fresh(c), lit(''))),
      ]],
    }],
  })
  await now.door('/apply', {
    method: 'POST',
    headers: { 'x-yak-kernel': '1' },
    body: JSON.stringify([
      { entity: { eid: TWO }, doc: { title: 'Tart', body: 'four limes' } },
    ]),
  }, APP)
  assertEquals((await now.query('limes', APP)).length, 0)

  // A deploy that adds a word: the stamp moves, so the definitions are dropped
  // and raised again at the current shape, and the index is rebuilt off the
  // content — which resolves a body. Both documents are findable by their prose.
  let grew = await now.door('/vocab', {
    method: 'POST',
    body: JSON.stringify(
      {
        $defs: {
          recipe: {
            component: true,
            properties: { serves: { type: 'number' } },
          },
        },
      },
    ),
  }, APP)
  assertEquals(grew.status, 200)
  assertEquals((await now.query('limes', APP)).length, 1)
  assertEquals((await now.query('lemons', APP)).length, 1)
})

test('a kind the vocabulary stopped listing is written beside the rows it kept', async () => {
  // The table was made when the vocabulary listed kinds, and holds that list
  // as its check; a deploy that lets any word be a kind raises it again.
  let now = newer(state(), 'ada/vale')
  let deploy = (kind: Record<string, unknown>) =>
    now.door('/vocab', {
      method: 'POST',
      body: JSON.stringify({
        $defs: {
          creature: {
            component: true,
            properties: { kind: { type: 'string', ...kind } },
          },
        },
      }),
    }, APP)
  let born = (eid: string, kind: string) =>
    now.apply([{ entity: { eid }, creature: { kind } }], APP)
  assertEquals((await deploy({ enum: ['fox', 'owl'] })).status, 200)
  assertEquals((await born(ONE, 'fox')).status, 200)
  assertEquals((await deploy({})).status, 200)
  assertEquals((await born(TWO, 'hen')).status, 200)
  let kinds = (await now.query('.creature', APP))
    .map((b) => (b.creature as Record<string, unknown>).kind).sort()
  assertEquals(kinds, ['fox', 'hen'])
})

test('a doc_value-backed legacy index upgrades to the composed FTS schema', async () => {
  let ctx = state()
  let now = newer(ctx, 'ada/cookbook')
  let write = (store: ReturnType<typeof newer>, body: string) =>
    store.door('/apply', {
      method: 'POST',
      headers: { 'x-yak-kernel': '1' },
      body: JSON.stringify([
        { entity: { eid: ONE }, doc: { title: 'Cake', body } },
      ]),
    }, APP)
  assertEquals((await write(now, 'three lemons')).status, 200)
  // The retired sqlite DDL read external content through doc_value. Its
  // resolved triggers have the same mirror rule as FTS's, so leave them in
  // place to prove boot replaces the index without losing the stored prose.
  let v = appWords().vocab, doc = v.stored('doc')
  let fts = `${doc}_fts`, text = `${doc}_text`
  run(
    ctx,
    { t: 'drop', kind: 'table', name: fts },
    { t: 'drop', kind: 'view', name: text },
    {
      t: 'create virtual table',
      name: fts,
      using: 'fts5',
      args: [
        v.stored('doc', 'title'),
        v.stored('doc', 'body'),
        ['content', `${doc}_value`],
        ['content_rowid', 'entity'],
      ],
    },
    insert(fts, { [fts]: 'rebuild' }),
  )
  keep(ctx, 'schema', 'legacy sqlite FTS')

  let upgraded = newer(ctx, 'ada/cookbook')
  let hits = await upgraded.query('lemons', APP)
  assertEquals(hits.length, 1)
  assertEquals(hits[0].entity.eid, ONE)
  let [definition] = catalogue(db(ctx), { name: fts })
  assert(String(definition.sql).includes(`content='${text}'`))
  // New writes use the new triggers, removing the old words and adding prose
  // rather than a blob address. Another wake keeps those results intact.
  assertEquals((await write(upgraded, 'four limes')).status, 200)
  assertEquals((await upgraded.query('lemons', APP)).length, 0)
  assertEquals((await upgraded.query('limes', APP)).length, 1)
  assertEquals((await newer(ctx, 'ada/cookbook').query('limes', APP)).length, 1)
})

// ---- a schema that will not stand ----------------------------------------

let refused = async (now: ReturnType<typeof newer>, message: string) => {
  for (
    let path of [
      '/query?q=.app',
      '/apply',
      '/ws',
      '/vocab',
      '/uses',
      '/tools',
      '/restore',
      '/tick',
      '/graph',
      '/',
    ]
  ) {
    let response = await now.door(path)
    assertEquals(response.status, 503, path)
    assertEquals(response.headers.get('x-yak-migration'), 'refused', path)
    let body = await response.json()
    assertEquals(body.error, 'Refused')
    assert(body.message.includes(message), body.message)
  }
}

test('a nullable unique key is raised over older rows without one', async () => {
  let ctx = state()
  let now = newer(ctx, 'ada/vale')
  let deploy = (unique: boolean) =>
    now.door('/vocab', {
      method: 'POST',
      body: JSON.stringify({
        $defs: {
          gathered: {
            component: true,
            ...unique ? { unique: [['node', 'life']] } : {},
            properties: {
              node: { type: 'string' },
              ...unique ? { life: { type: 'number' } } : {},
            },
          },
        },
      }),
    }, APP)
  assertEquals((await deploy(false)).status, 200)
  assertEquals(
    (await now.apply([
      { entity: { eid: ONE }, gathered: { node: 'oak' } },
      { entity: { eid: TWO }, gathered: { node: 'oak' } },
    ], APP)).status,
    200,
  )
  assertEquals((await deploy(true)).status, 200)
  assertEquals(catalogue(db(ctx), { name: 'gathered_node_life' }).length, 1)
  assertEquals((await now.query('.gathered&*', APP)).length, 2)
  assertEquals(
    (await now.apply([{
      entity: { eid: crypto.randomUUID() },
      gathered: { node: 'oak', life: 0 },
    }], APP)).status,
    200,
  )
  assertEquals(
    (await now.apply([{
      entity: { eid: crypto.randomUUID() },
      gathered: { node: 'oak', life: 0 },
    }], APP)).status,
    400,
  )
})

test('a unique index survives dropping another column on its table', async () => {
  let ctx = state()
  let now = newer(ctx, 'ada/vale')
  let deploy = (old: boolean) =>
    now.door('/vocab', {
      method: 'POST',
      body: JSON.stringify({
        $defs: {
          ability_design: {
            component: true,
            unique: [['kind']],
            properties: {
              kind: { type: 'string', index: true },
              ...old ? { old: { type: 'string' } } : {},
            },
          },
        },
      }),
    }, APP)
  assertEquals((await deploy(true)).status, 200)
  assertEquals(
    (await now.apply([{
      entity: { eid: ONE },
      ability_design: { kind: 'dash', old: 'legacy' },
    }], APP)).status,
    200,
  )
  assertEquals(
    (await now.apply([{
      entity: { eid: ONE },
      ability_design: { old: null },
    }], APP)).status,
    200,
  )
  assertEquals((await deploy(false)).status, 200)
  assertEquals(
    (await now.apply([{
      entity: { eid: TWO },
      ability_design: { kind: 'dash' },
    }], APP)).status,
    400,
  )
  assertEquals((await now.query('.ability_design', APP)).length, 1)
})

test('a raw index creation failure still refuses a store', async () => {
  let ctx = state()
  // `space_slug` is made with `space`'s table, by the first write naming it;
  // a store holding the table without it makes it at its next schema wake.
  let before = newer(ctx, PLATFORM_STORE)
  assertEquals(
    (await before.apply([{
      entity: { eid: ONE },
      space: { slug: 'ann', store: 'ann' },
    }])).status,
    200,
  )
  let name = indexName(storeWords('directory').vocab, 'space', ['slug'])
  run(ctx, { t: 'drop', kind: 'index', name })
  keep(ctx, 'schema', 'older schema')
  let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
  ctx.storage.sql.exec = (query, ...params) => {
    if (query.startsWith(`create unique index if not exists "${name}"`)) {
      throw new Error('index creation failed')
    }
    return exec(query, ...params)
  }
  let now = newer(ctx, PLATFORM_STORE)
  await refused(now, 'index creation failed')
})

// The runtime can refuse the call a start makes to its serving copy, in words
// that say nothing of the schema (bug e1871a99).
test('a start the runtime failed is made again, by a request or the alarm', async () => {
  for (let by of ['request', 'alarm']) {
    let ctx = state()
    let before = newer(ctx, 'ada/vale')
    assertEquals(
      (await before.apply(
        [{ entity: { eid: ONE }, doc: { title: 'Oak' } }],
        APP,
      ))
        .status,
      200,
    )
    // An app whose copy has been read fences each start.
    keep(ctx, 'app-copy-revision', '0')
    let time = clock(), moving = true, begins = 0
    let core = new ServingCopy({
      persistence: { read: () => undefined, write: () => {} },
      clock: time,
    })
    let copy = {
      begin: (floor?: number) => {
        begins++
        return moving
          ? Promise.reject(
            Object.assign(new Error('internal error; reference = moving'), {
              overloaded: true,
            }),
          )
          : Promise.resolve(core.begin(floor))
      },
      revision: () => Promise.resolve(core.revision),
      settle: (at: number, to: number) => Promise.resolve(core.settle(at, to)),
      finish: (at: number) => Promise.resolve(core.finish(at)),
      put: (...args: Parameters<ServingCopy['put']>) =>
        Promise.resolve(core.put(...args)),
      get: (key: string) => Promise.resolve(core.get(key)),
    } as unknown as ServingCopyDoor
    let now = newer(ctx, 'ada/vale', {
      CLOCK: time,
      SERVING_COPY: { idFromName: (name: string) => name, get: () => copy },
    } as Partial<Env>)
    let settled = async <T>(work: Promise<T>) => {
      let done = false
      work.then(() => done = true, () => done = true)
      while (!done) await time.advance(100)
      return work
    }
    let read = (headers: Record<string, string> = {}) =>
      settled(
        now.door(`/query?q=${encodeURIComponent('.doc')}`, {
          headers: { 'x-yak-policy': '1', ...headers },
        }, APP),
      )
    // A first read can be answered without a start (`#plain`); this one asks
    // for a release the store has not selected, which needs one.
    if (by == 'request') {
      assertEquals((await read({ 'x-yak-release': 'next' })).status, 503)
    } else await settled(now.store.alarm())
    let tried = begins
    assert(tried > 1)
    // Asked again at once, it refuses without another start's retries.
    assertEquals((await read()).status, 503)
    assertEquals(begins, tried)
    if (by == 'alarm') {
      // Nobody has to ask for the store: its alarm comes back for it.
      let at = await ctx.storage.getAlarm()
      assert(at != null && at > time.now(), 'the alarm was not armed')
    }
    moving = false
    await time.advance(Store.RESTART)
    if (by == 'alarm') await settled(now.store.alarm())
    let answer = await read()
    assertEquals(answer.status, 200, by)
    let rows = await answer.json() as Bundle[]
    assertEquals(rows.map((r) => r.entity.eid), [ONE])
  }
})

// Rehearse a platform wake after a shipped component left the vocabulary.
let departed = mem()
let removedWords = loadVocab({
  $defs: {
    lapsed: { component: true, properties: { agent: { type: 'string' } } },
    kept: { component: true, properties: { name: { type: 'string' } } },
  },
})
let remainingWords = loadVocab({
  $defs: {
    kept: { component: true, properties: { name: { type: 'string' } } },
  },
})
// A wake's schema pass over `words`, an app's or, `own`, one of the
// platform's two stores. Each names a print and a stamp of its own, so every
// one runs.
let woke = 0
let install = (d: typeof departed, words: typeof removedWords, own = false) =>
  passed(d, {
    vocab: words,
    derived: {},
    beside: [],
    print: `wake ${++woke}`,
    stamp: `stamp ${woke}`,
    own,
  }, null).left
// An install, and the tables the store over the file would make by the first
// write naming them, for rows written past it.
let installed = (d: typeof departed, words: typeof removedWords) => {
  install(d, words)
  storage(d, words, { schemaReady: () => true }).raise()
}
installed(departed, removedWords)
departed.query(insert('entity', { eid: 'departed' }))
departed.query(insert('lapsed', { entity: 1, agent: 'browser' }))
departed.query(insert('kept', { entity: 1, name: 'survives' }))

let departure = install(departed, remainingWords, true)
let held = catalogue(departed, { name: 'lapsed' }).length
  ? scan(departed, 'lapsed')
  : []
if (held.length) departed.query({ t: 'delete', from: 'lapsed' })
let emptied = install(departed, remainingWords, true)

test('a removed component keeps its rows for a migration, and its table goes once empty', () => {
  equal([departure, emptied], [[], []])
  equal(held, [{ entity: 1, agent: 'browser' }])
  equal(catalogue(departed, { name: 'lapsed' }), [])
  equal(scan(departed, 'kept').map((r) => r.name), ['survives'])
})

// What of `kept` stands once a wake's words stop naming `note` and `mood`, of
// which a row holds a value only in `mood`.
let narrowed = (own: boolean) => {
  let d = mem(), string = { type: 'string' }
  installed(
    d,
    loadVocab({
      $defs: {
        kept: {
          component: true,
          properties: { name: string, note: string, mood: string },
        },
      },
    }),
  )
  d.query(insert('entity', { eid: 'kept' }))
  d.query(insert('kept', { entity: 1, name: 'n', mood: 'glad' }))
  install(d, remainingWords, own)
  return columns(d, 'kept')
}

test('a platform wake sheds a column its words stopped naming once no row holds a value there, and an app wake keeps it', () => {
  equal(narrowed(true), ['entity', 'name', 'mood'])
  equal(narrowed(false), ['entity', 'name', 'note', 'mood'])
})

let wakeDeparture = await (async () => {
  let ctx = state(), old = newer(ctx, PLATFORM_STORE)
  await old.query('.person')
  let d = db(ctx)
  run(ctx, {
    t: 'create table',
    name: 'lapsed',
    cols: [
      { name: 'entity', type: 'integer', pk: true },
      { name: 'agent', type: 'text' },
    ],
  })
  for (let n = 0; n < 3; n++) {
    let eid = `departed-${n}`
    run(ctx, insert('entity', { eid }))
    let id = Number(scan(d, 'entity', by({ eid }), ['id'])[0].id)
    run(ctx, insert('lapsed', { entity: id, agent: 'browser' }))
    reclassify(d, [eid])
  }
  let ids = scan(d, 'lapsed').map((r) => r.entity)
  keep(ctx, 'schema', 'before removed aspects')
  let fresh = newer(ctx, PLATFORM_STORE)
  await fresh.query('.person')
  return {
    remaining: catalogue(d, { name: 'lapsed' }).length
      ? scan(d, 'lapsed').map((r) => r.entity)
      : [],
    ids,
    kinds: ids.map((id) => {
      let [owner] = scan(d, 'entity', by({ id: Number(id) }))
      let [kind] = scan(d, 'archetype', by({ entity: Number(owner.archetype) }))
      return String(kind.tables)
    }),
  }
})()

test('a platform wake keeps a departed aspect that holds rows, and their archetypes say so', () => {
  equal(wakeDeparture.remaining, wakeDeparture.ids)
  for (let kind of wakeDeparture.kinds) assert(kind.includes('lapsed'))
})

// A pre-print/older writer can leave the declaration smaller than the physical
// store. Neither an ordinary install nor its wake may infer a contract.
let appOmission = mem()
installed(appOmission, removedWords)
appOmission.query(insert('entity', { eid: 'app-data' }))
appOmission.query(insert('lapsed', { entity: 1, agent: 'precious' }))
let omission = install(appOmission, remainingWords)
let omissionRows = scan(appOmission, 'lapsed')
let restored = install(appOmission, removedWords)
let restoredRows = scan(appOmission, 'lapsed')

test('app schema installation preserves omitted components and restores their rows on rollback', () => {
  equal(omission, [])
  equal(restored, [])
  equal(omissionRows, [{ entity: 1, agent: 'precious' }])
  equal(restoredRows, omissionRows)
})

let oldAppWake = await (async () => {
  let ctx = state(), app = newer(ctx, 'safety/old-writer')
  await app.query('.task', APP)
  let d = db(ctx)
  run(ctx, {
    t: 'create table',
    name: 'precious',
    cols: [
      { name: 'entity', type: 'integer', pk: true },
      { name: 'value', type: 'text' },
    ],
  })
  run(ctx, insert('entity', { eid: 'precious-owner' }))
  let id = Number(scan(d, 'entity', by({ eid: 'precious-owner' }))[0].id)
  run(ctx, insert('precious', { entity: id, value: 'retained' }))
  // Simulate an older release writing a reduced vocabulary directly.
  keep(ctx, 'vocab', '{}')
  keep(ctx, 'schema', 'older writer')
  await newer(ctx, 'safety/old-writer').query('.task', APP)
  return scan(d, 'precious').map((r) => r.value)
})()

test('an app wake preserves data absent from an older release vocabulary key', () => {
  equal(oldAppWake, ['retained'])
})

let deployedOmission = await (async () => {
  let ctx = state(), app = newer(ctx, 'safety/declarations')
  let full = {
    $defs: {
      precious: { component: true, properties: { value: { type: 'string' } } },
    },
  }
  let deploy = (doc: unknown) =>
    app.door('/vocab', {
      method: 'POST',
      body: JSON.stringify(doc),
    }, APP)
  assertEquals((await deploy(full)).status, 200)
  assertEquals(
    (await app.apply([{
      entity: { eid: ONE },
      precious: { value: 'owner data' },
    }], APP)).status,
    200,
  )
  assertEquals((await deploy({ $defs: {} })).status, 200)
  let omitted = await app.query('.precious', APP)
  assertEquals((await deploy(full)).status, 200)
  let rolled = await app.query('.precious', APP)
  return { omitted, rolled }
})()

test('an app deploy omitting a populated component and a rollback preserve its data', () => {
  equal(deployedOmission.omitted[0].precious, { value: 'owner data' })
  equal(deployedOmission.rolled[0].precious, { value: 'owner data' })
})

// An app store as cac5e3065 left it until T-65227: the journal's tables beside
// the app's own, holding a transaction and its change. This app also declares
// a word of the journal's table names as its own.
let unjournaled = await (async () => {
  let ctx = state(), old = newer(ctx, 'ada/ledger')
  let text = { component: true, properties: { text: { type: 'string' } } }
  let words = { $defs: { note: text, journal_field: text } }
  await old.door('/vocab', { method: 'POST', body: JSON.stringify(words) }, APP)
  await old.apply([
    {
      entity: { eid: ONE },
      note: { text: 'kept' },
      journal_field: { text: 'mine' },
    },
  ], APP)
  let d = db(ctx)
  let on = (s: Stmt) =>
    s.t == 'create table' ? s.name : s.t == 'create index' ? s.on : ''
  run(
    ctx,
    ...journalDdl(storeWords('app').vocab).filter((s) =>
      on(s) != 'journal_field'
    ),
  )
  let [one] = scan(d, 'entity', by({ eid: ONE }), ['id'])
  run(
    ctx,
    insert('journal_tx', { ts: '2026-10-03T00:00:00.000Z' }),
    insert('journal_change', {
      tx: 1,
      ordinal: 0,
      entity: Number(one.id),
      component: 'note',
      operation: 'upsert',
    }),
  )
  keep(ctx, 'schema', 'before the journal left')
  let [note] = await newer(ctx, 'ada/ledger').query('.note&*', APP)
  return {
    journal: catalogue(d).map((o) => o.name).filter((n) =>
      n.startsWith('journal_')
    ),
    note,
    history: scan(d, 'journal_change').map((r) => ({
      component: r.component,
      operation: r.operation,
    })),
  }
})()

test('an app wake preserves the history its store no longer writes', () => {
  equal(unjournaled.history, [{ component: 'note', operation: 'upsert' }])
  equal(unjournaled.note.note, { text: 'kept' })
  equal(unjournaled.note.journal_field, { text: 'mine' })
})
