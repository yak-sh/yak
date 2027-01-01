import { seedDesigns } from '../designs_fixture.ts'
import { frontierCell } from '../frontier.ts'
import { ACROSS } from '../levels.ts'
import { groundAt, vale, WATER } from '../terrain.ts'
import { seedThemes } from '../themes_fixture.ts'
import { branchStops, CIRCUITS, type Stop, stopOf } from './circuits.ts'
import { bellsFire, bellsLeg, bellsPlace } from './drowned-bells.ts'

seedDesigns()
seedThemes()
let v = vale()
let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
let legs = (stops: readonly Stop[]) => {
  for (let i = 1; i < stops.length; i++) {
    let from = stops[i - 1], to = stops[i], label = `${from.id} → ${to.id}`
    let leg = bellsLeg(from, to), back = bellsLeg(to, from)
    if (!leg || !back) throw new Error(`Missing road: ${label}`)
    check(leg.road == back.road, `Not a two-way road: ${label}`)
    check(
      leg.exit.level == from.land && leg.entry.level == to.land &&
        ACROSS[leg.exit.side] == leg.entry.side,
      `Wrong signs: ${label}`,
    )
    let { xs, zs } = leg.road.c
    check(
      Array.from(xs).every((x, j) => groundAt(v, x, zs[j]) > WATER),
      `Road under water: ${label}`,
    )
  }
}

for (let c of CIRCUITS) {
  let stops = [...c.loop, ...c.branches.flatMap((b) => b.via)]
  Deno.test(`${c.title}: every stop is a place in its land`, () => {
    for (let s of stops) check(bellsPlace(s), `No ${s.kind} for ${s.id}`)
    check(new Set(stops.map((s) => s.id)).size == stops.length, 'Repeated id')
    let { landmark } = c
    check(!landmark || stopOf(c, landmark.stop), 'Landmark at no stop')
  })
  Deno.test(`${c.title}: the loop and its branches follow dry roads, both ways`, () => {
    check(c.loop[0].land == c.loop.at(-1)!.land, 'Does not come home')
    legs(c.loop)
    for (let b of c.branches) {
      check(branchStops(c, b).length == b.via.length + 2, `Loose end: ${b.id}`)
      legs(branchStops(c, b))
    }
  })
  Deno.test(`${c.title}: a fire brings home only a hero who has found it`, () => {
    for (let { from, to } of c.fireReturns) {
      let a = stopOf(c, from)!, b = stopOf(c, to)!
      check(bellsFire(a, b, new Set([b.land]))?.level == b.land, `No: ${from}`)
      check(!bellsFire(a, b, new Set()), `Unknown fire usable: ${from}`)
    }
  })
}

Deno.test('each circuit has fifteen frontier lands no earlier one visits', () => {
  let seen = new Set<string>()
  for (let c of CIRCUITS) {
    let own = new Set(
      c.loop.map((s) => s.land).filter((l) => frontierCell(l) && !seen.has(l)),
    )
    check(own.size >= 15, `${c.id} has ${own.size}`)
    for (let s of [...c.loop, ...c.branches.flatMap((b) => b.via)]) {
      if (frontierCell(s.land)) seen.add(s.land)
    }
  }
})
