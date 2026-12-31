// What a hero leaves standing or holds up is drawn from the shared frame: a
// second page shows the same mark for the same time, and drawing it changes
// nothing a blow takes.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { hits, install, wielding } from './fight_fixture.ts'
import { BUILD } from './figures.ts'
import type { Pair } from './moves.ts'
import type { Frame } from './play.ts'
import { type Owner, standing } from './standing.ts'
import { flat } from './terrain.ts'

let LOOK = { tint: '#41643a', hair: '#4b3220', skin: '#ddb184' }
let owners = (f: Frame, me: string) => (eid: string): Owner | null => {
  let o = eid == me ? f : f.others.find((o) => o.eid == eid)
  return o
    ? { x: o.body.x, y: o.body.y, z: o.body.z, look: LOOK, dress: {} }
    : null
}
let page = (me: string) => {
  let scene = new THREE.Scene(), stage = standing(scene, flat(5), BUILD)
  return {
    scene,
    draw: (f: Frame) => stage.tick(f, owners(f, me)),
    /** each rim's radius and how much of it is left, with where it lies */
    rims: () => {
      let seen: number[][] = []
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return
        if (!(o.geometry instanceof THREE.RingGeometry)) return
        let { x, y, z } = o.parent!.position
        seen.push([
          o.geometry.parameters.outerRadius,
          o.geometry.drawRange.count,
          x,
          y,
          z,
        ])
      })
      return seen
    },
  }
}
let marks = (f: Frame) => ({
  now: f.now,
  anchors: f.anchors,
  areas: f.areas,
  guards: f.guards,
})

type Case = {
  name: string
  family: string
  pair?: Pair
  skills?: string[]
  slot: number
  radius: number
  tied?: boolean
}
let CASES: Case[] = [
  {
    name: 'trap',
    family: 'bow',
    pair: ['stake', 'spring'],
    slot: 1,
    radius: 3,
  },
  {
    name: 'thread',
    family: 'dagger',
    pair: ['slip', 'recall'],
    slot: 1,
    radius: 0.6,
    tied: true,
  },
  {
    name: 'banner',
    family: 'sword',
    pair: ['escort', 'standard'],
    skills: ['keen', 'sweep'],
    slot: 2,
    radius: 0.6,
  },
  {
    name: 'decoy',
    family: 'dagger',
    skills: ['fleet', 'nimble', 'assassin'],
    slot: 2,
    radius: 0.6,
  },
]

test('two pages show each mark in the same place with the same time left', () => {
  install({ speed: 0.01 })
  for (let c of CASES) {
    let w = wielding(c.family)({ f: [70, 74] }, c.skills, c.pair, 1, {
      a: [70, 70],
      b: [74, 70],
    })
    let one = page('a'), two = page('b')
    w.run('a', 600, { ability: c.slot })
    let was = Infinity
    for (let i = 0; i < 3; i++) {
      let mine = w.step('a'), theirs = w.step('b')
      assertEquals(marks(theirs), marks(mine), c.name)
      let a = mine.anchors.find((a) => a.kind == c.name)!
      assert(a, c.name)
      assertEquals([a.radius || 0.6, a.tied], [c.radius, !!c.tied], c.name)
      one.draw(mine)
      two.draw(theirs)
      assertEquals(two.rims(), one.rims(), c.name)
      // A decoy is measured by its bones, which a renderer would place.
      one.scene.updateMatrixWorld(true)
      let size = new THREE.Box3().setFromObject(one.scene)
        .getSize(new THREE.Vector3())
      assert(size.y > 0.3 && size.y < 3, `${c.name} is a hero's size`)
      let left = Math.max(...one.rims().map(([, n]) => n))
      assert(left < was, `${c.name} runs down`)
      was = left
      w.wait(1000)
    }
    // Past its end neither page holds anything of it.
    w.wait(20_000)
    for (let i = 0; i < 2; i++) {
      one.draw(w.step('a'))
      two.draw(w.step('b'))
      w.wait(300)
    }
    assertEquals([one.rims(), two.rims()], [[], []], c.name)
  }
})

test('a raised guard rings its hero on both pages until it drops', () => {
  install({ speed: 0.01 })
  let w = wielding('hammer')({}, [], ['brace', 'bell'], 1, {
    a: [70, 70],
    b: [74, 70],
  })
  w.run('a', 100, { ability: 1 })
  let mine = w.step('a'), theirs = w.step('b')
  assertEquals(mine.guards.map((g) => g.eid), ['a'])
  assertEquals(theirs.guards, mine.guards)
  assertEquals(mine.guards[0].until - mine.guards[0].from, 450)
  w.wait(450)
  assertEquals([w.step('a').guards, w.step('b').guards], [[], []])
})

test('Transplant moves the ring with the grove, and Cinder ends it', () => {
  install({ speed: 0.01 })
  let cast = (pair: Pair, skills: string[] = []) => {
    let w = wielding('staff')({}, skills, pair), p = page('a')
    w.run('a', 700, { ability: 1 })
    p.draw(w.step('a'))
    let [before] = p.rims()
    for (let t = 0; t < 1000; t += 50) {
      w.step('a', { move: [1, 0] }, 0.05)
      w.wait(50)
    }
    w.run('a', 700, { ability: 2 })
    let f = w.step('a')
    p.draw(f)
    w.wait(300)
    p.draw(w.step('a'))
    return { before, after: p.rims(), f }
  }
  let { before, after, f } = cast(['grove', 'transplant'], [
    'focus',
    'inferno',
    'flow',
  ])
  assertEquals(after.length, 1)
  assertEquals([after[0][0], after[0][2]], [4, f.areas[0].x])
  assert(after[0][2] > before[2] + 3, 'it moved')
  assert(after[0][1] < before[1], 'with the time it had left')
  assertEquals(cast(['grove', 'cinder']).after, [])
})

test('drawing changes no hit and nothing in the frame', () => {
  install({ speed: 0.01 })
  let play = (drawn: boolean) => {
    let w = wielding('bow')({ f: [70, 72] }, [], ['stake', 'spring'])
    let p = page('a'), dealt: unknown[] = []
    for (let slot of [1, 0, 2, 0]) {
      for (let t = 0; t < 900; t += 50) {
        let f = w.step('a', t ? {} : { ability: slot }, 0.05)
        w.wait(50)
        for (let e of hits(f.events)) {
          dealt.push(e.type == 'hit' && [e.eid, e.by, w.now()])
        }
        if (!drawn) continue
        let was = structuredClone(marks(f))
        p.draw(f)
        assertEquals(marks(f), was)
      }
    }
    return dealt
  }
  let plain = play(false)
  assert(plain.length > 0)
  assertEquals(play(true), plain)
})
