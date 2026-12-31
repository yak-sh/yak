// Cursor metrics are charged once to the statement and its enclosing spans.
import { equal, ok, test } from '@yaks/testing'
import { assertRejects, assertThrows } from '@std/assert'
import { during, installContext, peek, record } from '@yaks/trace'
import {
  and,
  catalogue,
  col,
  effect,
  eq,
  exists,
  from,
  insert,
  lit,
  or,
  revision,
  select,
  storeAs,
  table,
  val,
} from '@yaks/sql'
import { branchDriver, driver, type DurableStorage } from './sql.ts'
import { loadVocab } from '@yaks/vocab'
import { queryMemory } from './query-memory.ts'
import { striking } from './resets.ts'
import { durable } from './testing.ts'

let calls = 0
let fail = false
let held: DurableStorage = {
  sql: {
    exec: () => {
      calls++
      return {
        rowsRead: 17,
        rowsWritten: 4,
        toArray: () => {
          if (fail) throw new Error('engine failure')
          return [{ value: 1 }]
        },
        *[Symbol.iterator]() {},
      }
    },
  },
  transactionSync: (run) => run(),
}
let measured: [number | undefined, number | undefined][] = []
let d = driver(
  held,
  undefined,
  (read, written) => measured.push([read, written]),
)
let stmt = select({ from: table('book') })

test('query pages stop draining the cursor and share the allowance until sent', async () => {
  let yielded = 0
  let storage: DurableStorage = {
    sql: {
      exec: (statement, ...params) => ({
        toArray: () => [],
        *[Symbol.iterator]() {
          let count = /\blimit\b/i.test(statement)
            ? Number(params.at(-1) ?? statement.match(/\blimit (\d+)/i)?.[1])
            : 10
          for (let i = 0; i < count; i++) {
            yielded++
            yield { body: 'x'.repeat(100) }
          }
        },
      }),
    },
    transactionSync: (run) => run(),
  }
  let db = driver(storage)
  let sent: () => void = () => {}
  let guard = queryMemory(
    () => storage,
    (answer, release) => {
      sent = release
      return answer
    },
    { page: 700, store: 900 },
  )
  let read = (limit?: number) =>
    guard(() =>
      Promise.resolve(Response.json(db.query(select({
        from: table('book'),
        limit: limit == null ? undefined : lit(limit),
      }))))
    )

  await assertRejects(() => read(), Error, 'Try .limit=2')
  equal(yielded, 3)
  equal((await (await read(2)).json()).length, 2)
  await assertRejects(() => read(2), Error, 'shared budget is 900 bytes')
  sent()
  equal((await (await read(2)).json()).length, 2)
  sent()
})

let commandStorage = durable()
let commands = 0
let commandExec = commandStorage.sql.exec.bind(commandStorage.sql)
commandStorage.sql.exec = (sql, ...params) => {
  commands++
  return commandExec(sql, ...params)
}
let commandDriver = driver(commandStorage)
commandDriver.query({
  t: 'create table',
  name: 'resultless',
  cols: [{ name: 'price', type: 'integer' }],
})
commandDriver.query(insert('resultless', { price: 1 }))

test('a resultless command changes its row with one engine operation', () => {
  commands = 0
  effect(commandDriver, {
    t: 'update',
    table: 'resultless',
    set: { price: val(2) },
  })
  equal(commands, 1)
  equal(
    commandDriver.query(select({
      cols: [col('price')],
      from: table('resultless'),
    })),
    [{ price: 2 }],
  )
})

test('a statement past the engine variable limit binds what it may and writes the rest', () => {
  let big = driver(durable())
  big.query({
    t: 'create table',
    name: 'many',
    cols: [{ name: 'n', type: 'integer' }, { name: 'label' }],
  })
  effect(big, insert('many', { n: 250, label: "it's" }))
  effect(big, insert('many', { n: 251, label: 'other' }))
  let wanted = Array.from({ length: 300 }, (_, i) => eq(col('n'), val(i)))
  equal(
    big.query(select({
      cols: [col('n')],
      from: table('many'),
      where: and(
        or(...wanted),
        eq(col('label'), val("it's")),
      ),
    })),
    [{ n: 250 }],
  )
})

test('SQL spans report billed cursor rows, including failures, in the request context', () => {
  equal(d.query(stmt), [{ value: 1 }])
  equal(calls, 2) // constructor pragma and the unobserved query
  let target = {}
  let entered: (string | undefined)[] = []
  let restore = installContext({
    get: () => undefined,
    run: (ctx, run) => {
      entered.push(ctx?.parent)
      return run()
    },
  })
  let capture = () =>
    record(target, () => {
      let c = ok(peek(target))
      return during(c.begin({ kind: 'request', name: 'request' }), () => {
        d.query(stmt)
        fail = true
        assertThrows(() => d.query(stmt), Error, 'engine failure')
      })
    })
  let captured: ReturnType<typeof capture>
  try {
    captured = capture()
  } finally {
    restore()
  }
  equal(entered, [captured.spans[0].id])
  equal(calls, 4)
  equal(measured, Array.from({ length: 4 }, () => [17, 4]))
  equal(captured.spans.map((e) => e.name), [
    'request',
    'book select',
    'book select',
  ])
  equal(captured.spans[0].counts, {
    statements: 2,
    rowsRead: 34,
    rowsWritten: 8,
  })
  equal(captured.spans[1].counts, {
    statements: 1,
    rowsRead: 17,
    rowsWritten: 4,
  })
  equal(captured.spans[2].counts, captured.spans[1].counts)
  equal(captured.spans[2].outcome, 'error')
})

test('an engine refusal names the statement it refused, without its values', () => {
  let refusing: DurableStorage = {
    sql: {
      exec: (sql) => {
        if (sql.startsWith('pragma')) return durable().sql.exec(sql)
        throw new Error('nested too deep: SQLITE_ERROR')
      },
    },
    transactionSync: (run) => run(),
  }
  let said = console.error, lines: unknown[][] = []
  console.error = (...line) => void lines.push(line)
  try {
    let e = assertThrows(() =>
      driver(refusing).query(
        select({ from: table('book'), where: eq(col('title'), val('Dune')) }),
      )
    ) as Error
    equal(e.message, 'nested too deep: SQLITE_ERROR')
    equal(e.cause, {
      statement: 'select * from "book" where "title" = ?',
      length: 38,
    })
    equal(lines.length, 1)
    ok(!JSON.stringify(lines).includes('Dune'))
  } finally {
    console.error = said
  }
})

// The code that ran the statement may answer the kill itself, so it is told
// where it is met (bug 00881102).
test('a statement that meets a kill for memory tells of it, and no other refusal does', () => {
  let words = ''
  let refusing: DurableStorage = {
    sql: {
      exec: (sql) => {
        if (sql.startsWith('pragma')) return durable().sql.exec(sql)
        throw new Error(words)
      },
    },
    transactionSync: (run) => run(),
  }
  let said = console.error, heard: string[] = []
  console.error = () => {}
  let stop = striking((e) => void heard.push(e.message))
  let kill = "Durable Object's isolate exceeded its memory limit and was reset."
  try {
    let d = driver(refusing)
    let meet = (message: string) => {
      words = message
      assertThrows(() => d.query(select({ from: table('book') })))
    }
    meet('nested too deep: SQLITE_ERROR')
    equal(heard, [])
    meet(kill)
    equal(heard, [kill])
    stop()
    meet(kill)
    equal(heard, [kill])
  } finally {
    stop()
    console.error = said
  }
})

test('a long refused statement shows its length, its start and its end', () => {
  let sent = ''
  let refusing: DurableStorage = {
    sql: {
      exec: (sql) => {
        if (sql.startsWith('pragma')) return durable().sql.exec(sql)
        sent = sql
        throw new Error('statement too long: SQLITE_TOOBIG')
      },
    },
    transactionSync: (run) => run(),
  }
  let said = console.error, lines: unknown[][] = []
  console.error = (...line) => void lines.push(line)
  try {
    let names = Array.from({ length: 200 }, (_, i) => `column_${i}_`)
    let e = assertThrows(() =>
      driver(refusing).query(
        select({
          from: table('book'),
          where: and(...names.map((name) => eq(col(name), lit('secret')))),
        }),
      )
    ) as Error
    let line = String(lines[0][2])
    equal(line, JSON.stringify(e.cause))
    ok(line.startsWith(`{"length":${sent.length},"statement":"select * from`))
    ok(line.includes('column_199_'))
    ok(!line.includes('column_100_'))
    ok(!line.includes('secret'))
    // The tracker keeps this much of a cause's JSON.
    ok(line.length <= 1_000)
  } finally {
    console.error = said
  }
})

// SQLite 3.54.1 alone refused this: a hundred subqueries in the WHERE before
// the one naming.
test('a statement that holds 100 cursors before it names a relation is answered', () => {
  let held = (n: number) =>
    select({
      with: [{
        name: 'c',
        q: select({ cols: [lit(1)] }),
        materialized: true,
      }],
      cols: [lit(1)],
      where: and(
        ...Array.from({ length: n }, () =>
          exists(select({
            cols: [lit(1)],
            from: from(select({ cols: [lit(1)] }), 's'),
          }))),
        exists(select({ cols: [lit(1)], from: table('c') })),
      ),
    })
  let d = driver(durable())
  for (let n of [10, 100, 200]) equal(d.query(held(n)).length, 1)
})

test('a write counts its affected rows and returns none, and a failed transaction rolls back', () => {
  using storage = durable()
  let sql = driver(storage)
  sql.query({
    t: 'create table',
    name: 'item',
    cols: [
      { name: 'id', type: 'integer', pk: true },
      { name: 'value', type: 'integer' },
    ],
  })
  sql.query({
    t: 'create table',
    name: 'audit',
    cols: [{ name: 'value', type: 'integer' }],
  })
  sql.query({
    t: 'create trigger',
    name: 'edited',
    on: 'item',
    timing: 'after',
    event: 'update',
    body: [{ t: 'insert', into: 'audit', cols: ['value'], rows: [[lit(1)]] }],
  })
  let run = sql.run!
  let update = {
    t: 'update' as const,
    table: 'item',
    set: { value: val(2) },
    where: eq(col('id'), val(1)),
  }
  let counts = [
    run(insert('item', { id: 1, value: 1 })),
    run({ ...insert('item', { id: 1 }), or: 'ignore' }),
    run(update),
  ]
  sql.query({ ...update, returning: [col('id')] })
  counts.push(
    run(update),
    run({ ...update, where: eq(col('id'), val(99)) }),
    run({ t: 'delete', from: 'item', where: eq(col('id'), val(1)) }),
    run({ t: 'delete', from: 'item' }),
  )
  assertThrows(
    () =>
      sql.tx!(() => {
        counts.push(run(insert('item', { id: 2, value: 3 })))
        counts.push(run({ ...update, where: eq(col('id'), val(2)) }))
        throw new Error('rollback')
      }),
    Error,
    'rollback',
  )
  equal(counts, [1, 0, 1, 1, 0, 1, 0, 1, 1])
  equal(sql.query(select({ from: table('item') })), [])
  equal(sql.query(select({ from: table('audit') })).length, 3)
})

test('a transaction that rolls back takes back the schema its first statements saw', () => {
  using storage = durable()
  let made = driver(storage)
  made.query({
    t: 'create table',
    name: 'item',
    cols: [{ name: 'id', type: 'integer', pk: true }],
  })
  // A store's fresh driver, whose first act is a transaction that alters a
  // table, reads the catalogue inside it and rolls back.
  let sql = driver(storage)
  let item = () => catalogue(sql).find((o) => o.name == 'item')?.sql ?? ''
  assertThrows(() =>
    sql.tx!(() => {
      sql.query({
        t: 'alter table',
        table: 'item',
        add: { name: 'mood', type: 'real' },
      })
      ok(item().includes('mood'))
      throw new Error('rollback')
    })
  )
  ok(!item().includes('mood'), item())
})

test('a branch keeps its SQL words when a release or another branch binds new words', () => {
  using storage = durable()
  let main = driver(storage)
  let branch = branchDriver(storage)
  let other = branchDriver(storage)
  let word = crypto.randomUUID()
  let v = loadVocab({
    $defs: {
      filing: {
        $id: `urn:uuid:${word}`,
        component: true,
        properties: { status: { type: 'string' } },
      },
    },
  })
  storeAs(branch, v)
  let before = revision(branch, 'schema')
  main.query({
    t: 'create table',
    name: word,
    cols: [{ name: 'entity', type: 'integer' }, {
      name: 'status',
      type: 'text',
    }],
  })
  ok(revision(branch, 'schema') > before)
  storeAs(main, loadVocab({}))
  storeAs(other, loadVocab({}))
  branch.query(insert('filing', { entity: 1, status: 'Filed' }))
  equal(
    branch.query(select({
      cols: [col('status')],
      from: table('filing'),
    })),
    [{ status: 'Filed' }],
  )
})
