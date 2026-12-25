// The graph a declared worker lends its plugins: the stack's own, over a real
// door, each write under the claim of the run it is made in.
import { api } from '@yaks/api'
import { doors, effectDoc, effects } from '@yaks/effects'
import { graphDoor, Lapsed } from '@yaks/effects/remote-graph'
import { resolvers } from '@yaks/fp'
import { type Comp, type Graph, graph, type NamedTool } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, ok, test, throws } from '@yaks/testing'
import { standDoor } from '@yaks/tools/stand'
import { toolEid } from '@yaks/tools/result'
import { loadVocab } from '@yaks/vocab'
import type { Load } from './facets.ts'
import type { Host } from './mod.ts'
import { hired } from './hired.ts'

let doc = {
  $defs: {
    letter: { component: true, properties: { to: { type: 'string' } } },
    posted: { component: true, properties: { to: { type: 'string' } } },
    letter_post: { effect: true, created: ['letter'] },
  },
}
let vocab = loadVocab([effectDoc, doc])

type Post = (g: Graph, eid: string, host: Host) => Promise<unknown>

// A stack holding these letters, and a worker whose plugin takes `host.graph`
// once, as it is composed. `wrote` is each write's run, by the letter written.
let rig = async (letters: string[], post: Post) => {
  let fx = effects(vocab, { owes: 'declared' })
  let own = graph({ storage: ram(vocab), vocab, plugins: [fx] })
  let wrote: Record<string, string> = {}
  let stood: string[] = []
  let door = api({
    graph: own,
    read: () => ({ person: undefined }),
    trust: () => ({ graph: own, actor: null }),
    trusted: {
      ...doors(() => fx),
      ...graphDoor,
      ...standDoor(() => ({
        tools: [{ name: 'press' }, { name: 'fold' }] as NamedTool[],
        runner: {
          ensure: (names = []) => (stood.push(...names), Promise.resolve([])),
        },
      })),
    },
  })
  let fetch = async (request: Request) => {
    if (new URL(request.url).pathname == '/effects/write') {
      let { run, bundles } = await request.clone().json()
      for (let b of bundles) wrote[b.entity.eid] = run
    }
    return await door(request)
  }
  await own.apply(
    letters.map((eid) => ({ entity: { eid }, letter: { to: eid } })),
  )
  let runs = Object.fromEntries(
    (await own.read('.effect&*')).map((
      b,
    ) => [(b.effect as Comp).target, b.entity.eid]),
  )
  let lent: Graph
  let given: Host
  let released: string[] = []
  let facets: Record<string, unknown> = {
    vocab: { docs: [doc] },
    effects: {
      effects: (host: Host) => {
        given = host
        let g = lent = host.graph
        host.defer(() => void released.push('first'))
        host.defer(() => void released.push('last'))
        return {
          letter_post: ({ entity }: { entity: { eid: string } }) =>
            post(g, entity.eid, host),
        }
      },
    },
  }
  let made = await hired(
    { plugins: ['post'], workers: { letters: { plugins: ['post'] } } },
    'letters',
    ((_: string, name: string) =>
      Promise.resolve(facets[name] ?? null)) as Load,
  )
  return {
    ...made,
    own,
    runs,
    wrote,
    stood,
    released,
    lent: lent!,
    host: given!,
    door: { fetch },
  }
}
let copy = async (g: Graph, eid: string) => {
  let [row] = await g.get([eid])
  let { to } = row.letter as { to: string }
  return await g.apply([{ entity: { eid }, posted: { to } }])
}

test('two runs at once each write under their own claim', async () => {
  let both = resolvers<void>(), here = 0
  let r = await rig(['ada', 'bo'], async (g, eid) => {
    if (++here == 2) both.resolve()
    await both.promise
    await copy(g, eid)
  })
  equal(await r.work(r.door), 2)
  let rows = await r.own.get(['ada', 'bo'])
  equal(rows.map((b) => b.posted), [{ to: 'ada' }, { to: 'bo' }])
  equal(r.wrote, r.runs)
  equal(await r.own.read('.effect'), [])
})

test('a run whose claim another took writes nothing', async () => {
  let refused: unknown
  let r = await rig(['ada'], async (g, eid) => {
    let [row] = await r.own.read('.effect&*')
    await r.own.apply([{
      entity: row.entity,
      effect: { ...row.effect as Comp, lease_token: 'another' },
    }], { trusted: true })
    refused = await copy(g, eid).catch((e) => e)
  })
  await r.work(r.door)
  ok(refused instanceof Lapsed, String(refused))
  equal((await r.own.get(['ada']))[0].posted, undefined)
})

test('work left going past its run still reads, and writes nothing', async () => {
  let ended = resolvers<void>()
  let left: Promise<unknown> | undefined
  let r = await rig(['ada'], (g, eid) => {
    left = ended.promise.then(async () => [
      (await g.get([eid])).length,
      await copy(g, eid).catch((e) => e),
    ])
    return Promise.resolve()
  })
  await r.work(r.door)
  ended.resolve()
  let [read, refused] = await left as [number, unknown]
  equal(read, 1)
  ok(refused instanceof Lapsed, String(refused))
  equal((await r.own.get(['ada']))[0].posted, undefined)
})

test('outside a run the graph is refused, and what was deferred runs at close', async () => {
  let r = await rig([], () => Promise.resolve())
  await throws(async () => await copy(r.lent, 'ada'), 'only within a run')
  await r.close()
  equal(r.released, ['last', 'first'])
})

test('a run has its store write the row of a tool only the store holds', async () => {
  let r = await rig(['ada'], (_g, _eid, host) => host.stand!(toolEid('fold')))
  equal(await r.work(r.door), 1)
  equal(r.stood, ['fold'])
  equal(await r.own.read('.effect'), [])
})

test('a run is answered once the work it kept has written', async () => {
  let gate = resolvers<void>()
  let r = await rig(['ada'], (g, eid) => {
    r.host.keep!(gate.promise.then(() => copy(g, eid)))
    return Promise.resolve()
  })
  let working = r.work(r.door)
  gate.resolve()
  equal(await working, 1)
  equal((await r.own.get(['ada']))[0].posted, { to: 'ada' })
  equal(await r.own.read('.effect'), [])
})
