// A sparse marker must not start from a shared author on every historical row.
import { equal, ok, test } from '@yaks/testing'
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { loadVocab } from '@yaks/vocab'
import { compile, insert, render } from '@yaks/sql'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { parse } from '@yaks/query'
import { catalog } from './catalog.ts'
import { storage } from './mod.ts'
import { driver } from './ffi/driver.ts'
import { sqlitePath } from './sqlitepath.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: { parameters: ['pointer', 'i32', 'i32'], result: 'i32' },
})
test('indexed disjunction arms seek referents despite shared history', () => {
  let db = new Database(':memory:'), d = driver(db)
  try {
    let vocab = loadVocab([archetypeDoc, {
      $defs: {
        entity: { component: true, type: 'object' },
        player: { component: true, type: 'object' },
        person: { component: true, type: 'object' },
        created: {
          index: [['by']],
          component: true,
          type: 'object',
          properties: {
            by: { type: 'string', ref: 'person', index: true },
          },
        },
      },
    }])
    let store = storage(d, vocab)
    store.install()
    store.raise()
    d.query(insert('entity', { id: 1, eid: 'author' }))
    d.query(insert('person', { entity: 1 }))
    let add = (start: number, n: number) => {
      for (let i = start; i < start + n; i += 500) {
        let ids = Array.from(
          { length: Math.min(500, start + n - i) },
          (_, j) => i + j,
        )
        store.tx((tx) =>
          tx.patch(ids.map((id) => ({
            entity: { eid: `e${id}` },
            created: { by: 'e3' },
          })))
        )
      }
    }
    d.query(insert('entity', { id: 2, eid: 'e2' }, { id: 3, eid: 'e3' }))
    d.query(insert('created', { entity: 2, by: 1 }, { entity: 3, by: 1 }))
    d.query(insert('player', { entity: 2 }, { entity: 3 }))
    let g = graph({ storage: store, vocab, plugins: [archetypes()] })
    g.apply([{ entity: { eid: 'e2' }, player: {} }, {
      entity: { eid: 'e3' },
      player: {},
    }])
    d.query({ t: 'pragma', name: 'optimize', value: 0x10002 })
    add(1000, 100)
    let sql = render(
      compile(parse('.created.by=author|.created.by=e2'), vocab, {
        archetypes: catalog(d),
      }),
    )
    for (let n of [100, 20_000]) {
      if (n > 100) add(1100, n - 100)
      let stmt = db.prepare(sql.sql)
      try {
        // Unrelated rows share e3 as their author; neither arm selects them.
        equal(stmt.all(...sql.params).map((r) => r.eid).sort(), ['e2', 'e3'])
        let steps = status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 0)
        ok(steps < 300, `${n} history rows: ${steps} VM steps\n${sql.sql}`)
      } finally {
        stmt.finalize()
      }
    }
  } finally {
    db.close()
  }
})

// The ids a disjunction's arms select drive the statement. Testing them again
// as a condition read every candidate twice and probed each arm per row.
test('a disjunction reads its candidates once', () => {
  let db = new Database(':memory:'), d = driver(db)
  try {
    let vocab = loadVocab([archetypeDoc, {
      $defs: {
        entity: { component: true, type: 'object' },
        node: { component: true, type: 'object' },
        place: {
          component: true,
          type: 'object',
          properties: {
            level: { type: 'string', index: true },
            ci: { type: 'number' },
          },
        },
      },
    }])
    let store = storage(d, vocab)
    store.install()
    store.raise()
    let g = graph({ storage: store, vocab, plugins: [archetypes()] })
    for (let i = 0; i < 2000; i += 500) {
      g.apply(Array.from({ length: 500 }, (_, j) => ({
        entity: { eid: `p${i + j}` },
        place: { level: 'vale', ci: (i + j) % 40 },
      })))
    }
    let steps = (q: string) => {
      let sql = render(compile(parse(q), vocab, { archetypes: catalog(d) }))
      let stmt = db.prepare(sql.sql)
      try {
        ok(stmt.all(...sql.params).length > 1000, q)
        return status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 0)
      } finally {
        stmt.finalize()
      }
    }
    let alone = steps('.place.level=vale&.place.ci=0..30')
    let either = steps('.place.level=vale&.place.ci=0..30|.node')
    ok(
      either < alone * 2.5,
      `${either} VM steps for the disjunction, ${alone} for its arm`,
    )
  } finally {
    db.close()
  }
})

// A crowded marker must not be read whole for the few rows a reference seeks:
// a bug's work is found by the `about` edges to it, among thousands of others.
let crowded = (() => {
  let db = new Database(':memory:'), d = driver(db)
  let vocab = loadVocab([archetypeDoc, {
    $defs: {
      entity: { component: true, type: 'object' },
      hidden: { component: true, type: 'object' },
      about: { component: true, type: 'object' },
      edge: {
        component: true,
        type: 'object',
        properties: {
          from: { type: 'string', ref: 'entity' },
          to: { type: 'string', ref: 'entity' },
        },
      },
    },
  }])
  let store = storage(d, vocab)
  store.install()
  store.raise()
  for (let i = 0; i < 5000; i += 500) {
    store.tx((tx) =>
      tx.patch(Array.from({ length: 500 }, (_, j) => ({
        entity: { eid: `link${i + j}` },
        about: {},
        edge: { from: 'work', to: i + j ? `bug${i + j}` : 'target' },
      })))
    )
  }
  d.query({ t: 'pragma', name: 'optimize', value: 0x10002 })
  // Read plainly and through a visibility policy, which tests each row read.
  let reads = [undefined, { entity: '!hidden' }].map((visibility) =>
    render(
      compile(parse('.about&.edge.to=target'), vocab, {
        archetypes: catalog(d),
        visibility,
      }),
    )
  )
  return { db, reads }
})()

for (let [i, sql] of crowded.reads.entries()) {
  test(`a crowded marker is probed by the rows a reference seeks (${i ? 'scoped' : 'unscoped'})`, () => {
    let stmt = crowded.db.prepare(sql.sql)
    try {
      ok(stmt.all(...sql.params).length == 1)
      let steps = status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 0)
      ok(steps < 1000, `${steps} VM steps\n${sql.sql}`)
    } finally {
      stmt.finalize()
    }
  })
}
