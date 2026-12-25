// The child pool over a graph in memory: the delegation tools queue a child,
// and `settle` is called for it directly, as the pool's runs call it.
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import {
  type ChildLimits,
  deliverChild,
  type Runner,
  sessionTools,
  settle,
} from '@yaks/session'
import { pages, transcriptGraph } from '../session/testing.ts'
import { agent } from './agent.ts'

/** Two parents, each with calls to answer, and tools bound to `limits`. */
let pool = async (limits: ChildLimits) => {
  let g = transcriptGraph(pages)
  let entries: Bundle[] = [
    {
      entity: { eid: 'input' },
      entry: { session: 'p', seq: 1 },
      content: { body: 'original' },
    },
    {
      entity: { eid: 'ask' },
      entry: { session: 'p', seq: 2 },
      ask: { through: 'input' },
    },
    ...[0, 1, 2].map((i) => ({
      entity: { eid: 'call' + i },
      entry: { session: i % 2 ? 'q' : 'p', seq: i + 3 },
      call: { source: 'ask' },
    })),
  ]
  await g.apply([
    ...['worker', 'p', 'q'].map((eid) => ({ entity: { eid }, session: {} })),
    ...entries,
  ])
  let prepared: string[] = []
  let r: Runner = {
    holder: 'worker',
    tools: [],
    model: () =>
      Promise.resolve({
        id: 'r',
        model: 'fake',
        items: [{ kind: 'assistant', text: 'done' }],
      }),
    prepareChild: ({ child }) => {
      prepared.push(child)
      return Promise.resolve({})
    },
    ...limits,
  }
  let tools = sessionTools(g, limits)
  let start = async (i: number, tool = 'spawn') =>
    String(
      await tools.find((t) => t.name == tool)!.run(
        { prompt: 'work ' + i, model: 'fake' },
        {
          session: i % 2 ? 'q' : 'p',
          call: { entity: { eid: 'call' + i } },
          entries: () => Promise.resolve(entries),
        },
      ),
    )
  let queued = async () =>
    (await g.read('.dispatch.state=queued&*')).map((b) => b.entity.eid)
  return { g, r, prepared, start, queued }
}

let shared = await pool({ maxChildren: 1 })
let ids: string[] = []
for (let i of [0, 1, 2]) ids.push(await shared.start(i))

test('the pool admits children in the order queued, never over its bound, and prepares each once admitted', async () => {
  let { g, r, prepared, queued } = shared
  for (let id of [...ids].reverse()) await settle(g, id, r)
  assertEquals(prepared, ids.slice(0, 1))
  for (let id of ids.slice(1)) await settle(g, id, r)
  assertEquals(prepared, ids)
  assertEquals(await queued(), [])
})

let held = await pool({ maxChildren: 0 })
let waiting = await held.start(0)

test('a child with no room stays queued, and the next runner with room takes it up', async () => {
  let { g, r, queued } = held
  await settle(g, waiting, r)
  assertEquals(await queued(), [waiting])
  await settle(g, waiting, { ...r, maxChildren: 1 })
  let [row] = await g.get([waiting])
  assertEquals(await queued(), [])
  assertEquals((row.dispatch as Comp | undefined)?.args, undefined)
})

let doomed = await pool({ maxChildren: 0 })
let cancelled = await doomed.start(0)
let failing = await doomed.start(2)
await doomed.g.apply([{
  entity: { eid: 'stop-cancelled' },
  entry: { session: cancelled },
  stop: {},
}])

test('a cancelled child is never prepared, and a failed preparation tells its parent once', async () => {
  let { g, r, prepared } = doomed
  let fail: Runner = {
    ...r,
    maxChildren: 1,
    prepareChild: ({ child }) => {
      prepared.push(child)
      return Promise.reject(new Error('checkout failed'))
    },
  }
  for (let id of [cancelled, failing, failing]) await settle(g, id, fail)
  assertEquals(prepared, [failing])
  let delivery = derivedEid(
    'delivery:' + failing + ':' + derivedEid(failing + ':preparation-stop'),
  )
  assertEquals(
    (await g.read(line`.entry.session=p&*`)).filter((b) =>
      b.entity.eid == delivery
    ).length,
    1,
  )
})

let forks = await pool({ maxChildren: 0 })
let fork = await forks.start(0, 'fork')

test('a queued fork keeps its anchor, and its call replayed starts and prepares nothing more', async () => {
  let { g, r, prepared, start } = forks
  await settle(g, fork, { ...r, maxChildren: 1 })
  assertEquals(await start(0, 'fork'), fork)
  await settle(g, fork, { ...r, maxChildren: 1 })
  assertEquals(((await g.get([fork]))[0].fork as Comp).from, 'input')
  assertEquals(prepared, [fork])
})

let before = await pool({ maxChildren: 0 })
let left = [await before.start(0), await before.start(1, 'fork')]

test('a restart wakes what was queued, prepares it once and reports it once', async () => {
  let { r, prepared } = before
  // Another process's hold on the same store: none of this one's locks or passes.
  let g = { ...before.g }
  let host = agent({
    h: {
      g,
      vocab: pages,
      me: 'worker',
      fx: {
        handle: () => {},
        work: () => Promise.resolve(),
        stop: () => Promise.resolve(),
      } as never,
    },
    model: r.model,
    maxChildren: 0,
  })
  let woken = await host.resume()
  assertEquals(left.filter((id) => !woken.includes(id)), [])
  await host.close()
  for (let id of left) await settle(g, id, { ...r, maxChildren: 1 })
  assertEquals(prepared, left)
  assertEquals(((await g.get([left[1]]))[0].fork as Comp).from, 'input')
  let next = { ...before.g }
  for (let id of left) await deliverChild(next, id)
  assertEquals(
    (await next.read('.delivery&*')).map((b) => (b.delivery as Comp).child)
      .sort(),
    [...left].sort(),
  )
})
