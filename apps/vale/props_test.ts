// Prop models at each voxel size, and what a walker does at one.
import { walk } from '@yaks/voxel/walker'
import { footing } from './sim.ts'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStrictEquals } from '@std/assert'
import { fights, key, pack, profileOf, unkey } from '@yaks/voxel/mesh'
import { bulk, KINDS, model, modelKey } from './props.ts'
import { flat } from './terrain.ts'

let neighbors = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
].map(([x, y, z]) => key(x, y, z) - key(0, 0, 0))

let well = KINDS.well.make(0).vox

test('finer tree and rock voxels keep their outline and share each mesh', () => {
  for (let kind of ['oak', 'rock', 'shorepine']) {
    for (let turn = 0; turn < 4; turn++) {
      let base = model(kind, 1, turn)
      let fine = model(kind, 1, turn, true, 0.125)
      let small = model(kind, 1, turn, true, 0.25)
      let chunky = model(kind, 1, turn, true, 2)
      assertEquals(profileOf(fine).room, profileOf(base).room)
      assertEquals(profileOf(chunky).room, profileOf(base).room)
      assert(fine.idx.length > base.idx.length)
      assertEquals([fine.bw[2], small.bw[2], chunky.bw[2]], [0.125, 0.25, 2])
      assertEquals(fights(pack(fine)), [])
      assertStrictEquals(fine, model(kind, 1, turn, true, 0.125))
      assert(
        modelKey(kind, 1, turn, true, 0.125) !=
          modelKey(kind, 1, turn),
      )
    }
  }
  assertStrictEquals(model('well', 1, 0, true, 0.125), model('well', 1))
})

test('the well has no pieces hanging apart from its footing', () => {
  let unseen = new Set(well.keys())
  while (unseen.size) {
    let first = unseen.values().next().value!
    let queue = [first], grounded = false
    unseen.delete(first)
    for (let k of queue) {
      let [, y] = unkey(k)
      if (y == 0) grounded = true
      for (let offset of neighbors) {
        let neighbor = k + offset
        if (unseen.delete(neighbor)) queue.push(neighbor)
      }
    }
    assert(grounded)
  }
})

test('a hero jumps across a fire but cannot run through it', () => {
  let { r, tall } = bulk('fire', 0)
  let v = flat(5, [{ x: 20, z: 20, r, top: 5 + tall }])
  let run = (jump: boolean) => {
    let body = {
      x: 18.4,
      y: 5,
      z: 20,
      vy: 0,
      yaw: 0,
      speed: 0,
      gait: 'idle',
    }
    for (let i = 0; i < 60; i++) {
      body = walk(
        footing(v),
        body,
        { x: 1, z: 0, jump: jump && i == 0 },
        1 / 60,
        5,
      )
    }
    return body.x
  }
  assert(run(false) < 19)
  assert(run(true) > 21.5)
})
