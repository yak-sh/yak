// An object's SQL is counted where it runs: a scan and a runaway are told as
// they happen, and an object that refuses stops until its window ends.
import { equal, ok, test } from '@yaks/testing'
import { assertRejects, assertThrows } from '@std/assert'
import { col, compile, insert, notNull, select, table } from '@yaks/sql'
import { parse } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import {
  bounded,
  ceiling,
  heaviest,
  LOAD,
  loaded,
  meter,
  type Options,
  Stopped,
} from './ceiling.ts'
import { driver, type DurableStorage, freely } from './sql.ts'
import { queryMemory, QueryPage } from './query-memory.ts'
import { durable } from './testing.ts'

// A ceiling on a clock the test moves, and what it told.
let bound = (options: Options = {}) => {
  let clock = { at: 0 }
  let told: string[] = []
  let c = ceiling({
    windows: [
      { ms: 60_000, read: 1_000_000, written: 1_000 },
      { ms: 3_600_000, read: 3_000_000, written: 3_000 },
    ],
    now: () => clock.at,
    report: (e, { fault, tags }) =>
      told.push(`${e.name} ${fault.split('|')[1]} ${tags.window ?? tags.rows}`),
    ...options,
  })
  let ran = (rowsRead: number, returned = rowsRead, rowsWritten = 0) =>
    c.count({ shape: () => 'select "t"', rowsRead, rowsWritten, returned })
  return { c, clock, told, ran }
}

test('a statement that reads far more than it returns is told once an hour', () => {
  let { clock, told, ran } = bound()
  ran(99_999, 0)
  ran(200_000, 5_000)
  equal(told, [])
  ran(200_000, 3)
  ran(200_000, 3)
  equal(told.length, 1)
  ok(told[0].startsWith('Scan '))
  ok(told[0].endsWith(' 200000'))
  clock.at = 3_600_000
  ran(200_000, 3)
  equal(told.length, 2)
})

test("a scan's report keeps its statement past a reader's screen", () => {
  let told: (string | undefined)[] = []
  let c = ceiling({
    now: () => 0,
    report: (_, { tags }) => told.push(tags.statement),
  })
  let screened = `select "eid" from (${'screen '.repeat(100)}) order by "id"`
  c.count({
    shape: () => screened,
    rowsRead: 200_000,
    rowsWritten: 0,
    returned: 1,
  })
  equal(told, [screened])
})

let vocab = loadVocab({
  $defs: {
    effect: {
      component: true,
      properties: { state: { type: 'string', index: true } },
    },
  },
})

// Cursor costs and answers supplied by the runtime, through the driver door.
let aggregate = (rows: { n: number }[]) => {
  let read = 0, told: string[] = []
  let held: DurableStorage = {
    sql: {
      exec: () => ({
        rowsRead: read,
        rowsWritten: 0,
        toArray: () => rows,
        *[Symbol.iterator]() {},
      }),
    },
    transactionSync: (run) => run(),
  }
  bounded(held, {
    windows: [{ ms: 60_000, read: 1_000_000, written: 1_000 }],
    report: (error) => told.push(error.name),
  })
  let sql = driver(held)
  read = 146_266
  return { sql, told }
}

for (let line of ['.effect.state=done .count', '.effect .tally=effect.state']) {
  let rows = line.endsWith('.count')
    ? [{ n: 48_755 }]
    : [{ n: 40_000 }, { n: 8_755 }]
  let { sql, told } = aggregate(rows)
  let query = compile(parse(line), vocab)
  test(`${line} represents its counted inputs without losing billed rows`, () => {
    equal(sql.query(query), rows)
    equal(told, [])
    for (let i = 0; i < 6; i++) sql.query(query)
    equal(told, ['Runaway'])
  })
}

for (let n of [0, 3]) {
  let { sql, told } = aggregate([{ n }])
  let query = compile(parse('.effect.state=done .count'), vocab)
  test(`an aggregate with ${n} matches still reports excess input reads`, () => {
    sql.query(query)
    equal(told, ['Scan'])
  })
}

test('an analysis or an index build reads every row it weighs, and is no scan', () => {
  let { sql, told } = aggregate([])
  sql.query({ t: 'analyze', table: 'effect' })
  sql.query({
    t: 'create index',
    name: 'effect_state',
    on: 'effect',
    cols: [col('state')],
    where: notNull(col('state')),
  })
  equal(told, [])
  sql.query(select({ from: table('effect') }))
  equal(told, ['Scan'])
})

test('a page the read budget stops returned the rows it yielded, and is no scan', async () => {
  let read = 0, told: string[] = []
  let held: DurableStorage = {
    sql: {
      exec: () => ({
        rowsRead: read,
        rowsWritten: 0,
        toArray: () => [],
        *[Symbol.iterator]() {
          for (let i = 0; i < 100_000; i++) yield { eid: 'e'.repeat(36) }
        },
      }),
    },
    transactionSync: (run) => run(),
  }
  bounded(held, { report: (error) => told.push(error.name) })
  let sql = driver(held)
  read = 108_536
  let page = queryMemory(() => held, (answer) => answer)
  await assertRejects(
    () => page(() => Response.json(sql.query(select({ from: table('t') })))),
    QueryPage,
  )
  equal(told, [])
})

test('an object past a window is told once and takes nothing until it ends', () => {
  let { c, clock, told, ran } = bound({ refuse: true })
  ran(600_000)
  c.admit(false)
  ran(600_000)
  ran(600_000)
  equal(told, ['Runaway read 1 min'])
  let refused = assertThrows(() => c.admit(false), Stopped)
  ok(refused.message.includes('1,000,000 rows in a 1 min window'))
  ok(refused.message.includes('1,800,000 rows read'))
  equal(refused.retry, { after: 60_000, defer: true })
  equal(refused.status, 429)
  assertThrows(() => c.admit(true), Stopped)
  clock.at = 45_000
  equal(c.stopped(), 15_000)
  clock.at = 60_000
  c.admit(false)
  // The hour holds what its minutes spent: 1.8 million, then 1.5 more.
  ran(900_000)
  clock.at = 61_000
  ran(600_000)
  equal(told, ['Runaway read 1 min', 'Runaway read 1 min', 'Runaway read 1 h'])
  let hour = assertThrows(() => c.admit(false), Stopped)
  ok(hour.message.includes('3,000,000 rows in a 1 h window'))
  ok(hour.message.includes('3,300,000 rows read'))
  ok(hour.message.includes('try again in 3539 s'))
  clock.at = 120_000
  equal(c.stopped(), 3_480_000)
})

test('past its written rows an object still reads, and keeps what it must', () => {
  let { c, told, ran } = bound({ refuse: true })
  ran(0, 0, 1_001)
  equal(told, ['Runaway written 1 min'])
  c.admit(false)
  assertThrows(() => c.admit(true), Stopped)
  equal(c.free(() => (c.admit(true), 'kept')), 'kept')
  equal(c.stopped(false), 0)
})

test('work a stopped object runs free takes statements across its awaits, and what it leaves behind does not', async () => {
  let { c, ran } = bound({ refuse: true })
  ran(0, 0, 1_001)
  let later: Promise<void> | undefined
  let kept = await c.free(async () => {
    await Promise.resolve()
    c.admit(true)
    later = new Promise((r) => setTimeout(r, 0)).then(() => c.admit(true))
    return 'kept'
  })
  equal(kept, 'kept')
  await assertRejects(() => later!, Stopped)
  assertThrows(() => c.admit(true), Stopped)
})

test('work an object takes stops nothing, spends no window and is told only as a scan', async () => {
  let { c, told, ran } = bound({ refuse: true })
  ran(0, 0, 1_001)
  await c.take(async () => {
    await Promise.resolve()
    c.admit(true)
    ran(0, 0, 1_000_000)
    ran(200_000, 3)
    c.free(() => ran(0, 0, 1_001))
  })
  equal(told.map((t) => t.split(' ')[0]), ['Runaway', 'Scan', 'Runaway'])
  equal([c.spent()[0].read, c.spent()[0].written], [0, 1_001])
})

test('an object that does not refuse is told and goes on', () => {
  let { c, told, ran } = bound()
  ran(2_000_000)
  equal(told, ['Runaway read 1 min'])
  c.admit(true)
  equal([c.stopped(), c.refusal()], [0, null])
})

test('an object spared after it stopped takes every statement again', () => {
  let { c, ran } = bound({ refuse: true })
  ran(2_000_000)
  ok(c.refusal(false) instanceof Stopped)
  c.spare()
  c.admit(false)
  equal(c.stopped(), 0)
})

// A storage whose every statement costs what `cost` says, bounded by a
// minute of 1,000 rows read and 10 written, and what its ceiling told.
let storage = () => {
  let cost = { rowsRead: 0, rowsWritten: 0 }
  let held: DurableStorage = {
    sql: {
      exec: () => ({ ...cost, toArray: () => [], *[Symbol.iterator]() {} }),
    },
    transactionSync: (run) => run(),
  }
  let told: string[] = []
  bounded(held, {
    windows: [{ ms: 60_000, read: 1_000, written: 10 }],
    now: () => 0,
    report: (e, { tags }) => told.push(`${e.name} ${tags.statement}`),
    refuse: true,
  })
  return { held, told, costs: (c: typeof cost) => void (cost = c) }
}

test('every driver over one storage counts against its one ceiling', () => {
  let { held, told, costs } = storage()
  let a = driver(held), b = driver(held)
  costs({ rowsRead: 600, rowsWritten: 0 })
  a.query(select({ from: table('book') }))
  b.query(select({ from: table('book') }))
  equal(told, ['Runaway undefined'])
  assertThrows(() => a.query(select({ from: table('book') })), Stopped)
  let keep = insert('kept', { v: 'x' })
  assertThrows(() => b.query(keep), Stopped)
  bounded(held).free(() => b.query(keep))
})

test('what an object runs freely is told and leaves it taking writes', () => {
  let { held, told, costs } = storage()
  costs({ rowsRead: 0, rowsWritten: 20 })
  freely(held).query(insert('copied', { v: 'x' }))
  freely(held).query(insert('copied', { v: 'y' }))
  equal(told.length, 1)
  ok(told[0].startsWith('Runaway '))
  costs({ rowsRead: 0, rowsWritten: 1 })
  driver(held).query(insert('kept', { v: 'x' }))
  equal(bounded(held).stopped(true), 0)
})

test('an object that spent nothing takes every statement, whatever its clock reads', () => {
  let { c, clock } = bound({ refuse: true })
  clock.at = -1
  equal([c.stopped(), c.stopped(true)], [0, 0])
})

// One object's storage, and each instance of it as it starts: a minute of
// 1,000 rows read and 10 written, on a clock the case moves, and how often
// the object kept its windows.
let lasting = () => {
  let held = durable(), clock = { at: 0 }, told: string[] = [], kept = 0
  let tags: Record<string, string>[] = []
  let put = held.kv.put
  held.kv.put = (key, value) => (kept++, put(key, value))
  let instance = () => {
    let c = bounded(held, {
      windows: [{ ms: 60_000, read: 1_000, written: 10 }],
      now: () => clock.at,
      report: (e, t) => (told.push(`${e.name} ${t.fault}`), tags.push(t.tags)),
      refuse: true,
    })
    let ran = (rowsRead: number, rowsWritten = 0) =>
      c.count({ shape: () => 'spent', rowsRead, rowsWritten, returned: 0 })
    return { c, ran }
  }
  return { held, clock, told, tags, instance, kept: () => kept }
}

test("a restarted object's runaway tells what the earlier instance spent apart from what it cannot name", async () => {
  let { instance, tags } = lasting()
  instance().ran(0, 6)
  await null
  instance().ran(0, 5)
  equal(tags.map((t) => [t.unnamed, t.earlier]), [[
    '5 rows written by statements too small or too many to name',
    '6 rows written before this instance began',
  ]])
})

test('an object stopped before its instance ended is stopped after it', async () => {
  let { held, clock, told, instance } = lasting()
  let { ran } = instance()
  // The statement that passes the window unwinds its own transaction.
  assertThrows(() =>
    held.transactionSync(() => {
      ran(0, 11)
      throw new Error('stopped')
    })
  )
  await null
  clock.at = 15_000
  let { c, ran: again } = instance()
  equal(c.stopped(true), 45_000)
  again(0, 1)
  equal(told, ['Runaway runaway|written'])
})

test("a restarted object's lanes go on where they stood", async () => {
  let { instance } = lasting()
  let { c, ran } = instance()
  c.lane('intake', () => ran(0, 3))
  await null
  equal(instance().c.under(0.25, 0, 'intake'), 60_000)
})

test("finishing a run spends its lane's share even when its write must proceed", async () => {
  let { instance } = lasting()
  let { c, ran } = instance()
  await c.lane('drain', async () => {
    ran(0, 2)
    await c.free(async () => {
      await null
      c.admit(true)
      ran(0, 3)
    })
  })
  equal(c.under(0.5, 0, 'drain'), 60_000)
  equal(c.stopped(), 0)
  equal(c.spent()[0].written, 2)
  equal(instance().c.under(0.5, 0, 'drain'), 60_000)
})

test('an object restarted half way through a window spends only the rest of it', async () => {
  let { instance } = lasting()
  instance().ran(600)
  await null
  let { c, ran } = instance()
  ran(500)
  equal(c.stopped(), 60_000)
})

test('an object keeps its windows only as they pass half, and all, of what they may', async () => {
  let { clock, instance, kept } = lasting()
  let { ran } = instance()
  for (let i = 0; i < 4; i++) ran(100)
  await null
  equal(kept(), 0)
  for (let i = 0; i < 20; i++) (ran(100), await null)
  equal(kept(), 2)
  clock.at = 60_000
  let { c } = instance()
  equal(c.stopped(), 0)
})

test("a lane's share is of its own rows, and its rows still count toward the object's", async () => {
  let { c, ran } = bound()
  c.lane('drain', () => ran(0, 0, 400))
  equal(c.under(0.25, 0, 'intake'), 0)
  equal(c.under(0.25), 60_000)
  equal(c.under(0.25, 0, 'drain'), 60_000)
  // Across awaits, until the work settles.
  await c.lane('intake', async () => {
    await Promise.resolve()
    ran(0, 0, 250)
  })
  ran(0, 0, 100)
  equal(c.under(0.25, 0, 'intake'), 60_000)
  equal(c.under(0.5, 0, 'drain'), 0)
  ran(0, 0, 250)
  equal(c.stopped(), 0)
  equal(c.spent()[0].written, 1_000)
})

test('work that can wait is told how long until every window is under its share', () => {
  let { c, clock, ran } = bound()
  equal(c.under(0.5), 0)
  ran(0, 0, 499)
  equal(c.under(0.5), 0)
  ran(0, 0, 1)
  equal(c.under(0.5), 60_000)
  clock.at = 60_000
  equal(c.under(0.5), 0)
  // The hour holds what its minutes spent.
  ran(0, 0, 1_000)
  clock.at = 120_000
  equal(c.under(0.5), 3_480_000)
})

test('paced work regains capacity within its window and keeps the full window limit', () => {
  let { c, clock, ran } = bound({
    windows: [{ ms: 3_600_000, read: 6_000_000, written: 12_000 }],
  })
  let wait = (written = 0) => c.under(0.5, written, 'intake', 60_000)
  equal(wait(), 0)
  c.lane('intake', () => ran(0, 0, 200))
  equal(wait(), 60_000)
  equal(wait(100), 120_000)
  equal(c.under(0.5, 0, 'drain', 60_000), 0)
  clock.at = 60_000
  equal(wait(), 0)
  c.lane('intake', () => ran(0, 0, 5_800))
  equal(wait(), 3_540_000)
  clock.at = 3_600_000
  equal(wait(), 0)
})

test('a written runaway names what wrote, never statements that only read', () => {
  let told: Record<string, string>[] = []
  let c = ceiling({
    windows: [{ ms: 60_000, read: 1e9, written: 100 }],
    now: () => 0,
    report: (_, { tags }) => told.push(tags),
  })
  c.count({
    shape: () => 'select',
    rowsRead: 5_000,
    rowsWritten: 0,
    returned: 1,
  })
  for (let i = 0; i < 11; i++) {
    c.count({
      shape: () => 'delete',
      rowsRead: 0,
      rowsWritten: 10,
      returned: 0,
    })
  }
  equal(told.map((t) => [t.statements, t.unnamed]), [[
    '[]',
    '110 rows written by statements too small or too many to name',
  ]])
})

// The faults told when each group of statements passes a minute of its own.
let faults = (
  ...minutes: [shape: string, rows: number, times?: number][][]
) => {
  let at = 0, told: string[] = []
  let c = ceiling({
    windows: [{ ms: 60_000, read: 1_000_000, written: 1_000 }],
    now: () => at,
    report: (_, { fault }) => told.push(fault),
  })
  for (let minute of minutes) {
    for (let [shape, rowsRead, times = 1] of minute) {
      for (let i = 0; i < times; i++) {
        c.count({
          shape: () => shape,
          rowsRead,
          rowsWritten: 0,
          returned: rowsRead,
        })
      }
    }
    at += 60_000
  }
  return told
}

test('a runaway is filed under the statement that ran away', () => {
  let [a, again, b] = faults(
    [['small', 2_000], ['a', 2_000_000]],
    [['a', 1_500_000]],
    [['a', 5_000], ['b', 2_000_000]],
  )
  ok(a.startsWith('runaway|read|'))
  equal(again, a)
  ok(b.startsWith('runaway|read|'))
  ok(b != a)
})

test('a runaway of statements too small to name is filed under none', () => {
  equal(faults([['a', 5_000], ['tiny', 999, 1_000]]), ['runaway|read'])
})

// A ceiling whose rows past a window are bought, and what it was asked.
let paying = (
  answer: (kind: string, rows: number) => true | string | Error,
) => {
  let asked: string[] = []
  let b = bound({
    refuse: true,
    pay: (kind, rows) => {
      asked.push(`${kind} ${rows}`)
      let a = answer(kind, rows)
      return a instanceof Error ? Promise.reject(a) : Promise.resolve(a)
    },
  })
  let wrote = (rows: number) => b.ran(0, 0, rows)
  let settle = () => new Promise((done) => setTimeout(done, 0))
  return { ...b, asked, wrote, settle }
}

test('rows past a window its payer buys stop nothing and are told as no runaway', async () => {
  let { c, told, asked, wrote, settle } = paying(() => true)
  wrote(900)
  equal(asked, [])
  wrote(900)
  await settle()
  equal(asked, ['written 800'])
  equal([c.stopped(true), told], [0, []])
  wrote(500)
  await settle()
  equal(asked, ['written 800'])
  wrote(600)
  await settle()
  equal(asked, ['written 800', 'written 1100'])
  c.admit(true)
})

test("a payer's refusal stops writes until the window ends, with its reason", async () => {
  let { c, clock, wrote, settle } = paying(() => 'the budget is spent')
  wrote(2_100)
  await settle()
  let stop = c.refusal(true)!
  ok(stop instanceof Stopped)
  equal(stop.message, 'the budget is spent — try again in 60 s')
  equal(c.stopped(false), 0)
  clock.at = 60_000
  equal(c.stopped(true), 0)
})

test('a payer that fails is asked again for the same rows at the next step', async () => {
  let fail = true
  let { c, asked, wrote, settle } = paying(() =>
    fail ? new Error('directory unreachable') : true
  )
  let error = console.error
  console.error = () => {}
  try {
    wrote(2_000)
    await settle()
    equal(c.stopped(true), 0)
    fail = false
    wrote(500)
    await settle()
    equal(asked, ['written 1000', 'written 1500'])
  } finally {
    console.error = error
  }
})

test('free work is never bought', async () => {
  let { c, asked, wrote, settle } = paying(() => true)
  c.free(() => wrote(5_000))
  await settle()
  equal(asked, [])
})

test("a meter counts its own work's rows, not what the object ran meanwhile", async () => {
  let { c, ran } = bound()
  let outer = meter(), inner = meter()
  let other = Promise.resolve().then(() => ran(500))
  await c.metered(async () => {
    ran(10)
    await c.metered(async () => {
      await Promise.resolve()
      ran(3, 3, 2)
    }, inner)
    await other
  }, outer)
  ran(1000)
  equal(inner, { read: 3, written: 2, bytes: 0 })
  equal(outer, { read: 13, written: 2, bytes: 0 })
  equal(c.spent().at(-1)?.read, 1513)
})

test('the counted rows never turn back to zero with a window', () => {
  let { c, ran } = bound()
  ran(10)
  let before = c.counted().read
  c.metered(() => {
    ran(5)
    c.resume()
    ran(7)
  }, meter())
  equal(c.counted().read - before, 12)
})

test('a meter names the statements that loaded much at once, the heaviest first', () => {
  let { c } = bound()
  let m = meter()
  let ran = (shape: string, bytes: number) =>
    c.count({
      shape: () => shape,
      rowsRead: 1,
      rowsWritten: 0,
      returned: 1,
      bytes,
    })
  c.metered(() => {
    ran('small', LOAD - 1)
    ran('big', LOAD)
    ran('big', LOAD)
    ran('bigger', 3 * LOAD)
    for (let i = 0; i < 20; i++) ran(`other ${i}`, LOAD)
  }, m)
  equal(loaded(m, 2), [
    { shape: 'bigger', calls: 1, rows: 1, bytes: 3 * LOAD },
    { shape: 'big', calls: 2, rows: 2, bytes: 2 * LOAD },
  ])
  equal(loaded(m, 99).some((l) => l.shape == 'small'), false)
})

test('a named meter keeps the shapes of the statements that read its rows', async () => {
  let { c } = bound()
  let ran = (shape: string, rowsRead: number) =>
    c.count({ shape: () => shape, rowsRead, rowsWritten: 0, returned: 1 })
  let outer = meter(true), plain = meter()
  await c.metered(async () => {
    ran('select "entry"', 400_000)
    await c.metered(async () => {
      await Promise.resolve()
      ran('select "entry"', 100_000)
      ran('select "call"', 5_000)
      ran('select "tiny"', 10)
    }, plain)
  }, outer)
  ran('select "elsewhere"', 900_000)
  equal(heaviest(outer), [
    { shape: 'select "entry"', calls: 2, read: 500_000 },
    { shape: 'select "call"', calls: 1, read: 5_000 },
    { shape: 'select "tiny"', calls: 1, read: 10 },
  ])
  equal(outer.read, 505_010)
  equal(plain, { read: 105_010, written: 0, bytes: 0 })
  equal(heaviest(plain), [])
})

// A drain read 455k rows and its line named no statement: each was under
// the 1,000 rows a window names (bug 39d70e26).
test('a named meter names many small statements of one shape', async () => {
  let { c } = bound()
  let m = meter(true)
  await c.metered(() => {
    for (let i = 0; i < 1_000; i++) {
      c.count({
        shape: () => 'select "note"',
        rowsRead: 400,
        rowsWritten: 0,
        returned: 1,
      })
    }
    c.count({
      shape: () => 'select "once"',
      rowsRead: 900,
      rowsWritten: 0,
      returned: 1,
    })
  }, m)
  equal(heaviest(m, 1), [{
    shape: 'select "note"',
    calls: 1_000,
    read: 400_000,
  }])
})

test('a named meter keeps a statement past its columns', async () => {
  let { c } = bound()
  let m = meter(true)
  let shape = `select ${'"column", '.repeat(100)}"eid" from "entry" where ?`
  await c.metered(
    () =>
      c.count({
        shape: () => shape,
        rowsRead: 20_000,
        rowsWritten: 0,
        returned: 1,
      }),
    m,
  )
  equal(heaviest(m), [{ shape, calls: 1, read: 20_000 }])
})
