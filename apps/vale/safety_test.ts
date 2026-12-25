// The villages' square and streets and the ways between places shelter a
// traveler, while creatures still live in the country beside them.
import { test } from '@yaks/testing'
import { seedBuildings } from './buildings_fixture.ts'
import { assert, assertEquals } from '@std/assert'
import { beastId, beastOf, BEASTS } from './beasts.ts'
import { dens, homesOf } from './homes.ts'
import { levelOf } from './levels.ts'
import { inVillage, prowl, rest, sheltered } from './sim.ts'
import { EDGE } from './streets.ts'
import { flat, hearthOf, streetsOf, vale, villageOf } from './terrain.ts'
import { lanesIn, nearWay, roadsOf } from './ways.ts'
import { seedDesigns } from './designs_fixture.ts'
import { seedThemes } from './themes_fixture.ts'

seedDesigns()
seedThemes()

seedBuildings()

let shelterGround = vale(), hearth = hearthOf('mossvale')!
let village = villageOf('mossvale')!
let street = streetsOf(shelterGround, village), side = EDGE * 2 + 1
let streetPoints = [...street.cells.keys()].map((j) => [
  hearth[0] + j % side - EDGE,
  hearth[1] + Math.floor(j / side) - EDGE,
])
let road = roadsOf('mossvale').find((r) => r.to == 'reedmarsh')!.c
let middle = Math.floor(road.xs.length / 2)
let dx = road.xs[middle + 1] - road.xs[middle - 1]
let dz = road.zs[middle + 1] - road.zs[middle - 1]
let len = Math.hypot(dx, dz)
let crossing = [road.xs[middle], road.zs[middle]]
let lane = lanesIn(0, 0, 256, 256, 0)[0]

test('the fire and traveled paths shelter a traveler', () => {
  let v = shelterGround
  assert(inVillage(...hearth))
  assertEquals(inVillage(hearth[0] + 20, hearth[1]), false)
  assert(sheltered(v, hearth[0] + 20, hearth[1]))

  let exposed = streetPoints.find(([x, z]) => !sheltered(v, x, z))
  assertEquals(exposed, undefined, `exposed street at ${exposed}`)

  let [x, z] = crossing
  assert(sheltered(v, x, z))
  assertEquals(nearWay(x - dz / len * 8, z + dx / len * 8, 3.5), false)
  assert(sheltered(v, lane.xs[0], lane.zs[0]))
})

test('creatures live and wander off traveled paths', () => {
  let v = vale()
  let homes = homesOf('mossvale')
  assert(homes.length > 0)
  for (let h of homes) {
    let name = BEASTS[h.beast].name
    assert(!sheltered(v, ...h.home), `${name} home`)
    for (let t of [0, 22_500, 45_000, 90_000]) {
      let b = rest(v, h.home, h.roam, h.seed, t)
      assert(!sheltered(v, b.x, b.z), `${name} wander`)
      for (let i = 1; i < 10; i++) {
        let x = h.home[0] + (b.x - h.home[0]) * i / 10
        let z = h.home[1] + (b.z - h.home[1]) * i / 10
        assert(!sheltered(v, x, z), `${name} crossed a path`)
      }
    }
  }
})

// Which creatures a land has is its dens (homes.ts `dens`), known without
// growing its ground.
test('slimes and thornbacks have dens in their lands', () => {
  let lives = (id: string, name: string) =>
    dens(levelOf(id)!).some((d) => d.beast == beastId(`beast:${name}`))
  assert(lives('mossvale', 'slime'))
  assert(lives('mossvale', 'thornback'))
  assert(lives('birchmere', 'slime'))
})

test('a creature pursuing a traveler stops at a road', () => {
  let c = roadsOf('mossvale').find((r) => r.to == 'reedmarsh')!.c
  let i = Math.floor(c.xs.length / 2)
  let dx = c.xs[i + 1] - c.xs[i - 1]
  let dz = c.zs[i + 1] - c.zs[i - 1]
  let len = Math.hypot(dx, dz)
  let [x, z] = [c.xs[i] - dz / len * 8, c.zs[i] + dx / len * 8]
  let v = flat(6)
  v.world = true
  let b = { x, y: 6, z, vy: 0, yaw: 0, speed: 0, gait: 'idle' }
  let boar = beastOf('beast:boar')!.combat!
  for (let j = 0; j < 100; j++) {
    b = prowl(v, b, boar, [x, z], 8, 1, j * 50, 0.05, {
      x: c.xs[i],
      z: c.zs[i],
    })
    assert(!sheltered(v, b.x, b.z))
  }
  assert(Math.hypot(b.x - x, b.z - z) > 2)
})
