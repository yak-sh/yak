// A reference path's equality is read from its far end and drives the
// statement through the root reference's index, whatever is beside it.
import { equal, ok, test } from '@yaks/testing'
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { loadVocab } from '@yaks/vocab'
import { compile, render } from '@yaks/sql'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { type Bundle, graph } from '@yaks/graph'
import { parse, whole } from '@yaks/query'
import { catalog } from './catalog.ts'
import { storage } from './mod.ts'
import { driver } from './ffi/driver.ts'
import { sqlitePath } from './sqlitepath.ts'
import { stepping } from './testing.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: { parameters: ['pointer', 'i32', 'i32'], result: 'i32' },
})

let ref = (to: string) => ({ type: 'string', ref: to })
let vocab = loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, type: 'object' },
    project: { component: true, type: 'object' },
    process: { component: true, type: 'object' },
    task: { component: true, type: 'object' },
    completed: { component: true, type: 'object' },
    persona: {
      component: true,
      type: 'object',
      properties: { home: ref('project') },
    },
    session: {
      component: true,
      type: 'object',
      properties: { persona: ref('persona') },
    },
    filed: {
      component: true,
      type: 'object',
      properties: { project: ref('entity') },
    },
    claim: {
      component: true,
      type: 'object',
      properties: { session: ref('entity') },
    },
  },
}])

// A graph holding `seed` and then `more`, with `q` prepared against it: a run
// answers the eids and the VM steps that took. Built when the file loads, since
// a query reads and changes nothing.
let world = (q: string, seed: Bundle[], more: Bundle[]) => {
  let db = new Database(':memory:'), d = driver(db)
  let store = storage(d, vocab)
  store.install()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  g.apply(seed)
  g.apply(more)
  let sql = render(compile(parse(q), vocab, { archetypes: catalog(d) }))
  let stmt = db.prepare(sql.sql)
  return () => {
    let eids = stmt.all(...sql.params).map((r) => String(r.eid)).sort()
    let steps = status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 1)
    return { eids, steps }
  }
}

// The world with 10 bundles of a kind added, and with 40.
let growing = (q: string, seed: Bundle[], make: (eid: string) => Bundle) => {
  let more = (n: number) => Array.from({ length: n }, (_, i) => make(`x${i}`))
  return [10, 40].map((n) => world(q, seed, more(n)))
}

// Sessions elsewhere, none of them running outside the graph: every one is
// admitted by the absence test alone.
let sessions = growing('.session.persona.persona.home=home !process', [
  { entity: { eid: 'home' }, project: {} },
  { entity: { eid: 'away' }, project: {} },
  { entity: { eid: 'mine' }, persona: { home: 'home' } },
  { entity: { eid: 'theirs' }, persona: { home: 'away' } },
  { entity: { eid: 'native' }, session: { persona: 'mine' } },
  { entity: { eid: 'outside' }, session: { persona: 'mine' }, process: {} },
], (eid) => ({ entity: { eid }, session: { persona: 'theirs' } }))

// Tasks filed straight under the top project: each is a value the path's far
// end yields, and none is filed under one of them.
let tasks = growing('.task .filed.project.filed.project=top !completed', [
  { entity: { eid: 'top' }, project: {} },
  { entity: { eid: 'sub' }, project: {}, filed: { project: 'top' } },
  { entity: { eid: 'deep' }, task: {}, filed: { project: 'sub' } },
], (eid) => ({ entity: { eid }, task: {}, filed: { project: 'top' } }))

// Claims, one held by a session and one by a task, among a growing number of
// tasks holding nothing.
let claims = growing('.claim.session.session', [
  { entity: { eid: 'run' }, session: {} },
  { entity: { eid: 'held' }, task: {}, claim: { session: 'run' } },
  { entity: { eid: 'odd' }, task: {}, claim: { session: 'held' } },
], (eid) => ({ entity: { eid }, task: {} }))

test('a path equality beside an absence test seeks the path', () => {
  let [small, large] = sessions.map((run) => run())
  equal(small.eids, ['native'])
  equal(large.eids, ['native'])
  ok(
    large.steps < small.steps + 30,
    `${small.steps} then ${large.steps} VM steps for four times the sessions`,
  )
})

test('a path with a broad far end beside a dense spine reads each row once', () => {
  let [small, large] = tasks.map((run) => run())
  equal(small.eids, ['deep'])
  equal(large.eids, ['deep'])
  ok(
    large.steps < small.steps * 8,
    `${small.steps} then ${large.steps} VM steps for four times the rows`,
  )
})

test("a walk to a component's presence reads its root's rows, not every entity", () => {
  let [small, large] = claims.map((run) => run())
  equal(small.eids, ['held'])
  equal(large.eids, ['held'])
  ok(
    large.steps < small.steps + 30,
    `${small.steps} then ${large.steps} VM steps for four times the tasks`,
  )
})

// A path that turns back (`.members_space`, the seats whose space is the
// one reached) answers the component it starts from and is read from that
// component's rows: entities that are no binding grow, and the one binding
// under a seat of P's is all that is read.
let seated = loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, type: 'object' },
    space: {
      component: true,
      type: 'object',
      properties: { slug: { type: 'string', index: true } },
    },
    person: { component: true, type: 'object' },
    other: { component: true, type: 'object' },
    member: {
      component: true,
      type: 'object',
      properties: {
        space: ref('space'),
        person: ref('entity'),
        role: { type: 'string' },
      },
    },
    app: {
      component: true,
      type: 'object',
      properties: { space: ref('space') },
    },
    binding: {
      component: true,
      type: 'object',
      properties: { app: ref('app') },
    },
  },
}])
let turning = (n: number) => {
  let db = new Database(':memory:'), d = driver(db)
  let store = storage(d, seated)
  store.install()
  let g = graph({ storage: store, vocab: seated, plugins: [archetypes()] })
  g.apply([
    { entity: { eid: 'P' }, person: {} },
    { entity: { eid: 'mine' }, space: {} },
    { entity: { eid: 'seat' }, member: { space: 'mine', person: 'P' } },
    { entity: { eid: 'recipes' }, app: { space: 'mine' } },
    { entity: { eid: 'db' }, binding: { app: 'recipes' } },
    { entity: { eid: 'away' }, space: {} },
    { entity: { eid: 'theirs' }, app: { space: 'away' } },
    { entity: { eid: 'elsewhere' }, binding: { app: 'theirs' } },
    ...Array.from({ length: n }, (_, i) => ({
      entity: { eid: `x${i}` },
      other: {},
    })),
  ])
  let q = '.binding.app.app.space.members_space.member.person=P'
  let sql = render(compile(parse(q), seated, { archetypes: catalog(d) }))
  let stmt = db.prepare(sql.sql)
  stmt.all(...sql.params)
  return {
    seen: store.rows(q, { visibility: { entity: '!other' } })
      .map((r) => r.eid),
    read: g.read(
      whole(`(${q})|(.space&.members_space.member.person=P)`),
    ) as Bundle[],
    steps: status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 1),
  }
}
let turned = [10, 40].map(turning)

test('a path that turns back answers its root component', () => {
  let [db] = turned[1].read.filter((b) => b.entity.eid == 'db')
  equal(db.binding, { app: 'recipes' })
})

test('a path that turns back is read from its root component', () => {
  let [small, large] = turned
  ok(
    large.steps < small.steps + 30,
    `${small.steps} then ${large.steps} VM steps for four times the entities`,
  )
})

test('a path that turns back answers under a visibility policy', () => {
  equal(turned[1].seen, ['db'])
})

// A reverse hop whose child turns back again: the people seated beside P,
// read from P's seats and the seats of their spaces, however many seats
// stand in spaces P is not in.
let beside = (n: number) => {
  let db = new Database(':memory:'), d = driver(db)
  let store = storage(d, seated)
  store.install()
  let g = graph({ storage: store, vocab: seated, plugins: [archetypes()] })
  let seat = (eid: string, space: string, person: string, role = 'owner') => ({
    entity: { eid },
    member: { space, person, role },
  })
  g.apply([
    ...['P', 'Q', 'R'].map((eid) => ({ entity: { eid }, person: {} })),
    ...['mine', 'away'].map((eid) => ({ entity: { eid }, space: {} })),
    seat('r', 'away', 'R'),
    ...Array.from({ length: n }, (_, i) => seat(`x${i}`, 'away', `R`)),
  ])
  // Statistics from before P and Q joined describe a single person.
  d.query({ t: 'analyze', table: 'member' })
  g.apply([
    seat('p', 'mine', 'P', 'viewer'),
    seat('q', 'mine', 'Q'),
    seat('other-viewer', 'mine', 'R', 'viewer'),
  ])
  return (q: string) => {
    let sql = render(compile(parse(q), seated, { archetypes: catalog(d) }))
    let stmt = db.prepare(sql.sql)
    try {
      let eids = stmt.all(...sql.params).map((r) => String(r.eid)).sort()
      return {
        eids,
        steps: status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 1),
      }
    } finally {
      stmt.finalize()
    }
  }
}
let memberships = [10, 250].map(beside)
let besides = memberships.map((read) =>
  read('.members_person.member.space.members_space.member.person=P')
)

test('a reverse hop inside a reverse hop answers the people beside one', () => {
  equal(besides.map((b) => b.eids), [['P', 'Q', 'R'], ['P', 'Q', 'R']])
})

test('a reverse hop inside a reverse hop reads the seats it reaches', () => {
  let [small, large] = besides
  ok(
    large.steps < small.steps + 30,
    `${small.steps} then ${large.steps} VM steps for 10 and 250 unrelated seats`,
  )
})

let seats = '(.member.person=P)|(.space&.members_space.member.person=P)' +
  '|(.member.role=owner&.member.space.members_space.member.person=P)&*'
let owners = memberships.map((read) => read(seats))

test("a person's seats and their spaces' owners cost the same as other memberships grow", () => {
  let [small, large] = owners
  equal(small.eids, ['mine', 'p', 'q'])
  equal(large.eids, small.eids)
  ok(
    large.steps < small.steps + 50,
    `${small.steps} then ${large.steps} VM steps for 10 and 250 unrelated seats`,
  )
})

let tags = Array.from({ length: 7 }, (_, i) => `tag${i}`)
let coldSeatVocab = loadVocab([...seated.docs, {
  $defs: Object.fromEntries(
    tags.map((tag) => [tag, { component: true, type: 'object' }]),
  ),
}])

let coldReads = (shapes: number) => {
  let db = new Database(':memory:')
  try {
    let writer = storage(driver(db), coldSeatVocab)
    writer.install()
    writer.raise()
    let g = graph({
      storage: writer,
      vocab: coldSeatVocab,
      plugins: [archetypes()],
    })
    g.apply([
      { entity: { eid: 'P' }, person: {} },
      { entity: { eid: 'marked' }, space: { slug: 'checks' }, other: {} },
      { entity: { eid: 'unmarked' }, space: {} },
      { entity: { eid: 'empty' }, space: {}, other: {} },
      { entity: { eid: 'home' }, app: { space: 'marked' }, other: {} },
      { entity: { eid: 'in-space' }, app: { space: 'marked' } },
      { entity: { eid: 'far-home' }, app: { space: 'empty' }, other: {} },
      { entity: { eid: 'first' }, member: { space: 'marked', person: 'P' } },
      {
        entity: { eid: 'second' },
        member: { space: 'unmarked', person: 'P' },
      },
      ...Array.from({ length: 128 }, (_, i) => ({
        entity: { eid: `unrelated-${i}` },
        ...Object.fromEntries(
          tags.filter((_, bit) => (i % shapes >> bit) & 1)
            .map((tag) => [tag, {}]),
        ),
      })),
    ])
    let { steps } = stepping(db)
    let read = (query: string) => {
      let reader = storage(driver(db), coldSeatVocab)
      let before = steps()
      let eids = reader.rows(query).map((row) => row.eid).sort()
      return { eids, steps: steps() - before }
    }
    return {
      seats: read('(.member.person=P)|(.other&.members_space.member.person=P)'),
      route: read('(.space.slug=checks)|(.app.space.space.slug=checks&.other)'),
    }
  } finally {
    db.close()
  }
}

let cold = [1, 128].map(coldReads)
for (
  let [side, description, eids] of [
    ['seats', 'a reverse association', ['first', 'marked', 'second']],
    ['route', 'an indexed reference path', ['home', 'marked']],
  ] as const
) {
  test(`${description} tests component presence by key on a cold read`, () => {
    let [small, large] = cold.map((r) => r[side])
    equal(small.eids, [...eids])
    equal(large.eids, small.eids)
    ok(
      large.steps < small.steps + 40,
      `${small.steps} then ${large.steps} VM steps for 1 and 128 unrelated shapes`,
    )
  })
}
