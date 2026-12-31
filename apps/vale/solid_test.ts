// A placed building turned a quarter at a time (solid.ts `placed`): what it is
// built of turns with its doors and the places it is used, so a plan walked one
// way can be walked every way.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { key, type Vox } from '@yaks/voxel/mesh'
import type { Raised } from './buildings/kit.ts'
import { placed } from './solid.ts'

// One post off centre, and a use standing in the middle of it.
let vox: Vox = new Map([[key(2, 0, 0), 1], [key(2, 1, 0), 1]])
let raised: Raised = {
  vox,
  shell: vox,
  roofing: new Map(),
  openings: [],
  canopies: [],
  awningCells: [],
  shutterCells: [],
  size: 1,
  at: [0, 0, 0],
  floors: [0],
  foot: [6, 2],
  doors: [{
    hinge: [2.5, 0, 0.5],
    along: [1, 0],
    color: 1,
    into: [0, -1],
    wide: 1,
    tall: 2,
  }],
  uses: [{ for: 'bed', at: [2.5, 0, 0.5], yaw: 0 }],
  glows: [],
  stations: [],
}

test('a turned building keeps each door and use over what it was built on', () => {
  for (let turn of [0, 1, 2, 3]) {
    let b = placed({ kind: 'post', seed: 0 }, raised, [0, 0, 0], turn)
    let { i0, k0, w, d, at } = b.solid
    let built: number[][] = []
    for (let k = 0; k < d; k++) {
      for (let i = 0; i < w; i++) {
        let c = i + k * w
        if (at[c] < at[c + 1]) built.push([i0 + i + 0.5, k0 + k + 0.5])
      }
    }
    let [{ at: [x, , z] }] = b.uses
    let [{ hinge }] = b.doors
    assertEquals(built, [[x, z]], `turned ${turn}: the use`)
    assertEquals(built, [[hinge[0], hinge[2]]], `turned ${turn}: the door`)
  }
})
