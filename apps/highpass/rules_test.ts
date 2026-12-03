import type { Bundle } from '@yaks/graph'
import { RoomRefused } from '@yaks/game/room'
import { equal, ok, test, throws } from '@yaks/testing'
import {
  act,
  type Action,
  current,
  FOES,
  replay,
  rowOf,
  siteHere,
  type State,
  turnsOf,
} from './rules.ts'
import {
  distance,
  grow,
  type Hex,
  LOWVALE,
  route,
  seedOf,
  type Site,
  walkCost,
} from './world.ts'

const ROOM = '0d9b6a52-6f1c-4a51-9c39-2f1d7f0f9a01'
let seat = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
let refused = async (fn: () => unknown, words: string) =>
  ok((await throws(fn, words)) instanceof RoomRefused)
let lucky = () => 0 // every pip lands
let unlucky = () => 0.999 // every pip misses

/** A room driven through the worker's `act`, its rows kept as the store
 * would keep them. */
let room = (dice: () => number = lucky) => {
  let rows: Bundle[] = []
  let seats = [seat(1), seat(2)]
  let state = () => replay(ROOM, turnsOf(rows))
  let send = (by: number, action: Action) => {
    let batch = act({ room: ROOM, seat: seat(by) }, seats, rows, action, dice)
    for (let row of batch) {
      if (rows.some((r) => r.entity.eid === row.entity.eid)) {
        throw new Error('A turn was answered twice.')
      }
    }
    rows.push(...batch)
    return batch
  }
  return { rows, state, send, setDice: (d: () => number) => (dice = d) }
}
let solo = (dice?: () => number) => {
  let r = room(dice)
  r.send(1, { kind: 'pick', cls: 'runner', name: 'Jun' })
  r.send(1, { kind: 'start' })
  return r
}
/** Walk the active hero toward `to` over as many turns as it takes, or until
 * something stops the walk. */
let walk = (r: ReturnType<typeof room>, by: number, to: Hex) => {
  for (let turns = 0; turns < 30; turns++) {
    let s = r.state()
    let h = s.heroes[s.active]
    let full = route(s.world, h.at, to, s.day)!
    let path = full.slice(0, 1)
    for (let p of full.slice(1)) {
      if (walkCost(s.world, [...path, p], s.day) > s.steps) break
      path.push(p)
      if (siteHere(s, p) && p !== full[full.length - 1]) break
    }
    if (path.length < 2) {
      r.send(by, { kind: 'end' })
      continue
    }
    r.send(by, { kind: 'move', path })
    let after = r.state()
    if (after.phase !== 'travel' || distance(after.heroes[h.k].at, to) === 0) {
      return after
    }
    if (after.active === h.k) r.send(by, { kind: 'end' })
  }
  throw new Error('Never arrived.')
}
/** A site of `kind` with nothing else on the road to it from Lowvale. */
let foeSite = (s: State, kind = 'wolves'): Site =>
  s.world.sites.find((x) =>
    x.kind === kind &&
    route(s.world, LOWVALE, x.at, 1)!.slice(1, -1).every((p) => !siteHere(s, p))
  )!

test('the same room grows the same valley, with a way from Lowvale to Cloudhold', () => {
  let w = grow(seedOf(ROOM))
  equal(grow(seedOf(ROOM)), w)
  ok(route(w, LOWVALE, w.sites.find((s) => s.kind === 'cloudhold')!.at, 1))
  for (let kind of ['lowvale', 'tollhouse', 'cloudhold', 'wolves', 'cairn']) {
    ok(w.sites.some((s) => s.kind === kind), kind)
  }
})

test('heroes pick distinct classes, then the party sets out with a Pace roll', async () => {
  let r = room()
  r.send(1, { kind: 'pick', cls: 'guide', name: 'Mira' })
  await refused(
    () => r.send(2, { kind: 'pick', cls: 'guide' }),
    'already has a Guide',
  )
  r.send(2, { kind: 'pick', cls: 'medic', name: 'Ade' })
  let batch = r.send(2, { kind: 'start' })
  let s = r.state()
  equal(s.phase, 'travel')
  equal(s.active, 0)
  equal(batch.map((b) => (b.trek_turn as { kind: string }).kind), [
    'start',
    'pace',
  ])
  equal(s.steps, 5)
  equal(s.pace?.pips, [true, true, true, true])
})

test('only the hero’s own seat moves them, and only as far as the roll', async () => {
  let r = room()
  r.send(1, { kind: 'pick', cls: 'guide', name: 'Mira' })
  r.send(2, { kind: 'pick', cls: 'medic', name: 'Ade' })
  r.send(1, { kind: 'start' })
  let s = r.state()
  let far = s.world.tiles.find((t) => distance(t.at, LOWVALE) === 7)!.at
  let path = route(s.world, LOWVALE, far, s.day)!
  await refused(() => r.send(1, { kind: 'move', path }), 'too far')
  let near = path.slice(0, 3)
  await refused(() => r.send(2, { kind: 'move', path: near }), 'turn')
  r.send(1, { kind: 'move', path: near })
  r.send(1, { kind: 'end' })
  equal(r.state().active, 1)
  equal(current(r.state()), 1)
})

test('a day ends when every hero has gone, and the snowline drops', () => {
  let r = solo()
  r.send(1, { kind: 'camp' })
  let s = r.state()
  equal(s.day, 2)
  equal(s.active, 0)
  ok(s.pace)
})

test('walking into a den starts a fight the foes answer at once', () => {
  let r = solo()
  let den = foeSite(r.state())
  let s = walk(r, 1, den.at)
  equal(s.phase, 'fight')
  equal(s.fight!.foes.map((f) => f.kind), ['wolf', 'wolf'])
  // The runner is faster than wolves, so the fight waits on Jun.
  equal(current(s), 0)
})

test('a locked pip spends Nerve, and a won fight pays and clears the den', () => {
  let r = solo()
  let den = foeSite(r.state())
  walk(r, 1, den.at)
  let before = r.state()
  for (let i = 0; i < 10 && r.state().phase === 'fight'; i++) {
    let s = r.state()
    let target = s.fight!.foes.findIndex((f) => f.hp > 0)
    r.send(1, { kind: 'skill', skill: 'quick', target, lock: i === 0 })
  }
  let s = r.state()
  equal(s.phase, 'travel')
  equal(s.nerve, before.nerve - 1)
  equal(s.stamps, before.stamps + 2 * FOES.wolf.stamps)
  equal(siteHere(s, den.at), undefined)
  ok(s.pace, 'the next turn’s Pace roll is written with the victory')
})

test('a fight can be fled, and the den still stands', () => {
  let r = solo()
  let den = foeSite(r.state())
  walk(r, 1, den.at)
  r.send(1, { kind: 'flee' })
  let s = r.state()
  equal(s.phase, 'travel')
  ok(siteHere(s, den.at), 'the den still stands')
  ok(distance(s.heroes[0].at, den.at) === 1, 'Jun stepped back')
})

test('foes strike back with their own dice, and a fallen party loses', () => {
  let r = solo()
  walk(r, 1, foeSite(r.state()).at)
  // Jun's three pips miss; each wolf picks Jun and lands both of its pips.
  let script = [0.999, 0.999, 0.999, 0, 0, 0, 0, 0, 0], i = 0
  r.setDice(() => script[i++ % script.length])
  r.send(1, { kind: 'skill', skill: 'quick', target: 0 })
  let s = r.state()
  equal(s.phase, 'lost')
  ok(s.log.some((l) => l.text.includes('Jun falls')))
})

test('a cairn rolled clean gives the party Nerve; toppled, it wakes wolves', () => {
  let r = solo()
  let cairn = foeSite(r.state(), 'cairn')
  walk(r, 1, cairn.at)
  let nerve = r.state().nerve
  r.send(1, { kind: 'event' })
  equal(r.state().nerve, nerve + 1)
  let other = room(unlucky)
  other.send(1, { kind: 'pick', cls: 'runner' })
  other.setDice(lucky)
  other.send(1, { kind: 'start' })
  walk(other, 1, cairn.at)
  other.setDice(unlucky)
  other.send(1, { kind: 'event' })
  equal(other.state().phase, 'fight')
})

test('the host can move a stalled turn on; nobody else can', async () => {
  let r = room()
  r.send(1, { kind: 'pick', cls: 'guide' })
  r.send(2, { kind: 'pick', cls: 'medic' })
  r.send(1, { kind: 'start' })
  r.send(1, { kind: 'camp' })
  equal(r.state().active, 1)
  await refused(() => r.send(2, { kind: 'skip' }), 'Only the host')
  r.send(1, { kind: 'skip' })
  equal(r.state().day, 2)
})

test('two answers to one moment write the same row, so only one lands', () => {
  let t = { room: ROOM, n: 4, kind: 'end' }
  equal(rowOf(t).entity.eid, rowOf({ ...t, kind: 'camp' }).entity.eid)
  equal(rowOf(t).$was, { trek_turn: { n: null } })
})

test('a turn the rules refuse is passed over on replay, so the room still opens', () => {
  let r = solo()
  let bad = rowOf({
    room: ROOM,
    n: r.rows.length,
    kind: 'move',
    seat: seat(1),
    hero: 0,
    path: [],
  })
  let s = replay(ROOM, turnsOf([...r.rows, bad]))
  equal(s.n, r.rows.length + 1)
  equal(s.heroes[0].at, LOWVALE)
})
