import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { Interrupted } from '@yaks/tools/errors'
import { line, select, sweep } from './move.ts'

test('a store that fails is said, and the sweep goes on', async () => {
  let said: string[] = []
  let summary = await sweep({
    stores: ['a/x', 'b/y', 'directory'].map((at) => ({ store: at, at })),
    ask: (store) =>
      store == 'b/y' ? Promise.reject(new Error('503')) : Promise.resolve({
        store,
        rules: [{ mark: 'yak/store/now/1', rows: 3, moved: 3, batches: 1 }],
      }),
    pace: 0,
    out: (line) => said.push(line.replace(/ {2}\(\d+ms\)$/, '')),
    stopping: new AbortController().signal,
  })
  assertEquals(said, [
    'a/x  now/1  3 rows, 3 moved in 1 batches',
    'b/y  failed: 503',
    'directory  now/1  3 rows, 3 moved in 1 batches',
  ])
  assertEquals(summary.slice(0, 2), [
    '3 of 3 stores asked, 1 failed: b/y',
    '6 rows found',
  ])
})

test('a mover reports forwarded records apart from rows it visited', async () => {
  let rule = {
    mark: 'yak/store/forward/1' as const,
    rows: 5,
    moved: 5,
    batches: 1,
    forwarded: 2,
  }
  assertEquals(
    line('directory', rule),
    'directory  forward/1  5 rows, 5 moved in 1 batches, 2 forwarded',
  )
  assertEquals(
    line(
      'directory',
      {
        mark: rule.mark,
        live: true,
        moved: 5,
        forwarded: 2,
        done: '2026-12-14T10:00:00.000Z',
      },
    ),
    'directory  forward/1  done 2026-12-14, 5 moved, 2 forwarded',
  )
  let failed = {
    mark: rule.mark,
    live: true,
    moved: 5,
    forwarded: 2,
    failed: 'queue unavailable',
  }
  assertEquals(
    line('directory', failed),
    'directory  forward/1  failed after 5: queue unavailable, 2 forwarded',
  )
  let summary = await sweep({
    stores: [{ store: 'directory', at: 'directory' }],
    ask: () => Promise.resolve({ store: 'directory', rules: [rule] }),
    pace: 0,
    out: () => {},
    stopping: new AbortController().signal,
  })
  assertEquals(summary.slice(0, 3), [
    '1 of 1 stores asked, 0 failed',
    '5 rows found',
    '2 records forwarded',
  ])
})

test('a named rule no store rehearsed is said, never read as clean', async () => {
  let named = async (rule: string) =>
    (await sweep({
      stores: [{ store: 'a.1', at: 'a' }, { store: 'b.1', at: 'b' }],
      ask: (store) =>
        Promise.resolve({
          store,
          rules: store == 'b.1' && rule == 'yak/store/now/1'
            ? [{ mark: rule, rows: 0, moved: 0, batches: 1 }]
            : [],
        }),
      pace: 0,
      rule,
      out: () => {},
      stopping: new AbortController().signal,
    })).includes(`no store asked rehearsed ${rule}`)
  assertEquals(await named('yak/store/now/1'), false)
  assertEquals(await named('yak/store/nwo/1'), true)
})

test('mover selection keeps a physical handle reachable after display deduplication', () => {
  let directory = { store: 'yak/platform', at: 'directory' }
  let app = { store: 'ada/notes.123456', at: 'ada/notes' }
  let stores = [app, directory]
  for (let where of ['directory', 'yak/platform', 'yak']) {
    assertEquals(select(stores, where), [directory])
  }
  for (let where of ['ada', 'ada/notes', 'ada/notes.123456']) {
    assertEquals(select(stores, where), [app])
  }
  assertEquals(select(stores), stores)
  assertEquals(select(stores, 'absent'), [])
})

test('a sweep that stops names a --where that asks exactly the stores it never asked', async () => {
  // Two stores share a display address, and one address holds a space.
  let stores = [
    { store: 'a.1', at: 'a' },
    { store: 'b.1', at: 'b' },
    { store: 'b.2', at: 'b' },
    { store: 'b.3', at: 'b sample' },
  ]
  let stop = new AbortController()
  let sweeping = sweep({
    stores,
    ask: (store) => {
      if (store == 'a.1') stop.abort()
      return Promise.resolve({ store, rules: [] })
    },
    pace: 0,
    out: () => {},
    stopping: stop.signal,
  })
  let e = await sweeping.then(() => null, (e) => e)
  assertEquals(e instanceof Interrupted, true)
  let where = e.message.match(/ --where (\S+)$/)![1]
  assertEquals(
    e.message.startsWith(
      'the sweep stopped: 1 of 4 stores asked, 0 failed, 3 never asked.',
    ),
    true,
  )
  assertEquals(select(stores, where), stores.slice(1))
})

test('a sweep says which stores keep no kind', async () => {
  let said: string[] = []
  let summary = await sweep({
    stores: [{ store: 'a.1', at: 'a' }, { store: 'b.1', at: 'b' }],
    ask: (store) =>
      Promise.resolve({
        store,
        kind: store == 'a.1' ? 'app' : null,
        rules: [],
      }),
    pace: 0,
    out: (l) => said.push(l),
    stopping: new AbortController().signal,
  })
  assertEquals(said.map((l) => l.endsWith('no kind')), [false, true])
  assertEquals(summary.includes('1 stores keep no kind'), true)
})
