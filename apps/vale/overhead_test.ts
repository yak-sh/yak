// The chart shows what the world stands on the ground, there and redesigned.
import { rows, seedBuildings } from './buildings_fixture.ts'
import { overhead } from './overhead.ts'
import { frontierId } from './frontier.ts'
import { builtOf, CHUNK, installBuildingDesigns, vale } from './terrain.ts'
import { arriveOf } from './ways.ts'
import { seedThemes } from './themes_fixture.ts'
import { treeAt } from './willow-plan.ts'

// The hosted runner has no @yaks/testing, so its three helpers are here.
let test = (name: string, run: () => void) => Deno.test(name, run)
let ok = (yes: unknown, why = 'expected a true value') => {
  if (!yes) throw new Error(why)
}
let equal = (got: unknown, want: unknown) =>
  ok(
    JSON.stringify(got) == JSON.stringify(want),
    `${JSON.stringify(got)} is not ${JSON.stringify(want)}`,
  )

seedThemes()
seedBuildings()
let v = vale(1)
let at = (x: number, z: number) => {
  let ci = Math.floor(x / CHUNK), ck = Math.floor(z / CHUNK)
  let { px } = overhead(v, [ci * CHUNK, ck * CHUNK, CHUNK])
  let i = (Math.floor(x) - ci * CHUNK + (Math.floor(z) - ck * CHUNK) * CHUNK) *
    4
  return [...px.slice(i, i + 4)]
}
let inn = builtOf('mossvale').find((p) => p.kind.startsWith('inn.'))!
let tree = treeAt('mossvale')!
let roof = at(inn.x, inn.z), crown = at(...tree)
let designOf = (kind: string) =>
  rows.find((row) => (row.building_design as { kind: string }).kind == kind)!
    .building_design as object
let changed = rows.map((row) =>
  (row.building_design as { kind: string }).kind == 'inn'
    ? { ...row, building_design: { ...designOf('cottage'), kind: 'inn' } }
    : row
)

test('a tiled roof and the willow cover the ground beneath them', () => {
  equal(roof[3], 255)
  ok(roof[2] > roof[0], `${roof}`)
  ok(crown[3] > 128, `${crown}`)
})

test('a redesigned building is charted in its new shape', () => {
  let edge = () => at(inn.x + 5, inn.z)
  let was = edge()
  try {
    installBuildingDesigns(changed)
    ok(String(edge()) != String(was), `${was}`)
  } finally {
    seedBuildings()
  }
  equal(edge(), was)
})

let [fx, fz] = arriveOf(frontierId(3, 2)).map((m) => Math.floor(m / CHUNK))
let far = [-1, 0, 1].flatMap((k) =>
  [-1, 0, 1].map((i) =>
    overhead(v, [(fx + i) * CHUNK, (fz + k) * CHUNK, CHUNK]).px
  )
)
test('land past the named villages charts what stands there', () =>
  ok(far.some((px) => px.some((n) => n > 0))))
