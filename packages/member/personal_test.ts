import { whole } from '@yaks/query'
import { type Comp, graph, signed, type Tx } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { graph as readonly } from '@yaks/graph/read'
import { backed, ddl } from '@yaks/journal'
import { history, plugins as journaling, schema } from '@yaks/journal/graph'
import { routes } from '@yaks/journal/routes'
import { journalDoc } from '@yaks/journal/vocab'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { callerRead } from './app-authority.ts'
import { assertThrows } from '@std/assert'
import { personal } from './personal.ts'
import { memberKeywords } from './keywords.ts'
import { memberDoc } from './comp.ts'
import { members } from './plugin.ts'
let sync = <T>(v: T | Promise<T>): T => {
  if (v instanceof Promise) throw Error('expected synchronous RAM')
  return v
}

let defs = {
  $defs: {
    entity: { component: true, type: 'object' },
    person: {
      component: true,
      type: 'object',
      properties: {
        name: { type: 'string' },
        friend: { type: 'string', ref: 'entity', death: 'keep' },
      },
    },
    draft: {
      component: true,
      type: 'object',
      properties: {
        by: { type: 'string', ref: 'entity', death: 'keep' },
        parent: { type: 'string', ref: 'entity', death: 'cascade' },
        text: { type: 'string' },
      },
    },
    preference: {
      component: true,
      type: 'object',
      properties: { color: { type: 'string' } },
    },
  },
}
let vocab = loadVocab(defs)
let fixture = (g = graph({ vocab, storage: ram(vocab) })) => {
  g.apply([
    {
      entity: { eid: 'alice' },
      person: { name: 'Alice' },
      preference: { color: 'secret' },
    },
    { entity: { eid: 'bob' }, person: { name: 'Bob' } },
    { entity: { eid: 'private' }, draft: { by: 'alice', text: 'unsent' } },
    { entity: { eid: 'burned' }, draft: { by: 'alice', text: 'torn up' } },
  ])
  g.apply([{ entity: { eid: 'burned' }, $delete: true }])
  g.use(personal(vocab, { draft: 'by', preference: 'entity' }))
  return g
}
let read = fixture()
for (let person of ['bob', null]) {
  for (
    let [shape, ask, expected] of [
      ['query', () => read.read('.draft *', { person }), []],
      ['get', () => read.get(['private'], undefined, { person }), []],
      ['count', () => read.rows('.draft .count', { person }), [{
        value: '',
        n: 0,
      }]],
      [
        'distinct',
        () => read.rows('.draft .distinct=draft.text', { person }),
        [],
      ],
    ] as const
  ) {
    test(`private drafts hide ${shape} from ${person ?? 'guests'}`, () =>
      equal<unknown>(ask(), expected))
  }
}
test('private aspects preserve public person names', () =>
  equal(read.get(['alice'], undefined, { person: 'bob' }), [{
    entity: { eid: 'alice' },
    person: { name: 'Alice' },
  }]))
test('native answers hide metadata describing another person private aspects', () =>
  equal(
    read.answer([{
      entity: { eid: 'alice', archetype: 'private-setting-shape' },
      person: { name: 'Alice' },
    }], { person: 'bob', native: true }),
    [{
      entity: { eid: 'alice' },
      person: { name: 'Alice' },
    }],
  ))
test('native answers mask references to foreign private entities', () =>
  equal(
    read.answer([{
      entity: { eid: 'bob' },
      person: { name: 'Bob', friend: 'private' },
    }], { person: 'bob', native: true }),
    [{
      entity: { eid: 'bob' },
      person: { name: 'Bob', friend: null },
    }],
  ))
test('native answers preserve retained references to another store', () =>
  equal(
    read.answer([{
      entity: { eid: 'bob' },
      person: { name: 'Bob', friend: 'person-in-another-store' },
    }], { person: 'bob', native: true }),
    [{
      entity: { eid: 'bob' },
      person: { name: 'Bob', friend: 'person-in-another-store' },
    }],
  ))
// A rehearsal's answer names entities its rolled-back batch created, which no
// row holds: one the reader may see keeps its references, a foreign one not.
let rehearsed = (by: string) =>
  sync(read.answer([
    { entity: { eid: 'fresh' }, draft: { by, text: 'new' } },
    { entity: { eid: 'reply' }, draft: { by: 'bob', parent: 'fresh' } },
  ], { person: 'bob', native: true })).at(-1)?.draft
test('native answers keep references to entities the answer carries', () =>
  equal([rehearsed('bob'), rehearsed('alice')], [
    { by: 'bob', parent: 'fresh' },
    { by: 'bob', parent: null },
  ]))
// A deleted draft holds nothing left to say whose it was. A store that keeps
// a history (@yaks/journal) says it, so its author's answers name it and no
// one else's do; where no history is kept, nobody's do.
let logged = loadVocab([defs, journalDoc])
let db = open(':memory:')
let options = { versions: true, feed: false }
let store = storage(db, logged, {
  backed: backed(logged),
  history: history(options),
})
for (let s of ddl(logged)) db.query(s)
store.install()
let kept = fixture(graph({
  vocab: logged,
  storage: store,
  plugins: journaling({ storage: store, vocab: logged }, options),
}))
let friend = (g: typeof read, person: string) =>
  (sync(g.answer([{
    entity: { eid: 'bob' },
    person: { name: 'Bob', friend: 'burned' },
  }], { person, native: true }))[0].person as Comp).friend
let friends = [read, kept].map((g) => ['alice', 'bob'].map((p) => friend(g, p)))
test('native answers name a deleted draft to its author alone, as its history says', () =>
  equal(friends, [[null, null], ['burned', null]]))
// The inspector's past page over a store that keeps versions, once the journal's
// own changes are gone: each reader is shown what the policy leaves them.
let versioned = open(':memory:')
let recording = { versions: true, feed: false }
let versions = storage(versioned, logged, {
  backed: backed(logged),
  history: history(recording),
})
for (let s of schema({ vocab: logged })) versioned.query(s)
versions.install()
let source = fixture(graph({
  vocab: logged,
  storage: versions,
  plugins: journaling({ storage: versions, vocab: logged }, recording),
}))
source.apply([
  { entity: { eid: 'private' }, draft: { text: 'old draft' } },
  { entity: { eid: 'sent' }, draft: { by: 'alice', text: 'old draft' } },
  { entity: { eid: 'bob' }, person: { name: 'Robert', friend: 'private' } },
], { trusted: true })
let then = sync(source.read('._tx')).map((b) => b.entity.eid)
source.apply([
  { entity: { eid: 'private' }, draft: { text: 'new draft' } },
  { entity: { eid: 'sent' }, draft: null, preference: { color: 'plain' } },
  { entity: { eid: 'bob' }, person: { name: 'Rob', friend: null } },
], { trusted: true })
versioned.query({ t: 'delete', from: 'journal_change' })
let pastOf = async (who: string | null, eid: string) => {
  let [route] = routes({
    graph: source,
    storage: versions,
    who: () => Promise.resolve(who ? { by: who } : null),
  })
  let out: unknown = null
  for (let at of then) {
    let got = await (await route.handle(
      new Request(`http://box.test/web/past?id=${eid}&at=${at}`),
    )).json()
    let held = got.held?.draft ?? got.held?.person
    if (held?.text == 'old draft' || held?.name == 'Robert') out = held
    else if (got.state == 'fallback') out = got.state
  }
  return out
}
test('a past page shows a private draft to its author alone', async () =>
  equal(
    [
      await pastOf('alice', 'private'),
      await pastOf('bob', 'private'),
      await pastOf(null, 'private'),
    ],
    [{ by: 'alice', text: 'old draft' }, null, null],
  ))
test('a past page keeps a draft since removed to its author alone', async () =>
  equal(
    [await pastOf('alice', 'sent'), await pastOf('bob', 'sent')],
    [{ by: 'alice', text: 'old draft' }, null],
  ))
let lent = graph({ vocab, storage: ram(vocab) })
lent.apply([
  { entity: { eid: 'alice' }, person: { name: 'Alice' } },
  { entity: { eid: 'bob' }, person: { name: 'Bob' } },
  { entity: { eid: 'private' }, draft: { by: 'alice', text: 'unsent' } },
  { entity: { eid: 'plain' }, preference: { color: 'plain' } },
])
lent.use(personal(vocab, { draft: 'by' }, { person: 'friend' }))
test('an answer inheriting from a private source is its owner’s, whatever the row holds now', () => {
  let shown = (person: string) =>
    sync(lent.answer([{
      entity: { eid: 'plain' },
      person: { name: 'Past', friend: 'private' },
    }], { person })).length
  equal([shown('alice'), shown('bob')], [1, 0])
})
test('a past page names a private draft to its author alone', async () =>
  equal(
    [await pastOf('alice', 'bob'), await pastOf('bob', 'bob')],
    [{ name: 'Robert', friend: 'private' }, { name: 'Robert', friend: null }],
  ))
test('native answers preserve references to public people', () =>
  equal(
    read.answer([{
      entity: { eid: 'bob' },
      person: { name: 'Bob', friend: 'alice' },
    }], { person: 'bob', native: true }),
    [{
      entity: { eid: 'bob' },
      person: { name: 'Bob', friend: 'alice' },
    }],
  ))
test('private aspects do not match foreign predicates', () =>
  equal(read.rows('.preference.color=secret .count', { person: 'bob' }), [{
    value: '',
    n: 0,
  }]))
test('people read their own drafts and preferences', () => {
  equal(sync(read.read('.draft', { person: 'alice' })).length, 1)
  equal(sync(read.read('.preference', { person: 'alice' })).length, 1)
})
for (
  let [label, by, eid, patch] of [
    ['foreign edit', 'bob', 'private', { draft: { text: 'stolen' } }],
    ['foreign transfer', 'bob', 'private', { draft: { by: 'bob' } }],
    ['foreign removal', 'bob', 'private', { draft: null }],
    ['foreign delete', 'bob', 'private', { $delete: true }],
    ['forged creation', 'bob', 'new', {
      draft: { by: 'alice', text: 'forged' },
    }],
    ['owner transfer', 'alice', 'private', { draft: { by: 'bob' } }],
    ['owner removal', 'alice', 'private', { draft: null }],
    ['foreign preference', 'bob', 'alice', {
      preference: { color: 'changed' },
    }],
    ['foreign person delete', 'bob', 'alice', { $delete: true }],
  ] as const
) {
  let g = fixture()
  test(`person ownership refuses ${label}`, () =>
    assertThrows(() =>
      g.apply(signed([{ entity: { eid }, ...patch }], { by }))
    ))
}
let creating = fixture()
test('creation binds an omitted owner to the authenticated person', () => {
  creating.apply(
    signed([{ entity: { eid: 'new' }, draft: { text: 'mine' } }], {
      by: 'bob',
    }),
  )
  equal(sync(creating.get(['new']))[0].draft, { by: 'bob', text: 'mine' })
})
test("the app's own worker reads private rows, a person only their own", () => {
  let rows = (person: string) =>
    sync(
      read.read(
        '.draft',
        callerRead({ person, via: null, level: null }, { app: 'the-app' }),
      ),
    ).length
  equal([rows('the-app'), rows('app-owner')], [1, 0])
})
test('administrative reads are explicit and ordinary ownership still applies', () => {
  equal(
    sync(read.read('.draft', { person: 'bob', administrative: true })).length,
    1,
  )
  equal(read.read('.draft', { person: 'bob' }), [])
})
let guardedCas = fixture()
let enclosing = fixture()
test('another person cannot enclose a private setting in their own private entity', () => {
  assertThrows(() =>
    enclosing.apply(signed([{
      entity: { eid: 'alice' },
      draft: { by: 'bob', text: 'take over' },
    }], { by: 'bob' }))
  )
})
for (let eid of ['bob', 'game']) {
  for (let by of ['bob', undefined]) {
    let enclosing = fixture()
    enclosing.apply([{
      entity: { eid: 'game' },
      person: { name: 'Game night' },
    }], {
      trusted: true,
    })
    test(`public ${eid} cannot become private with ${by ?? 'bound'} ownership`, () => {
      assertThrows(() =>
        enclosing.apply(signed([{
          entity: { eid },
          draft: { ...by ? { by } : {}, text: 'take over' },
        }], { by: 'bob' }))
      )
    })
  }
}
let generated = fixture()
generated.use({
  name: 'generated-edit',
  hooks: {
    rules: (bundles) => [...bundles, {
      entity: { eid: 'private' },
      draft: { text: 'generated theft' },
    }],
  },
})
test('generated writes obey the initiating person ownership', () => {
  assertThrows(() =>
    generated.apply(signed([{
      entity: { eid: 'bob' },
      person: { name: 'Robert' },
    }], { by: 'bob' }))
  )
  equal((sync(generated.get(['private']))[0].draft as Comp).text, 'unsent')
})
let cascading = fixture()
cascading.apply(signed([{
  entity: { eid: 'private' },
  draft: { parent: 'bob' },
}], { by: 'alice' }))
test('reference cascades cannot delete another person private rows', () => {
  assertThrows(() =>
    cascading.apply(signed([{
      entity: { eid: 'bob' },
      $delete: true,
    }], { by: 'bob' }))
  )
  equal((sync(cascading.get(['private']))[0].draft as Comp).text, 'unsent')
})
let trusted = fixture()
let unowned = graph({ vocab, storage: ram(vocab) })
unowned.apply([{ entity: { eid: 'legacy' }, draft: { text: 'unowned' } }])
unowned.use(personal(vocab, { draft: 'by' }))
test('guests cannot read legacy private rows missing their owner', () =>
  equal(unowned.read('.draft *', { person: null }), []))
test('native answers keep ownerless private rows hidden from guests', () =>
  equal(
    unowned.answer([{
      entity: { eid: 'legacy' },
      draft: { text: 'unowned' },
    }], { person: null, native: true }),
    [],
  ))
test('trusted server writes retain their explicit authority', () => {
  trusted.apply([{ entity: { eid: 'private' }, draft: { text: 'server' } }], {
    trusted: true,
  })
  equal(sync(trusted.get(['private']))[0].draft, {
    by: 'alice',
    text: 'server',
  })
})
test('foreign conditional writes refuse before disclosing current private values', () => {
  let error = assertThrows(() =>
    guardedCas.apply(signed([{
      entity: { eid: 'private' },
      draft: { text: 'changed' },
      $was: { draft: { text: '0'.repeat(64) } },
    }], { by: 'bob' }))
  )
  equal(error instanceof Error ? error.name : undefined, 'Denied')
  // Somebody signed in is not told to sign in.
  equal(String(error).includes("it is someone else's"), true)
  equal(String(error).includes('sign in'), false)
})

let pending = ram(vocab)
test('transaction ownership remembers pending rows and still refuses owner changes', () => {
  let gets = 0
  pending.tx((tx) => {
    let tracked = personal(vocab, { draft: 'by' }).track!(
      {
        ...tx,
        get: (...args) => {
          gets++
          return tx.get(...args)
        },
      } as Tx,
      () => undefined,
      {
        graph: {},
        bundles: signed([{ entity: { eid: 'pending' } }], { by: 'alice' }),
      },
    ).tx
    tracked.patch([{ entity: { eid: 'pending' }, person: { name: 'Alice' } }])
    tracked.patch([{ entity: { eid: 'pending' }, person: { name: 'Alicia' } }])
    tracked.patch([{
      entity: { eid: 'pending' },
      draft: { by: 'alice', text: 'unsent' },
    }])
    tracked.patch([{ entity: { eid: 'pending' }, draft: { text: 'updated' } }])
    assertThrows(() =>
      tracked.patch([{
        entity: { eid: 'pending' },
        draft: { by: 'bob' },
      }])
    )
    assertThrows(() =>
      tracked.patch([{
        entity: { eid: 'pending' },
        draft: null,
      }])
    )
    equal(gets, 1)
  })
  equal(sync(pending.get(['pending']))[0].draft, {
    by: 'alice',
    text: 'updated',
  })
})

let gathered = ram(vocab)
test('transaction ownership uses gathered absence before pending writes', () => {
  gathered.tx((tx) => {
    let tracked = personal(vocab, { draft: 'by' }).track!(
      {
        ...tx,
        get: () => {
          throw Error('ownership already gathered')
        },
      } as Tx,
      () => null,
      {
        graph: {},
        bundles: signed([{ entity: { eid: 'gathered' } }], { by: 'alice' }),
      },
    ).tx
    tracked.patch([{ entity: { eid: 'gathered' }, person: { name: 'Alice' } }])
    tracked.patch([{
      entity: { eid: 'gathered' },
      draft: { by: 'alice', text: 'mine' },
    }])
    assertThrows(() =>
      tracked.patch([{
        entity: { eid: 'gathered' },
        draft: { by: 'bob' },
      }])
    )
  })
  equal(sync(gathered.get(['gathered']))[0].draft, {
    by: 'alice',
    text: 'mine',
  })
})

// The read-only graph scopes what a person reads exactly as the writer does.
for (let person of ['alice', 'bob', null]) {
  for (let native of [false, true]) {
    let g = readonly({ vocab, storage: read.storage })
    g.use(personal(vocab, { draft: 'by', preference: 'entity' }))
    let opts = { person, native }
    let who = `${person ?? 'guest'}, native ${native}`
    for (let q of ['.draft', '.draft .fields=draft.text', '.draft .count']) {
      test(`read-only personal scopes: ${q} (${who})`, () => {
        if (!q.endsWith('.count')) {
          equal(g.read(whole(q), opts), read.read(whole(q), opts))
        }
        equal(g.rows(whole(q), opts), read.rows(whole(q), opts))
      })
    }
    test(`read-only personal scopes: get (${who})`, () => {
      equal(
        g.get(['alice', 'private'], undefined, opts),
        read.get(['alice', 'private'], undefined, opts),
      )
      if (person != 'alice') equal(g.get(['private'], undefined, opts), [])
    })
  }
}

// A guest's own rows: made through a browser before any sign-in, held by that
// browser, and bound to the person who signs in through it at their next write.
let stamping = loadVocab({
  $defs: {
    ...defs.$defs,
    created: {
      component: true,
      type: 'object',
      properties: {
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
        via: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
})
let phone = crypto.randomUUID(), laptop = crypto.randomUUID()
let guested = () => {
  let g = graph({ vocab: stamping, storage: ram(stamping) })
  g.apply([{ entity: { eid: 'alice' } }, { entity: { eid: 'bob' } }])
  g.use(personal(stamping, { draft: 'by' }))
  g.apply(signed([{ entity: { eid: 'kept' }, draft: { text: 'mine' } }], {
    via: phone,
  }))
  return g
}
let texts = (g: ReturnType<typeof guested>, opts: object) =>
  sync(g.read('.draft', opts)).map((b) => (b.draft as Comp).text)
let as = (g: ReturnType<typeof guested>, who: object, draft: object) =>
  g.apply(signed([{ entity: { eid: 'kept' }, draft }], who))
test('a guest makes a private row bound to nobody, held by its browser', () =>
  equal(sync(guested().get(['kept']))[0].draft, { text: 'mine' }))
for (
  let [reader, opts, seen] of [
    ['its browser', { person: null, browsers: [phone] }, ['mine']],
    ['another browser', { person: null, browsers: [laptop] }, []],
    ['a guest naming no browser', { person: null }, []],
    ['the person signed in through it', {
      person: 'alice',
      browsers: [phone],
    }, ['mine']],
    ['a person through another browser', {
      person: 'bob',
      browsers: [laptop],
    }, []],
  ] as const
) {
  test(`a guest's row reads to ${reader}`, () =>
    equal(texts(guested(), opts), [...seen]))
}
test("a guest's browser edits its row, and another browser cannot", () => {
  let g = guested()
  as(g, { via: phone }, { text: 'edited' })
  assertThrows(() => as(g, { via: laptop }, { text: 'taken' }))
  assertThrows(() => as(g, {}, { text: 'nobody' }))
  equal(texts(g, { person: null, browsers: [phone] }), ['edited'])
})
test('signing in through the browser adopts the row at the next write', () => {
  let g = guested()
  as(g, { by: 'alice', via: phone }, { text: 'signed in' })
  equal(sync(g.get(['kept']))[0].draft, { by: 'alice', text: 'signed in' })
  equal(texts(g, { person: 'alice' }), ['signed in'])
  // Bound to her, the browser no longer holds it for anyone else.
  equal(texts(g, { person: null, browsers: [phone] }), [])
  assertThrows(() => as(g, { via: phone }, { text: 'guest again' }))
  assertThrows(() => as(g, { by: 'bob', via: phone }, { text: 'bob' }))
})
test('a person adopts a row only through the browser holding it', () =>
  assertThrows(() =>
    as(guested(), { by: 'bob', via: laptop }, { by: 'bob', text: 'claimed' })
  ))
test('a guest cannot bind its row to a person', () =>
  assertThrows(() => as(guested(), { via: phone }, { by: 'alice' })))

// What an app's editors keep on a person's private entity: an aspect asking a
// writing level, such as a seller's review of a customer's order. The guard
// holds its writer to that level; ownership never lets them past it.
let keeping = loadVocab([memberDoc, {
  $defs: {
    ...defs.$defs,
    review: {
      component: true,
      type: 'object',
      floor: 'editor',
      properties: { verdict: { type: 'string' } },
    },
    line: { component: true, type: 'object', floor: 'person' },
  },
}], [memberKeywords])
let reviewed = (level?: 'editor' | 'viewer') => {
  let g = graph({ vocab: keeping, storage: ram(keeping) })
  g.apply([
    { entity: { eid: 'shop' }, preference: {} },
    { entity: { eid: 'alice' }, person: { name: 'Alice' } },
    { entity: { eid: 'bob' }, person: { name: 'Bob' } },
    { entity: { eid: 'order' }, draft: { by: 'alice', text: 'two prints' } },
  ])
  g.use(personal(keeping, { draft: 'by' }))
  if (level) g.use(members({ app: 'shop', vocab: keeping, level: () => level }))
  return g
}
let by = (g: ReturnType<typeof reviewed>, patch: object) =>
  g.apply(signed([{ entity: { eid: 'order' }, ...patch }], { by: 'bob' }))
test("an editor writes an aspect that asks a writing level on a person's entity", () => {
  let g = reviewed('editor')
  by(g, { review: { verdict: 'print it' } })
  equal(sync(g.get(['order']))[0].draft, { by: 'alice', text: 'two prints' })
  equal(sync(g.get(['order']))[0].review, { verdict: 'print it' })
})
test('a writer below that level is held to it by the guard', () =>
  assertThrows(() => by(reviewed('viewer'), { review: { verdict: 'no' } })))
for (
  let [label, patch] of [
    ["the owner's own aspect beside it", {
      review: { verdict: 'ok' },
      draft: { text: 'changed' },
    }],
    ['its owner', { review: { verdict: 'ok' }, draft: { by: 'bob' } }],
    ['an aspect any signed-in person writes', { line: {} }],
    ['the entity itself', { review: { verdict: 'ok' }, $delete: true }],
  ] as const
) {
  test(`an editorial write never reaches ${label}`, () =>
    assertThrows(() => by(reviewed(), patch)))
}

// An entity can outlive everything it held (a draft whose component was
// removed leaves its derived eid standing, bare). It hides nothing, so a
// person may make it their private row again, as on a fresh eid.
test('a person makes a private row on an entity that holds nothing', () => {
  let g = graph({ vocab, storage: ram(vocab) })
  g.apply([
    { entity: { eid: 'alice' }, person: { name: 'Alice' } },
    { entity: { eid: 'bare' }, preference: { color: 'gone' } },
    { entity: { eid: 'public' }, preference: { color: 'shown' } },
  ])
  g.apply([{ entity: { eid: 'bare' }, preference: null }])
  g.use(personal(vocab, { draft: 'by' }))
  g.apply(signed([{ entity: { eid: 'bare' }, draft: { text: 'again' } }], {
    by: 'alice',
  }))
  equal(sync(g.get(['bare']))[0].draft, { by: 'alice', text: 'again' })
  assertThrows(() =>
    g.apply(signed([{ entity: { eid: 'public' }, draft: { text: 'hide' } }], {
      by: 'alice',
    }))
  )
})
