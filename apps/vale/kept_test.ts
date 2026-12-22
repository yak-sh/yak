// The page keeps what the world grows as rows of its own graph: read back as
// grown, never sent, read by a worker over a port, and let go oldest first.
import { adopt, type Patch, patchOf } from '@yaks/voxel/ground'
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { client } from '@yaks/client'
import { remote, serve } from '@yaks/threads/graph'
import { loadVocab } from '@yaks/vocab'
import ground from './ground-vocab.json' with { type: 'json' }
import { borrow, shelves } from './kept.ts'
import { flat } from './terrain.ts'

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
