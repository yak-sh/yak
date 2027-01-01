import { seedDesigns } from '../designs_fixture.ts'
import { homesOf } from '../homes.ts'
import { resumed } from '../teleport.ts'
import { vale, wallsNear } from '../terrain.ts'
import { seedThemes } from '../themes_fixture.ts'
import { walk } from '../walk.ts'
import { chartShelter, marksOf } from '../wayside.ts'
import { ROAD, roadsIn, toRoad } from '../ways.ts'
import { branchStops, type Stop } from './circuits.ts'
import { bellsLeg } from './drowned-bells.ts'
import { ICE_CAVES } from './ice-caves.ts'
import { ROOT_HALLS } from './root-halls.ts'

let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
seedDesigns()
seedThemes()

// Both ways round each fork, from where they part to where they meet.
let forks = [ROOT_HALLS, ICE_CAVES].flatMap((c) => {
  let [b] = c.branches
  let i = c.loop.findIndex((s) => s.id == b.from)
  let j = c.loop.findIndex((s) => s.id == b.to)
  return [
    { way: c.ways!.find((w) => !w.branch)!, stops: c.loop.slice(i, j + 1) },
    { way: c.ways!.find((w) => w.branch)!, stops: branchStops(c, b) },
  ]
})
let courseOf = (from: Stop, to: Stop) => {
  let { road } = bellsLeg(from, to)!
  let at = Array.from(road.c.xs, (x, i) => [x, road.c.zs[i]])
  return road.from == from.land ? at : at.reverse()
}

Deno.test('every root hall and ice cave has room for its roof', () => {
  let v = vale()
  for (let { loop } of [ROOT_HALLS, ICE_CAVES]) {
    let named = loop.filter((s) => s.roof)
    check(named.length >= 3, 'Too few shelters')
    for (let s of named) {
      let at = chartShelter(v, s.land, () => true)
      if (!at) throw new Error(`No roof at ${s.id}`)
      let hall = marksOf(v, s.land).find((m) =>
        m.at[0] == at[0] && m.at[2] == at[1]
      )
      if (!hall) throw new Error(`The chart's roof is not drawn: ${s.id}`)
      let xs = hall.hard.map((b) => b.at[0]), zs = hall.hard.map((b) => b.at[2])
      let long = Math.hypot(
        Math.max(...xs) - Math.min(...xs),
        Math.max(...zs) - Math.min(...zs),
      )
      check(long > 13, `Only ${long} m of hall at ${s.id}`)
      let road = courseOf(s, loop[loop.indexOf(s) + 1])
      let near = road.filter(([x, z]) => Math.hypot(x - at[0], z - at[1]) < 10)
      check(
        near.length > 10 &&
          near.every(([x, z]) =>
            wallsNear(v, x, z).every((w) =>
              Math.hypot(w.x - x, w.z - z) > w.r + 0.3
            )
          ),
        `Something blocks the hall at ${s.id}`,
      )
      for (let { at: [x, y, z], size } of [...hall.hard, ...hall.lush]) {
        if (toRoad(roadsIn(x, z, x, z, ROAD), x, z, ROAD) >= ROAD) continue
        let room = y - size[1] / 2 - v.rise(x, z)
        check(room > 2.2, `${s.id} hangs ${room} m over the road`)
      }
    }
  }
})

for (let { way, stops } of forks) {
  let roads = stops.slice(1).map((s, i) => courseOf(stops[i], s))
  Deno.test(`${way.title}: its pack keeps close to its road`, () => {
    let { land, place, den } = way.pack!
    let pack = homesOf(land).filter((h) => h.den == den && h.atPlace == place)
    let near = Math.min(
      ...pack.flatMap((h) =>
        roads.flat().map(([x, z]) => Math.hypot(x - h.home[0], z - h.home[1]))
      ),
    )
    check(near < 25, `The pack is ${near} m off`)
  })
  Deno.test(`${way.title}: a hero can walk it past what stands there`, () => {
    let v = vale()
    // Footing on the road, or a step aside from something at its middle.
    let stand = ([x, z]: number[]) => {
      for (let r of [0, 0.5, 1, 1.4, 2, 2.5]) {
        for (let a = 0; a < 8; a++) {
          let turn = a * Math.PI / 4
          let body = resumed(v, {
            x: x + Math.cos(turn) * r,
            z: z + Math.sin(turn) * r,
            yaw: 0,
          })
          if (body) return body
        }
      }
    }
    let last: ReturnType<typeof stand>
    roads.forEach((road, i) => {
      for (let q = 0; q < road.length; q += 10) {
        let next = stand(road[q]), where = `after ${stops[i].id} at ${q} m`
        if (!next) throw new Error(`No footing ${where}`)
        check(
          !last ||
            walk(v, [last.x, last.y, last.z], [next.x, next.y, next.z])
                .length > 1,
          `Blocked ${where}`,
        )
        last = next
      }
    })
  })
}
