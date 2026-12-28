// What memory keeps of a file when another connection commits: the entities
// that connection wrote are read again, and nothing else.
import { equal, test, throws } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { col, eq, select, sub, table, val } from '@yaks/sql'
import { storage } from './mod.ts'
import { open } from './db.ts'
import { get } from './read.ts'
import { memoized } from './memo.ts'
import { mem } from './testing.ts'
import { needsLog } from './archive.ts'
import { follows } from './written.ts'
import { meta, SCHEMA } from './meta.ts'

let vocab = loadVocab([{
  $defs: {
    player: {
      component: true,
      type: 'object',
      properties: { active: { type: 'boolean' } },
    },
    position: {
      component: true,
      type: 'object',
      properties: { x: { type: 'number' } },
    },
  },
}])

// Two connections to one file, `a` reading through memory and `b` writing
// raw statements, with the eids each of a's reads went to storage for.
let file = (unlogged: string[] = []) => {
  let path = `${Deno.makeTempDirSync()}/graph.db`
  let a = open(path), b = open(path), store = storage(a, vocab)
  store.install()
  store.raise()
  for (let name of unlogged) {
    for (let event of ['insert', 'update', 'delete']) {
      a.query({ t: 'drop', kind: 'trigger', name: `written_${name}_${event}` })
    }
  }
  storage(b, vocab).tx((tx) =>
    tx.patch([
      { entity: { eid: 'hero' }, player: { active: true }, position: { x: 0 } },
      { entity: { eid: 'other' }, player: { active: true } },
    ])
  )
  let memo = memoized(a, vocab), asked: string[][] = []
  let read = (eids: string[]) => {
    asked.length = 0
    let found = memo.get((ids, comps) => {
      asked.push(ids)
      return get(a, vocab, ids, {}, comps)
    }, eids).map((b) => [b.player, b.position])
    return { found, asked: [...asked] }
  }
  // Every statement a case runs is prepared before it is timed.
  a.query({ t: 'begin' })
  a.query(set('position', 'hero', { x: 0 }))
  read(['hero', 'other'])
  a.query({ t: 'rollback' })
  read(['hero', 'other'])
  b.query(set('player', 'hero', { active: true }))
  read(['hero', 'other'])
  b.query(set('position', 'hero', { x: 0 }))
  read(['hero', 'other'])
  return { a, b, read }
}

// A statement setting `comp` of the entity `eid`.
let set = (
  comp: string,
  eid: string,
  values: Record<string, number | boolean>,
) => ({
  t: 'update' as const,
  table: comp,
  set: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, val(v)])),
  where: eq(
    col('entity'),
    sub(select({
      cols: [col('id')],
      from: table('entity'),
      where: eq(col('eid'), val(eid)),
    })),
  ),
})

// Statements erasing the entity `eid`, spine and all, as a prune does.
let erase = (b: ReturnType<typeof open>, eid: string) => {
  let id = Number(
    b.query(select({
      cols: [col('id')],
      from: table('entity'),
      where: eq(col('eid'), val(eid)),
    }))[0].id,
  )
  for (let comp of ['player', 'position']) {
    b.query({ t: 'delete', from: comp, where: eq(col('entity'), val(id)) })
  }
  b.query({ t: 'delete', from: 'entity', where: eq(col('id'), val(id)) })
  return id
}

let named = file(), unlogged = file(['position']), rolled = file()
let pruned = file(), taken = file(), renamed = file()

test('another connection that wrote one entity has only it read again', () => {
  named.b.query(set('player', 'other', { active: false }))
  equal(named.read(['hero', 'other']), {
    found: [[{ active: true }, { x: 0 }], [{ active: false }, undefined]],
    asked: [['other']],
  })
})

test('an entity another connection pruned is let go, and only it', () => {
  erase(pruned.b, 'other')
  equal(pruned.read(['hero', 'other']), {
    found: [[{ active: true }, { x: 0 }]],
    asked: [['other']],
  })
})

test('an entity pruned is let go though another took its id', () => {
  let { b, read } = taken
  let id = erase(b, 'other')
  b.query({
    t: 'insert',
    into: 'entity',
    cols: ['id', 'eid'],
    rows: [[val(id), val('heir')]],
  })
  equal(read(['hero', 'other']), {
    found: [[{ active: true }, { x: 0 }]],
    asked: [['other']],
  })
})

test('an eid that moved lets every entity go', () => {
  renamed.b.query({
    t: 'update',
    table: 'entity',
    set: { eid: val('renamed') },
    where: eq(col('eid'), val('other')),
  })
  equal(renamed.read(['hero', 'other']), {
    found: [[{ active: true }, { x: 0 }]],
    asked: [['hero', 'other']],
  })
})

test('a write to a table the log does not follow lets every entity go', () => {
  unlogged.b.query(set('position', 'hero', { x: 2 }))
  equal(unlogged.read(['hero']).found, [[{ active: true }, { x: 2 }]])
})

// The log rows a transaction wrote and read before it rolled back are gone,
// and the next writer's rows take their places.
test('what a rolled-back transaction read of the log is read again', () => {
  let { a, b, read } = rolled
  b.query(set('position', 'hero', { x: 1 }))
  a.query({ t: 'begin' })
  a.query(set('position', 'hero', { x: 5 }))
  read(['other'])
  a.query({ t: 'rollback' })
  read(['hero'])
  b.query(set('position', 'hero', { x: 7 }))
  equal(read(['hero']).found, [[{ active: true }, { x: 7 }]])
})

// A read of more entities than a quarter of what memory keeps (one for every
// 2 KiB) is a scan, and not kept; memory given more keeps more.
let mob = Array.from({ length: 20 }, (_, i) => `mob-${i}`)
let bundles = mob.map((eid): Bundle => ({
  entity: { eid },
  position: { x: 1 },
}))
let twice = (memory: number) => {
  let memo = memoized(mem(), vocab, {}, memory), reads = 0
  let read = () => memo.get(() => (reads++, bundles), mob)
  read()
  read()
  return reads
}

test('a read too large for what memory keeps is read again', () => {
  equal(twice(64 << 10), 2)
})

test('memory given more keeps a larger read', () => {
  equal(twice(256 << 10), 1)
})

// A store on a file, the kinds of statement its connection has said, and
// another connection to the same file.
let doored = () => {
  let path = `${Deno.makeTempDirSync()}/graph.db`
  let a = open(path), b = open(path), said: string[] = []
  let query = a.query
  a.query = (s) => (said.push(s.t), query(s))
  let store = storage(a, vocab)
  store.install()
  store.raise()
  store.tx((tx) =>
    tx.patch([
      { entity: { eid: 'hero' }, player: { active: true }, position: { x: 0 } },
    ])
  )
  let look = (eids: string[], comps?: string[]) => {
    said.length = 0
    let found = (store.get(eids, comps) as Bundle[])
      .map((b) => [b.entity.eid, b.player, b.position])
    return { found, began: said.includes('begin') }
  }
  look(['hero', 'nobody'])
  look(['hero', 'nobody'])
  return { a, b, store, look }
}

let held = doored(), moved = doored(), inside = doored()

test('a lookup memory holds opens no transaction', () => {
  equal(held.look(['hero', 'nobody']), {
    found: [['hero', { active: true }, { x: 0 }]],
    began: false,
  })
  equal(held.look(['hero'], ['position']), {
    found: [['hero', undefined, { x: 0 }]],
    began: false,
  })
})

test('a held lookup sees what another connection committed', () => {
  moved.b.query(set('position', 'hero', { x: 5 }))
  equal(moved.look(['hero']), {
    found: [['hero', { active: true }, { x: 5 }]],
    began: true,
  })
  equal(moved.look(['hero']).began, false)
})

test('a held lookup sees an open write, and forgets it on rollback', async () => {
  let { store, look } = inside, seen: unknown
  await throws(() =>
    store.tx((tx) => {
      tx.patch([{ entity: { eid: 'hero' }, position: { x: 9 } }])
      seen = look(['hero']).found
      throw new Error('undone')
    }), 'undone')
  equal(seen, [['hero', { active: true }, { x: 9 }]])
  equal(look(['hero']).found, [['hero', { active: true }, { x: 0 }]])
})

let modes = (...values: string[]) =>
  loadVocab([{
    $defs: {
      player: {
        component: true,
        type: 'object',
        properties: { mode: { type: 'string', enum: values } },
      },
    },
  }])

// A file whose `player` table an install rebuilt, its enum having grown.
let widened = () => {
  let driver = open(`${Deno.makeTempDirSync()}/graph.db`)
  let was = storage(driver, modes('x'))
  was.install()
  was.tx((tx) => tx.patch([{ entity: { eid: 'hero' }, player: { mode: 'x' } }]))
  let store = storage(driver, modes('x', 'y'))
  store.install()
  return { driver, store }
}

test('a table an install rebuilds is still followed by the log', () => {
  let { driver, store } = widened()
  equal(follows(driver, ['player']), true)
  store.tx((tx) =>
    tx.patch([{ entity: { eid: 'hero' }, player: { mode: 'y' } }])
  )
  driver.close?.()
})

test('work needing the log names each table it misses, as a property', () => {
  let { driver } = widened()
  driver.query({ t: 'drop', kind: 'trigger', name: 'written_player_update' })
  let refused: unknown
  try {
    needsLog(driver, [{ comp: 'player', prop: 'mode' }], 'erasing files')
  } catch (e) {
    refused = { ...(e as Error) }
  }
  equal(refused, { unlogged: ['player'] })
  driver.close?.()
})

test('a file an older install left unfollowed gets its triggers back', () => {
  let { driver } = widened()
  driver.query({ t: 'drop', kind: 'trigger', name: 'written_player_update' })
  meta(driver).set(SCHEMA, 'an older print')
  storage(driver, modes('x', 'y')).install()
  equal(follows(driver, ['player']), true)
  driver.close?.()
})
