// The page keeps what the world grows as rows of its own graph: read back as
// grown, never sent, read by a worker over a port, and let go oldest first.
import { adopt, type Patch, patchOf } from '@yaks/voxel/ground'
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { client } from '@yaks/client'
import { remote, serve } from '@yaks/threads/graph'
import { loadVocab } from '@yaks/vocab'
import ground from './ground-vocab.json' with { type: 'json' }
import {
  borrow,
  borrowMemos,
  fillMemos,
  packMemo,
  scenery,
  shelves,
} from './kept.ts'
import { inMemory, memos, useMemos } from './memos.ts'
import { chunk } from './chunks.ts'
import { seedDesigns } from './designs_fixture.ts'
import { streets } from './streets.ts'
import {
  builtOf,
  flat,
  keepIn,
  refreshTerrain,
  roadsToLay,
  vale,
  wallsNear,
  waysNear,
} from './terrain.ts'
import type { Road } from './ways.ts'
import { course } from '@yaks/game'

let page = () => {
  let sent: unknown[] = []
  let c = client(loadVocab([ground]), [], {
    url: 'https://vale.example/api',
    connect: null,
    fetch: (request) => {
      sent.push(request.url)
      return new Response('[]')
    },
    vault: false,
    wireVault: false,
    page: false,
  })
  return { c, sent }
}

// Flat ground is cheap to grow; every grid is filled so each one round-trips.
let patch = (ci: number, ck: number, voxel = 1): Patch => {
  let p = flat(5, [], [], voxel).grow(ci, ck)
  let low = p.layers[0].map((h) => h - 2)
  let span = new Int16Array(p.n * p.n)
  span[3] = 41
  p.hue.fill(0.5)
  return { ...p, layers: [p.layers[0], low], span }
}

test('grown ground is a row of the page graph, read without growing again', async () => {
  let { c, sent } = page()
  let v = flat(5, [], [], 1)
  v.patches = shelves(c).ground(1)
  let grown = patch(2, 3)
  adopt(v, grown)
  v.grow = () => {
    throw new Error('kept ground must not be grown again')
  }
  let held = patchOf(v, 2, 3)
  assertEquals(held, grown)
  // One value while the row stands, so what is derived from it holds.
  assertEquals(patchOf(v, 2, 3) === held, true)
  assertEquals(c.read('.ground').length, 1)
  await c.wire!.idle()
  assertEquals(sent, [])
  c.close()
})

test("a thread reads the page's ground over a port", async () => {
  let { c } = page()
  let grown = patch(-4, 7, 0.5)
  shelves(c).ground(0.5).put(-4, 7, grown)
  let { port1, port2 } = new MessageChannel()
  let serving = serve(port1, c.graph)
  let worker = remote(port2, loadVocab([ground]))
  try {
    assertEquals(await borrow(worker, 0.5, -4, 7), grown)
    assertEquals(await borrow(worker, 0.5, 0, 0), undefined)
    // The page's own copy outlives the transfer.
    assertEquals(shelves(c).ground(0.5).get(-4, 7), grown)
  } finally {
    worker.close()
    serving.close()
    port1.close()
    port2.close()
    c.close()
  }
})

test('the oldest and the changed are let go, and nothing archives them', () => {
  let { c } = page()
  let at = shelves(c, { ground: 4, planted: 4 }).planted
  for (let i = 0; i < 6; i++) at.put(i, 0, [])
  assertEquals(c.read('.planted').length, 4)
  assertEquals(at.get(1, 0), undefined)
  assertEquals(at.get(2, 0), [])
  at.drop((ci) => ci >= 4)
  assertEquals(c.read('.planted').length, 2)
  // Kept again where it was let go.
  at.put(5, 0, [{ kind: 'oak', x: 1, z: 2, seed: 3 }])
  assertEquals(at.get(5, 0), [{ kind: 'oak', x: 1, z: 2, seed: 3 }])
  assertEquals(c.graph.storage.trash!(), [])
  c.close()
})

let road: Road = {
  from: 'here',
  to: 'there',
  c: course([0, 0], [3, 4]),
  bed: new Float64Array([5, 5.5, 6, 6, 6, 6]),
  river: new Float64Array([0, 0, 1, 1, 0, 0]),
  signs: [
    { level: 'here', to: 'there', side: 'east', at: [1, 2], heading: 0 },
    { level: 'there', to: 'here', side: 'west', at: [2, 3], heading: 4 },
  ],
}
let street = streets([10, 20], [], [], [[30, 20]], (x) => x / 10)
let profile = {
  room: [[0, 0, 0], [1, 2, 1]] as [
    [number, number, number],
    [number, number, number],
  ],
  planes: [[0, 1], [0, 2], [0, 1]] as [number[], number[], number[]],
}

test('what the generator works out is rows, read back as made', () => {
  let { c } = page(), { memos } = shelves(c)
  let node = { eid: 'n', lode: 'carp', x: 1, z: 2 }
  memos.road.put('here/there', road)
  memos.street.put('0.25/here', street)
  memos.profile.put('oak:1:0', profile)
  memos.route.put('0.25/a>b', [[0, 1, 2], [3, 4, 5]])
  memos.forage.put('here', [node])
  memos.wildlife.put('here', { dens: '[]', homes: [] })

  assertEquals(memos.road.get('here/there'), road)
  let laid = memos.street.get('0.25/here')!
  assertEquals(laid.cells, street.cells)
  for (let [x, z] of [[10, 20], [22.4, 20.7], [40, 40]]) {
    assertEquals(laid.lay(x, z, 3), street.lay(x, z, 3))
    assertEquals(laid.near(x, z, 2), street.near(x, z, 2))
  }
  assertEquals(memos.street.get('0.25/here') === laid, true)
  assertEquals(memos.profile.get('oak:1:0'), profile)
  assertEquals(memos.route.get('0.25/a>b'), [[0, 1, 2], [3, 4, 5]])
  assertEquals(memos.forage.get('here'), [node])
  assertEquals(memos.wildlife.get('here'), { dens: '[]', homes: [] })
  assertEquals(c.read('.road').length, 1)

  memos.profile.put('elm:1:0', profile)
  memos.profile.drop((look) => look.startsWith('oak'))
  assertEquals(memos.profile.get('oak:1:0'), undefined)
  assertEquals(memos.profile.get('elm:1:0'), profile)
  c.close()
})

test('a memo lets its oldest go', () => {
  let { c } = page(), { route } = shelves(c, { route: 2 }).memos
  for (let end of ['a', 'b', 'c']) route.put(`1/${end}`, [])
  assertEquals(route.get('1/a'), undefined)
  assertEquals(route.get('1/c'), [])
  c.close()
})

test('a thread borrows what the page worked out and hands back its own', async () => {
  let { c } = page(), held = shelves(c).memos
  held.road.put('here/there', road)
  let { port1, port2 } = new MessageChannel()
  let serving = serve(port1, c.graph)
  let worker = remote(port2, loadVocab([ground]))
  try {
    let own = inMemory()
    fillMemos(
      own,
      await borrowMemos(worker, {
        road: ['here/there', 'here/nowhere'],
        street: ['0.25/here'],
      }),
    )
    assertEquals(own.road.get('here/there'), road)
    assertEquals(own.road.get('here/nowhere'), undefined)
    fillMemos(held, {
      street: packMemo('street', [['0.25/here', street]]),
      profile: packMemo('profile', [['oak:1:0', profile]]),
    })
    assertEquals(held.street.get('0.25/here')!.cells, street.cells)
    assertEquals(held.profile.get('oak:1:0'), profile)
  } finally {
    worker.close()
    serving.close()
    port1.close()
    port2.close()
    c.close()
  }
})

test('a new thread lays only roads it asked the page for', () => {
  seedDesigns()
  let was = memos, v = vale(2), own = inMemory(), laid: string[] = []
  useMemos({
    ...own,
    road: {
      ...own.road,
      put: (key, road) => {
        laid.push(key)
        return own.road.put(key, road)
      },
    },
  })
  try {
    for (let [ci, ck] of [[20, 8], [60, 40]]) {
      // Nothing worked out yet, as in a thread just started.
      refreshTerrain(undefined, true)
      laid = []
      let asked = new Set([
        ...waysNear(v, ci, ck).road,
        ...roadsToLay(v, ci, ck),
      ])
      chunk(v, ci, ck, true)
      assertEquals(laid.length > 0, true)
      assertEquals(laid.filter((key) => !asked.has(key)), [])
    }
  } finally {
    useMemos(was)
    refreshTerrain(undefined, true)
  }
})

test('what levels build, villages furnish and walkers bump into are rows', () => {
  seedDesigns()
  let { c } = page(), v = vale(2)
  refreshTerrain(undefined, true)
  let built = builtOf('mossvale')
  let at = built.find((p) => p.kind == 'cottage.plaster')!
  let walls = wallsNear(v, at.x, at.z)
  try {
    keepIn(shelves(c))
    assertEquals(builtOf('mossvale'), built)
    assertEquals(wallsNear(v, at.x, at.z), walls)
    // Read again, each is the row's one value.
    assertEquals(builtOf('mossvale') === builtOf('mossvale'), true)
    for (let word of ['structures', 'furnishings', 'walls']) {
      assertEquals(c.read(`.${word}`).length > 0, true, word)
    }
    refreshTerrain(undefined, true)
    for (let word of ['structures', 'furnishings', 'walls']) {
      assertEquals(c.read(`.${word}`).length, 0, word)
    }
  } finally {
    keepIn()
    c.close()
  }
})

test('scenery stays in memory while workers can still borrow it', async () => {
  let c = scenery()
  try {
    let grown = patch(2, 3)
    shelves(c).ground(1).put(2, 3, grown)
    assertEquals(await borrow(c.graph, 1, 2, 3), grown)
    assertEquals(c.wire, undefined)
  } finally {
    c.close()
  }
})
