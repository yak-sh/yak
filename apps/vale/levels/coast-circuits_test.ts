// A hero can walk both ways round the western forks, and one is much shorter.
import { type Body, walk } from '@yaks/voxel/walker'
import { seedDesigns } from '../designs_fixture.ts'
import { footing } from '../sim.ts'
import { groundAt, vale } from '../terrain.ts'
import { seedThemes } from '../themes_fixture.ts'
import { branchStops, type Stop } from './circuits.ts'
import { bellsLeg } from './drowned-bells.ts'
import { SAILCLOTH_MARKETS } from './sailcloth-markets.ts'
import { SALT_CLIFFS } from './salt-cliffs.ts'

seedDesigns()
seedThemes()

let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}

// Walk a way as a hero does, steering along the road and jumping when held up.
// Answers its length in metres.
let hike = (stops: readonly Stop[]) => {
  let metres = 0, v = vale(), ground = footing(v), body: Body | undefined
  for (let i = 1; i < stops.length; i++) {
    let { road } = bellsLeg(stops[i - 1], stops[i])!
    let points = Array.from(road.c.xs, (x, j) => [x, road.c.zs[j]])
    if (road.from != stops[i - 1].land) points.reverse()
    for (let [x, z] of points.filter((_, j) => j % 3 == 0)) {
      body ??= {
        x,
        y: groundAt(v, x, z),
        z,
        vy: 0,
        yaw: 0,
        speed: 0,
        gait: 'idle',
      }
      let best = Infinity, held = 0
      for (;;) {
        let dx = x - body.x, dz = z - body.z, d = Math.hypot(dx, dz)
        if (d < 1) break
        held = d < best - 0.02 ? 0 : held + 1
        best = Math.min(best, d)
        check(held < 60, `Blocked: ${stops[i - 1].id} → ${stops[i].id}`)
        let push = { x: dx / d, z: dz / d, jump: held > 3 }
        let next = walk(ground, body, push, 0.05, 5)
        metres += Math.hypot(next.x - body.x, next.z - body.z)
        body = next
      }
    }
  }
  return metres
}

for (let c of [SALT_CLIFFS, SAILCLOTH_MARKETS]) {
  Deno.test(`${c.title}: a hero can walk both ways of the fork`, () => {
    for (let b of c.branches) {
      let [from, to] = [b.from, b.to].map((id) =>
        c.loop.findIndex((s) => s.id == id)
      )
      let short = hike(branchStops(c, b)),
        long = hike(c.loop.slice(from, to + 1))
      check(short * 3 < long, `${short} m is no short way for ${long} m`)
    }
  })
}
