// Two pages on one clock agree on a land's herd, its tracks and its running
// shoal, through an owner handoff and a season's turn; a fight and a catch
// under way come through both.
import { walk } from '@yaks/voxel/walker'
import { weatherAt } from './air.ts'
import { useBeasts } from './beasts.ts'
import { rows as beasts } from './beasts_fixture.ts'
import { seedBuildings } from './buildings_fixture.ts'
import { comp } from './bundle.ts'
import { seasonAt, SEASONS, spellStart } from './day.ts'
import { install, world } from './fight_fixture.ts'
import { GATHER, nodesOf } from './gather.ts'
import {
  groundOf,
  type Herd,
  herdOf,
  idsOf,
  laying,
  runningIn,
  shoalAt,
  stationOf,
  trailsNear,
  wayTo,
} from './herd.ts'
import type { Bundle, Net } from './net.ts'
import { footing } from './sim.ts'
import { flat, groundAt, vale } from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'
import { type WorkFrame, working } from './work.ts'

let ok = (yes: boolean, why: string) => {
  if (!yes) throw new Error(why)
}
let same = (a: unknown, b: unknown, why: string) =>
  ok(
    JSON.stringify(a) == JSON.stringify(b),
    why + ': ' + JSON.stringify(a) + ' != ' + JSON.stringify(b),
  )
type Spot = [number, number]
let far = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1])

seedThemes()
seedBuildings()
install()
// The heroes here stand still, so nothing may hurt them: one who faints ends
// the fight.
useBeasts(
  (beasts as Bundle[]).map((r) =>
    r.combat ? { ...r, combat: { ...comp(r, 'combat'), dmg: 0 } } : r
  ),
)

let LANDS = [
  'mossvale',
  'reedmarsh',
  'birchmere',
  'mirewood',
  'fenhollow',
  'sunkenkirk',
  'frontier_2_0',
]
let herdIn = (land: string): Herd => {
  nodesOf(land)
  let herd = herdOf(land)
  ok(!!herd, 'no herd in ' + land)
  return herd!
}

// A spell of a season, from the sixth year on, that fish run in.
let YEAR = 128, FROM = YEAR * 5
let runs = (land: string, season: number) => {
  for (let y = 0; y < 6; y++) {
    for (let i = 0; i < 32; i++) {
      let n = FROM + y * YEAR + season * 32 + i
      let to = groundOf(land, spellStart(n) + 1)
      if (to) return { n, to }
    }
  }
  throw new Error('no run in ' + land + ' in ' + SEASONS[season])
}

for (let land of LANDS) {
  Deno.test(
    'in ' + land + ' tracks lead to the running shoal in every season',
    () => {
      let herd = herdIn(land), eids = new Set(nodesOf(land).map((n) => n.eid))
      for (let season = 0; season < 4; season++) {
        let { n, to } = runs(land, season), at = spellStart(n) + 190
        let when = land + ' in ' + SEASONS[season]
        same(seasonAt(at).season, SEASONS[season], 'season')
        ok(eids.has(to.node.eid), 'a shoal changed its identity')
        ok(herd.ways.has(to.node.eid), 'the herd cannot walk there, ' + when)
        ok(shoalAt(to.node, at * 1000).running, 'not marked running, ' + when)
        ok(
          far(to.bank, [to.node.x, to.node.z]) <= GATHER.fish.reach,
          'the bank is out of reach, ' + when,
        )
        let end = trailsNear(...to.bank, 42, at * 1000)
          .find((t) => t.id.startsWith(land + '/'))?.prints.at(-1)
        ok(!!end, 'no tracks, ' + when)
        ok(far([end!.x, end!.z], to.bank) < 3, 'tracks stop short, ' + when)
      }
    },
  )
}

for (let land of LANDS) {
  Deno.test('in ' + land + ' a hero can walk the tracks to every shoal', () => {
    let herd = herdIn(land), v = vale()
    for (let { node, bank, last } of herd.grounds.shoals) {
      let way = wayTo(herd, node.eid)!
      let goals = way.xs.map((x, i): Spot => [x, way.zs[i]])
        .filter((_, i) => i % 2 == 0)
      goals.push(...last!.xs.map((x, i): Spot => [x, last!.zs[i]]), bank)
      let [x, z] = herd.crossing
      let c = {
        x,
        y: groundAt(v, x, z),
        z,
        vy: 0,
        yaw: 0,
        speed: 0,
        gait: 'idle',
      }
      let from = land + ' to ' + node.x + ', ' + node.z
      for (let [i, goal] of goals.entries()) {
        let was = Infinity, stuck = 0
        for (let f = 0; f < 160 && far([c.x, c.z], goal) > 0.7; f++) {
          let d = far([c.x, c.z], goal)
          stuck = d < was - 0.02 ? 0 : stuck + 1
          was = Math.min(was, d)
          c = walk(
            footing(v),
            c,
            { x: (goal[0] - c.x) / d, z: (goal[1] - c.z) / d, jump: stuck > 3 },
            0.05,
            5,
          ) as typeof c
        }
        ok(
          far([c.x, c.z], goal) < 2,
          'stopped at ' + i + ' of ' + goals.length + ' by ' + c.x + ', ' +
            c.z +
            ', ' + from,
        )
      }
      ok(
        far([c.x, c.z], [node.x, node.z]) <= GATHER.fish.reach,
        'cannot fish from there, ' + from,
      )
    }
  })
}

Deno.test('a spring run follows rain on its shoal, and a dry spell has none', () => {
  let counts: string[] = []
  for (let land of LANDS) {
    let herd = herdIn(land), wet = 0, dry = 0
    for (let y = 0; y < 4; y++) {
      for (let i = 0; i < 32; i++) {
        let from = spellStart(FROM + y * YEAR + i)
        let rain = (s: { node: { x: number; z: number } }) =>
          Math.max(
            ...[0, 45, 90].map((ago) =>
              weatherAt(from - ago, s.node.x, s.node.z).strength
            ),
          )
        let to = groundOf(land, from + 1)
        if (to) {
          wet++
          ok(rain(to) > 0.6, 'a run with no rain in ' + land)
        } else {
          dry++
          ok(
            herd.grounds.shoals.every((s) => rain(s) <= 0.6),
            'rain brought no run in ' + land,
          )
        }
      }
    }
    counts.push(land + ' ' + wet + '/' + (wet + dry))
  }
  ok(
    counts.every((c) => {
      let [wet, all] = c.split(' ')[1].split('/').map(Number)
      return wet > all * 0.1 && wet < all * 0.75
    }),
    'spring runs: ' + counts.join(', '),
  )
})

Deno.test('a season turning never makes a herd jump', () => {
  for (let land of LANDS) {
    let herd = herdIn(land)
    for (let s = 0; s <= 4; s++) {
      let t = spellStart(FROM + s * 32) * 1000
      for (let i = 0; i < herd.size; i++) {
        let d = far(stationOf(herd, i, t - 1), stationOf(herd, i, t + 1))
        ok(d < 0.1, 'jumped ' + d + ' m into ' + SEASONS[s % 4] + ' in ' + land)
      }
    }
  }
})

// Two pages, and what each sees of the herd after `ms` of play. No animal in
// `steady` may move further in a frame than it can walk.
let playing = (heroes: Record<string, Spot>, herd: Herd, start: number) => {
  let w = world(heroes, {})
  w.wait(start - w.now())
  let ids = new Set(idsOf(herd)), was: Spot | null = null
  let play = (
    ms: number,
    { awake = ['a', 'b'], steady = '', dt = 0.05, until = () => false }: {
      awake?: string[]
      steady?: string
      dt?: number
      until?: () => boolean
    } = {},
  ) => {
    let seen: ReturnType<typeof w.step>[] = []
    for (let t = 0; t < ms && !until(); t += dt * 1000) {
      seen = awake.map((who) => w.step(who, {}, dt))
      w.wait(dt * 1000)
      let m = steady && seen[0].mobs.find((m) => m.eid == steady)
      if (!m) continue
      let at: Spot = [m.body.x, m.body.z]
      if (was) ok(far(was, at) < 1, 'it jumped ' + far(was, at) + ' m')
      was = at
    }
    return seen.map((f) => f.mobs.filter((m) => ids.has(m.eid)))
  }
  let fight = (eid: string, body: { x: number; y: number; z: number }) => {
    let since = w.now()
    w.set(eid, {
      entity: { eid },
      position: {
        level: herd.land,
        x: body.x,
        y: body.y,
        z: body.z,
        at: since,
      },
      motion: { yaw: 0, gait: 'idle', vy: 0, vx: 0, vz: 0 },
      hunt: { player: 'b', bite: 0, since },
    })
    return since
  }
  return {
    w,
    play,
    fight,
    hunt: (eid: string) => comp(w.rows.get(eid), 'hunt'),
  }
}

Deno.test('a fight keeps its ground through a season and an owner handoff', () => {
  let herd = herdIn('mossvale')
  let turn = spellStart(FROM + 96) * 1000, [x, z] = herd.crossing
  let { w, play, fight, hunt } = playing(
    { a: [x + 4, z], b: [x, z + 4] },
    herd,
    turn - 12_000,
  )
  let [a, b] = play(6000)
  ok(a.length > 0, 'no herd in sight')
  same(a.map((m) => [m.eid, m.home]), b.map((m) => [m.eid, m.home]), 'herd')
  same(a[0].owner, 'a', 'owner')
  let foe = a[0], eid = foe.eid, since = fight(eid, foe.body)
  let home = stationOf(herd, idsOf(herd).indexOf(eid), since)
  for (let mobs of play(turn + 2000 - w.now(), { steady: eid })) {
    same(mobs.find((m) => m.eid == eid)?.home, home, 'the season moved it')
  }
  same(seasonAt(w.now() / 1000).season, 'winter', 'season')
  same([hunt(eid).player, hunt(eid).since], ['b', since], 'after the season')
  // The owner's page sleeps, and the other takes the animal over.
  let [mine] = play(6000, { awake: ['b'], steady: eid })
  let m = mine.find((m) => m.eid == eid)!
  same([m.owner, m.home, m.down], ['b', home, false], 'handoff')
  same([hunt(eid).player, hunt(eid).since], ['b', since], 'after the handoff')
})

Deno.test('an animal left behind by its herd walks back to it after a fight', () => {
  let herd = herdIn('mossvale'), { n, to } = runs('mossvale', 2)
  let way = wayTo(herd, to.node.eid)!, start = spellStart(n) * 1000
  let on = (i: number): Spot => [way.xs[i], way.zs[i]]
  let { w, play, fight, hunt } = playing(
    { a: on(Math.min(72, way.xs.length - 1)), b: on(26) },
    herd,
    start + 24_000,
  )
  let [seen] = play(6000)
  let foe = seen.find((m) => m.eid == idsOf(herd)[0])!, eid = foe.eid
  let since = fight(eid, foe.body)
  play(40_000, { steady: eid, dt: 0.1 })
  same([hunt(eid).player, hunt(eid).since], ['b', since], 'the long fight')
  let away = far(w.at(eid) as Spot, stationOf(herd, 0, w.now()))
  ok(away > 15, 'the herd never left it: ' + away)
  w.set(eid, { hunt: null })
  let home = () => comp(w.rows.get(eid), 'position').x == null
  let [after] = play(120_000, { steady: eid, dt: 0.1, until: home })
  ok(home(), 'it never got back')
  let back = after.find((m) => m.eid == eid)!
  ok(!back.down, 'it fell')
  ok(
    far([back.body.x, back.body.z], stationOf(herd, 0, w.now())) < 3,
    'it is not with the herd',
  )
})

// A page at work on one shoal, over gatherings every page shares.
let fishing = (herd: Herd) => {
  let { node, bank: [x, z] } = herd.grounds.deep
  let kept: Bundle[] = [], v = flat(5)
  let page = (hero: string) => {
    let toil = working(
      {
        hero,
        mine: () => [],
        gathered: () => [...kept],
        keep: (...rows: Bundle[]) => kept.push(...rows),
      } as unknown as Net,
      () => [node],
      shoalAt,
    )
    return (now: number, cast = false) =>
      toil.tick(
        v,
        {
          body: { x, y: 5, z },
          sheet: { bag: [], worn: {} },
          down: false,
          now,
        } as unknown as WorkFrame,
        cast,
        false,
      )
  }
  return { node, kept, page }
}
let got = (job: { events: { type: string }[] }) =>
  job.events.filter((e) => e.type == 'got').length

Deno.test('a catch across a season change is credited once, for both pages', () => {
  let herd = herdIn('mossvale'), { node, kept, page } = fishing(herd)
  let turn = spellStart(FROM + 96) * 1000, from = turn - 400
  let a = page('a'), b = page('b')
  same(runningIn('mossvale', from / 1000)?.node.eid, node.eid, 'autumn run')
  a(from, true)
  let n = 0
  for (let t = from + 100; t < turn + 30_000; t += 100) {
    n += got(a(t))
    let seen = b(t).nodes[0]
    ok(seen.eid == node.eid, 'the shoal changed its identity')
    if (n) ok(seen.spent, 'the other page still sees it whole')
  }
  same([n, kept.length], [1, 1], 'credits')
  same(comp(kept[0], 'gathered').node, node.eid, 'node')
  ok(
    Number(comp(kept[0], 'item').n) >= 3,
    'the run it was cast into did not pay',
  )
})

Deno.test('a catch is credited once when the herd changes owner mid-cast', () => {
  let herd = herdIn('mossvale'), { kept, page } = fishing(herd)
  let { n } = runs('mossvale', 2), [x, z] = herd.grounds.deep.bank
  // Hero a sleeps until the line is in the water.
  let { w, play } = playing(
    { a: [x + 1, z], b: [x, z] },
    herd,
    spellStart(n) * 1000 + 110_000,
  )
  let owner = (mobs: { owner: unknown }[]) => mobs[0]?.owner
  let [mine] = play(6000, { awake: ['b'] })
  same(owner(mine), 'b', 'owner before')
  let a = page('a'), b = page('b')
  b(w.now(), true)
  play(400, { awake: ['b'] })
  ok(!!b(w.now()).doing, 'nothing was cast')
  let [, seen] = play(300)
  same(owner(seen), 'a', 'owner mid-cast')
  ok(!!b(w.now()).doing, 'the handoff broke the cast')
  // The new owner casts at the same shoal before the first catch lands.
  a(w.now(), true)
  let caught = 0
  for (let i = 0; i < 120; i++) {
    play(100)
    caught += got(b(w.now())) + got(a(w.now()))
  }
  same([caught, kept.length], [1, 1], 'credits')
  same(comp(kept[0], 'item').owner, 'b', 'who caught it')
})

Deno.test('a herd worked out a step at a time is the same herd', () => {
  for (let land of ['mossvale', 'mirewood']) {
    let herd = herdIn(land)
    let nodes = nodesOf(land).filter((n) =>
      herd.grounds.shoals.some((s) => s.node.lode == n.lode)
    )
    let steps = laying(land, nodes), n = 0, step = steps.next()
    for (; !step.done; step = steps.next()) n++
    ok(n > 200, 'only ' + n + ' steps in ' + land)
    let again = step.value!
    same(again.crossing, herd.crossing, 'crossing')
    same([...again.ways], [...herd.ways], 'ways')
    same(again.grounds, herd.grounds, 'grounds')
  }
})
