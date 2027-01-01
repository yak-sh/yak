import { seedBuildings } from '../buildings_fixture.ts'
import { seedDesigns } from '../designs_fixture.ts'
import { homesOf } from '../homes.ts'
import { resumed } from '../teleport.ts'
import { vale } from '../terrain.ts'
import { seedThemes } from '../themes_fixture.ts'
import { walk } from '../walk.ts'
import { marksOf } from '../wayside.ts'
import { ROAD, roadsIn, toRoad } from '../ways.ts'
import { branchStops, type Circuit, type Stop } from './circuits.ts'
import { bellsLeg } from './drowned-bells.ts'
import { LAVA_TUBES } from './lava-tubes.ts'
import { QUARRY_GALLERIES } from './quarry-galleries.ts'

let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
let routes: Circuit[] = [QUARRY_GALLERIES, LAVA_TUBES]
seedThemes()
seedBuildings()
seedDesigns()

Deno.test('the pack of each way lives beside the road it lights', () => {
  for (let c of routes) {
    for (let { id, branch, pack, lit } of c.ways ?? []) {
      let b = c.branches.find((b) => b.id == branch)
      let stops = b ? branchStops(c, b) : c.loop
      let at = (id: string) => stops.findIndex((s) => s.id == id)
      let way = stops.slice(at(lit!.from), at(lit!.to) + 1)
      let roads = way.slice(1).map((s, i) => bellsLeg(way[i], s)!.road.c)
      let homes = homesOf(pack!.land).filter((h) =>
        h.den == pack!.den && h.atPlace == pack!.place
      )
      let near = Math.min(
        ...homes.flatMap((h) =>
          roads.flatMap((c) =>
            Array.from(
              c.xs,
              (x, i) => Math.hypot(x - h.home[0], c.zs[i] - h.home[1]),
            )
          )
        ),
      )
      check(near < 20, `${id}: pack is ${near} m from the road`)
      check(homes.every((h) => h.respawn! >= 120), `${id}: dark too soon`)
    }
  }
})

Deno.test('a hero can walk both ways of each fork past what stands there', () => {
  let v = vale()
  // Footing on the road, or a step aside from something at its middle.
  let stand = (x: number, z: number) => {
    for (let r of [0, 0.5, 1, 1.4]) {
      for (let a = 0; a < 8; a++) {
        let turn = a * Math.PI / 4
        let at = { x: x + Math.cos(turn) * r, z: z + Math.sin(turn) * r }
        let body = resumed(v, { ...at, yaw: 0 })
        if (body) return body
      }
    }
  }
  for (let { loop, branches } of routes) {
    let [b] = branches
    let from = loop.findIndex((s) => s.id == b.from)
    let to = loop.findIndex((s) => s.id == b.to)
    let ways: (readonly Stop[])[] = [
      [loop[from], ...b.via, loop[to]],
      loop.slice(from, to + 1),
    ]
    for (let way of ways) {
      let last: ReturnType<typeof stand>
      for (let i = 1; i < way.length; i++) {
        let { road } = bellsLeg(way[i - 1], way[i])!
        let { xs, zs } = road.c, n = xs.length
        let ahead = road.from == way[i - 1].land
        for (let q = 0; q < n; q += 10) {
          let j = ahead ? q : n - 1 - q
          let next = stand(xs[j], zs[j])
          let where = `${way[i - 1].id} → ${way[i].id} at ${q}`
          if (!next) throw new Error(`No footing: ${where}`)
          check(
            !last ||
              walk(v, [last.x, last.y, last.z], [next.x, next.y, next.z])
                  .length > 1,
            `Blocked: ${where}`,
          )
          last = next
        }
      }
    }
  }
})

Deno.test('every land has its landmark, and none hangs in a hero’s way', () => {
  let v = vale()
  for (let c of routes) {
    let vaults = 0
    for (let s of [...c.loop, ...c.branches.flatMap((b) => b.via)]) {
      if (!s.land.startsWith('frontier_')) continue
      let marks = marksOf(v, s.land)
      check(marks.length, `Nothing stands at ${s.id}`)
      vaults += marks.filter((m) => m.top - m.at[1] > 6).length
      for (let m of marks) {
        for (let { at: [x, y, z], size } of [...m.hard, ...m.lush]) {
          check(!v.buildings(x, z, 0).length, `${m.id} is in a building`)
          if (toRoad(roadsIn(x, z, x, z, ROAD), x, z, ROAD) >= ROAD) continue
          let room = y - size[1] / 2 - v.rise(x, z)
          check(room > 2.2, `${m.id} hangs ${room} m over the road`)
        }
      }
    }
    check(vaults >= 7, `${c.id} has only ${vaults} vaults`)
    check(
      marksOf(v, c.loop.find((s) => s.id == c.landmark!.stop)!.land).length ==
        3,
      `${c.id}: landmark is not whole`,
    )
  }
})
