/// <reference lib="deno.ns" />
// Many strangers watching one place. Each reads under a scope of their own,
// which follows a reference to decide who sees a row.
import { equal, test } from '@yaks/testing'
import { type Bundle, type Graph, graph, type Plugin } from '@yaks/graph'
import { absent, and, eq, or, through } from '@yaks/query/core'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { type Frame, type Sink, subscriptions } from './subs.ts'

let vocab = loadVocab({
  $defs: {
    created: { component: true, properties: { by: { type: 'string' } } },
    place: { component: true, properties: { tile: { type: 'number' } } },
    talk: { component: true, properties: {} },
    line: {
      component: true,
      properties: { talk: { type: 'string', ref: 'talk', death: 'keep' } },
    },
    // The store's own work, in nobody's answer.
    chore: {
      component: true,
      properties: { on: { type: 'string', ref: 'entity', death: 'keep' } },
    },
    position: {
      component: true,
      sync: 'peers',
      durable: 'forever',
      properties: { x: { type: 'number' } },
    },
  },
})

// A line is seen by whoever its talk was made by, or by all when by nobody.
let audience: Plugin = {
  name: 'audience',
  scope: ({ opts }) =>
    opts.person == null ? undefined : {
      entity: and(or(
        absent('line.talk'),
        through(
          'line.talk',
          or(absent('created.by'), eq('created.by', opts.person)),
        ),
      )),
    },
}

let TILE = '.place.tile=1&*', NEAR = '.position.x=0...10&*', LINES = '.line&*'
let ids = (rows: Bundle[] = []) => rows.map((b) => b.entity.eid).sort()

let crowd = async (guests: number) => {
  let g = graph({ vocab, storage: ram(vocab) })
  g.use(audience)
  await g.apply([
    { entity: { eid: 'tree' }, place: { tile: 1 } },
    { entity: { eid: 'hare' }, position: { x: 1 }, created: { by: 'ann' } },
    { entity: { eid: 'talk' }, talk: {}, created: { by: 'ann' } },
    { entity: { eid: 'said' }, line: { talk: 'talk' } },
  ])
  let reads = 0
  let spy: Graph = { ...g, read: (q, o) => (reads++, g.read(q, o)) }
  let subs = subscriptions(spy)
  let ears = Array.from({ length: guests }, (_, i) => {
    let frames: Frame[] = []
    let sink: Sink = (f) => void frames.push(f)
    return { sink, frames, person: `guest${i}` }
  })
  for (let { sink, person } of ears) {
    for (let q of [TILE, NEAR, LINES]) await subs.open(sink, q, q, { person })
  }
  let opened = ears.map((e) => e.frames.splice(0))
  reads = 0
  // What a commit made each guest hear, and the reads it took.
  let hear = async (rows: Bundle[]) => {
    reads = 0
    await g.apply(rows)
    let heard = ears.map((e) => e.frames.splice(0))
    return { heard, reads }
  }
  return { subs, ears, opened, hear }
}
let joins = (frames: Frame[], id: string) =>
  ids(frames.filter((f) => f.id == id).flatMap((f) => f.bundles ?? []))
let leaves = (frames: Frame[], id: string) =>
  frames.filter((f) => f.id == id).flatMap((f) => f.gone ?? [])

let shared = await crowd(2)
test('guests who see a row alike hold one copy of it', () => {
  let [a, b] = shared.opened.map((frames) =>
    frames.find((f) => f.id == TILE)!.bundles![0]
  )
  equal(a.place, { tile: 1 })
  equal(a === b, true)
})

let few = await crowd(1), many = await crowd(6)
let costs = async (rows: Bundle[]) => [
  (await few.hear(rows)).reads,
  (await many.hear(rows)).reads,
]
let moved = await costs([{ entity: { eid: 'hare' }, position: { x: 2 } }])
test('a stored move takes as many reads for six guests as for one', () =>
  equal(moved[1], moved[0]))

let born = await costs([{
  entity: { eid: 'rock' },
  place: { tile: 2 },
  created: { by: 'ann' },
}])
test('a new row elsewhere takes as many reads for six guests as for one', () =>
  equal(born[1], born[0]))

await costs([{ entity: { eid: 'sweep' }, chore: { on: 'rock' } }])
let died = await costs([{ entity: { eid: 'rock' }, $delete: true }])
test('a deletion elsewhere takes as many reads for six guests as for one', () =>
  equal(died[1], died[0]))

let place = await crowd(2)
let added = await place.hear([{
  entity: { eid: 'bush' },
  place: { tile: 1 },
  created: { by: 'ann' },
}])
let removed = await place.hear([{ entity: { eid: 'bush' }, $delete: true }])
test('each guest hears a row made and deleted where they stand', () => {
  equal(added.heard.map((f) => joins(f, TILE)), [['bush'], ['bush']])
  equal(removed.heard.map((f) => leaves(f, TILE)), [['bush'], ['bush']])
})

let private_ = await crowd(2)
let shown = await private_.hear([{
  entity: { eid: 'talk' },
  created: { by: 'guest1' },
}])
test('a write to what a row refers to shows the row to whom it now admits', () => {
  equal(private_.opened.map((f) => joins(f, LINES)), [[], []])
  equal(shown.heard.map((f) => joins(f, LINES)), [[], ['said']])
})

let together = await crowd(2)
let both = await together.hear([
  { entity: { eid: 'chat' }, talk: {}, created: { by: 'guest0' } },
  { entity: { eid: 'hi' }, line: { talk: 'chat' }, created: { by: 'guest0' } },
])
test('a row made with what it refers to reaches only whom that admits', () =>
  equal(both.heard.map((f) => joins(f, LINES)), [['hi'], []]))

let walking = await crowd(2)
await walking.subs.relay(() => {}, [{
  entity: { eid: 'fox' },
  position: { x: 3 },
}])
let near = walking.ears.map((e) => joins(e.frames.splice(0), NEAR))
await walking.subs.relay(() => {}, [{
  entity: { eid: 'fox' },
  position: { x: 30 },
}])
let away = walking.ears.map((e) => leaves(e.frames.splice(0), NEAR))
test('a relayed move brings its entity into a window and out of it', () => {
  equal(near, [['fox'], ['fox']])
  equal(away, [['fox'], ['fox']])
})
