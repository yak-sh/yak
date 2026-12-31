import { test } from '@yaks/testing'
import { facade } from './facade.ts'
import { type Dress, type Plan, raise } from './kit.ts'
import { key } from '@yaks/voxel/mesh'

const dress: Dress = {
  wall: 0xc2573e,
  stone: 0xc2573e,
  roofs: [0xc2573e],
  timber: 0x553322,
  trim: 0x446677,
  floor: 0x997755,
  door: 0x775533,
}
const plan: Plan = {
  name: 'workroom on the road',
  size: [8, 7],
  storeys: [{
    height: 3,
    doors: [{ side: 'south', at: 1.1, wide: 1.49 }],
    windows: [
      { side: 'north', at: 0, wide: 1.2 },
      { side: 'east', at: 0 },
      { side: 'west', at: 0 },
    ],
  }],
  more: (k) =>
    facade(k, { awning: { at: 1.1, wide: 2.5, colors: [0x987955, 0xccbb77] } }),
}
const same = (got: unknown, expected: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    throw new Error(`${JSON.stringify(got)} != ${JSON.stringify(expected)}`)
  }
}

test('Facade metadata follows rounded cuts and exterior planes, not door leaves', () => {
  const b = raise(plan, dress, 0)
  same(b.doors.length, 2)
  same(
    b.openings.map((
      { kind, side, at, wide, tall },
    ) => [kind, side, at, wide, tall]),
    [
      ['door', 'south', [1, 0.5, 3.5], 1.5, 2.25],
      ['window', 'north', [0.125, 1.25, -3.5], 1.25, 1.25],
      ['window', 'east', [4, 1.25, 0.125], 1.25, 1.25],
      ['window', 'west', [-4, 1.25, 0.125], 1.25, 1.25],
    ],
  )
  same(b.canopies.map(({ at, wide }) => [at, wide]), [[[1, 3.375, 3.5], 2.5]])
  same(b.roofing.has(key(0, 0, 0)), false)
  same(b.roofing.size > 0, true)
  same(
    b.awningCells.length > 0 && b.awningCells.every((k) => b.shell.has(k)),
    true,
  )
  same(
    b.shutterCells.length > 0 && b.shutterCells.every((k) => b.shell.has(k)),
    true,
  )
})

test('Re-raising an edited plan does not reuse its old openings or awning', () => {
  const before = raise(plan, dress, 0)
  const after = raise(
    {
      ...plan,
      more: undefined,
      size: [8, 8],
      storeys: [{ height: 3, doors: [{ side: 'east', at: 0, wide: 1.25 }] }],
    },
    dress,
    0,
  )
  same(after.openings.map(({ side, at, wide }) => [side, at, wide]), [
    ['east', [4, 0.5, 0.125], 1.25],
  ])
  same(after.canopies.length, 0)
  same(after.shutterCells.length, 0)
  same(before.canopies.length, 1)
})
