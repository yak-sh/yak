// A road into a town reaches the middle of it: a hero walks its last stretch in
// and out again, past the walls, fences and graves that stand there. These are
// the towns that build such things round where their roads come in.
import type { Vec } from '@yaks/voxel/mesh'
import { seedBuildings } from './buildings_fixture.ts'
import { seedDesigns } from './designs_fixture.ts'
import type { Spot } from './levels.ts'
import { resumed } from './teleport.ts'
import { groundAt, vale } from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'
import { walk } from './walk.ts'
import { arriveOf, roadsOf } from './ways.ts'

// The hosted runner has no @yaks/testing or @std/assert, so these are here.
let assert = (yes: unknown, why = 'expected a true value') => {
  if (!yes) throw new Error(why)
}

seedThemes()
seedBuildings()
seedDesigns()

// How much of each road is walked, and how far apart its steps are, in metres.
let LAST = 50, STEP = 5

// Ground a hero can stand on within `reach` metres of a spot, nearest first.
let footing = function* (
  v: ReturnType<typeof vale>,
  [x, z]: Spot,
  reach: number,
): Generator<Vec> {
  for (let r = 0; r <= reach; r += 0.5) {
    for (let a = 0; a < (r ? 16 : 1); a++) {
      let turn = a * Math.PI / 8
      let at = { x: x + Math.cos(turn) * r, z: z + Math.sin(turn) * r }
      let b = resumed(v, { ...at, yaw: 0 })
      if (b && Math.abs(b.y - groundAt(v, b.x, b.z)) < 0.3) {
        yield [b.x, b.y, b.z]
      }
    }
  }
}
let length = (path: Vec[]) =>
  path.slice(1).reduce(
    (n, p, i) => n + Math.hypot(p[0] - path[i][0], p[2] - path[i][2]),
    0,
  )

Deno.test('a hero walks every road into a town to its middle, and out', () => {
  let wrong: string[] = []
  for (let id of ['ashkeep', 'rimeholt', 'sunkenkirk']) {
    let v = vale()
    for (let { from, to, c } of roadsOf(id)) {
      let name = `${id} from ${from == id ? to : from}`
      let way = Array.from(c.xs, (x, i): Spot => [x, c.zs[i]])
      if (from != id) way.reverse()
      way = way.slice(0, LAST + 1).filter((_, i) => i % STEP == 0).reverse()
      let last: Vec | undefined
      for (let at of way) {
        let [next] = footing(v, at, 1.5)
        if (!next) {
          wrong.push(`${name}: no footing at ${at}`)
          break
        }
        if (last) {
          let far = Math.hypot(next[0] - last[0], next[2] - last[2])
          // The walker keeps a route both ways, so each way has a fresh end.
          let back: Vec = [last[0], last[1], last[2] + 0.01]
          for (let path of [walk(v, last, next), walk(v, next, back)]) {
            if (path.length < 2) wrong.push(`${name}: blocked at ${at}`)
            else if (length(path) > far * 1.5 + 6) {
              wrong.push(`${name}: a long way round at ${at}`)
            }
          }
        }
        last = next
      }
      // A well or a fire may stand at the very middle.
      if (
        last &&
        !footing(v, arriveOf(id), 8).some((m) => walk(v, last!, m).length > 1)
      ) wrong.push(`${name}: never reaches the middle`)
    }
  }
  assert(!wrong.length, wrong.join('\n'))
})
