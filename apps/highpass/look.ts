/** Highpass's low-poly look: the valley baked into one flat-shaded mesh with
 * vertex colours, small figures for the party, and an arena for fights. It
 * draws values the page hands it and keeps no game state; replacing it
 * changes nothing about play. Frames are drawn only while something moves. */
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { renderer } from '@yaks/stage/render'
import {
  COLS,
  type Hex,
  key,
  ROWS,
  same,
  type SiteKind,
  snowed,
  spot,
  type World,
} from './world.ts'
import type { Cls, FoeKind } from './rules.ts'

export const HERO_COLORS = ['#e0603f', '#3f8fe0', '#e8b53a', '#a273e6']

const GROUND: Record<string, [string, string]> = {
  meadow: ['#a9c277', '#7a5e44'],
  grass: ['#93b86a', '#7a5e44'],
  forest: ['#6f9a55', '#6b5240'],
  hill: ['#9aa86e', '#6e5a48'],
  rock: ['#9b9a92', '#6f6e6a'],
  peak: ['#a8a8a2', '#77767a'],
  water: ['#5d9fb5', '#3f7e95'],
  bridge: ['#9a7150', '#6b4a33'],
}
const SNOW = '#eef2f6', FOG = '#3a4356'

/** Collects flat-shaded triangles with a colour each. */
class Mesher {
  pos: number[] = []
  col: number[] = []
  #c = new THREE.Color()
  tri(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    color: string | THREE.Color,
  ) {
    this.#c.set(color)
    for (let v of [a, b, c]) {
      this.pos.push(v.x, v.y, v.z)
      this.col.push(this.#c.r, this.#c.g, this.#c.b)
    }
  }
  /** Bakes a three.js shape in, moved by `m`, in one colour. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, color: string) {
    let flat = g.index ? g.toNonIndexed() : g
    let p = flat.getAttribute('position')
    let v = new THREE.Vector3()
    this.#c.set(color)
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m)
      this.pos.push(v.x, v.y, v.z)
      this.col.push(this.#c.r, this.#c.g, this.#c.b)
    }
    if (flat !== g) flat.dispose()
    g.dispose()
  }
  geometry() {
    let g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.computeVertexNormals()
    return g
  }
}

let shade = (color: string, f: number) =>
  new THREE.Color(color).lerp(
    new THREE.Color(f > 0 ? '#ffffff' : '#000000'),
    Math.abs(f),
  )
let noiseAt = (a: number, b: number, c: number) => {
  let h = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453
  return h - Math.floor(h)
}
let at = (x: number, y: number, z: number, s = 1, ry = 0, sy = s) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry),
    new THREE.Vector3(s, sy, s),
  )

/** One hex prism: a faceted top and its sides down to the table. */
let prism = (
  m: Mesher,
  [x, z]: [number, number],
  h: number,
  top: string,
  side: string,
  seed: [number, number],
) => {
  let R = 0.5
  let rim = [0, 1, 2, 3, 4, 5].map((i) => {
    let a = ((60 * i - 30) * Math.PI) / 180
    return new THREE.Vector3(x + R * Math.cos(a), h, z + R * Math.sin(a))
  })
  let mid = new THREE.Vector3(x, h + 0.035, z)
  for (let i = 0; i < 6; i++) {
    let f = (noiseAt(seed[0], seed[1], i) - 0.5) * 0.08
    m.tri(mid, rim[(i + 1) % 6], rim[i], shade(top, f))
    let a = rim[i], b = rim[(i + 1) % 6]
    let a0 = new THREE.Vector3(a.x, -0.25, a.z),
      b0 = new THREE.Vector3(b.x, -0.25, b.z)
    m.tri(a, b, b0, side)
    m.tri(a, b0, a0, side)
  }
}

let pine = (
  m: Mesher,
  x: number,
  y: number,
  z: number,
  s: number,
  snow: boolean,
) => {
  m.add(
    new THREE.CylinderGeometry(0.02, 0.03, 0.08, 5),
    at(x, y + 0.04, z, s),
    '#6b4a33',
  )
  m.add(new THREE.ConeGeometry(0.13, 0.22, 6), at(x, y + 0.17, z, s), '#3f6b4f')
  m.add(
    new THREE.ConeGeometry(0.1, 0.18, 6),
    at(x, y + 0.29, z, s),
    snow ? '#dfe8ea' : '#46755a',
  )
}
let rock = (
  m: Mesher,
  x: number,
  y: number,
  z: number,
  s: number,
  color = '#8c8b86',
) =>
  m.add(
    new THREE.DodecahedronGeometry(0.1, 0),
    at(x, y + 0.04, z, s, s * 2, s * 0.7),
    color,
  )
let peak = (m: Mesher, x: number, y: number, z: number, s: number) => {
  m.add(
    new THREE.ConeGeometry(0.42, 0.75, 5),
    at(x, y + 0.37, z, s, 0.4),
    '#8e8d88',
  )
  m.add(new THREE.ConeGeometry(0.2, 0.3, 5), at(x, y + 0.6, z, s, 0.4), SNOW)
}
let house = (
  m: Mesher,
  x: number,
  y: number,
  z: number,
  s: number,
  roof: string,
  wall = '#e7dcc4',
) => {
  m.add(new THREE.BoxGeometry(0.2, 0.14, 0.16), at(x, y + 0.07, z, s), wall)
  m.add(
    new THREE.ConeGeometry(0.17, 0.12, 4),
    at(x, y + 0.2, z, s, Math.PI / 4),
    roof,
  )
}
let tent = (m: Mesher, x: number, y: number, z: number, color: string) =>
  m.add(
    new THREE.ConeGeometry(0.12, 0.17, 4),
    at(x, y + 0.085, z, 1, 0.3),
    color,
  )
let flag = (m: Mesher, x: number, y: number, z: number, color: string) => {
  m.add(
    new THREE.CylinderGeometry(0.008, 0.008, 0.3, 4),
    at(x, y + 0.15, z),
    '#5b4030',
  )
  m.add(
    new THREE.BoxGeometry(0.1, 0.06, 0.01),
    at(x + 0.05, y + 0.27, z),
    color,
  )
}
let wolf = (
  m: Mesher,
  x: number,
  y: number,
  z: number,
  s = 1,
  color = '#9aa3ad',
) => {
  m.add(new THREE.BoxGeometry(0.2, 0.08, 0.08), at(x, y + 0.1, z, s), color)
  m.add(
    new THREE.ConeGeometry(0.05, 0.1, 4),
    at(x - 0.13 * s, y + 0.12, z, s, 0).multiply(
      new THREE.Matrix4().makeRotationZ(Math.PI / 2),
    ),
    color,
  )
  for (let dx of [-0.07, 0.07]) {
    m.add(
      new THREE.BoxGeometry(0.03, 0.07, 0.03),
      at(x + dx * s, y + 0.035, z + 0.025 * s, s),
      '#6e7680',
    )
    m.add(
      new THREE.BoxGeometry(0.03, 0.07, 0.03),
      at(x + dx * s, y + 0.035, z - 0.025 * s, s),
      '#6e7680',
    )
  }
}
let crow = (m: Mesher, x: number, y: number, z: number, s = 1) => {
  m.add(
    new THREE.OctahedronGeometry(0.07, 0),
    at(x, y + 0.3, z, s, 0, s * 0.6),
    '#2d3340',
  )
  m.add(
    new THREE.ConeGeometry(0.05, 0.16, 3),
    at(x + 0.04 * s, y + 0.36, z, s, 0.8),
    '#3b4252',
  )
}
let figure = (
  m: Mesher,
  x: number,
  y: number,
  z: number,
  color: string,
  s = 1,
) => {
  m.add(new THREE.ConeGeometry(0.09, 0.26, 6), at(x, y + 0.13, z, s), color)
  m.add(
    new THREE.IcosahedronGeometry(0.055, 0),
    at(x, y + 0.3, z, s),
    '#efcfa6',
  )
  m.add(
    new THREE.ConeGeometry(0.065, 0.09, 6),
    at(x, y + 0.37, z, s),
    shade(color, -0.3).getStyle(),
  )
}
let ram = (m: Mesher, x: number, y: number, z: number, s = 1) => {
  m.add(
    new THREE.DodecahedronGeometry(0.12, 0),
    at(x, y + 0.14, z, s, 0, s * 0.8),
    '#e9e2d0',
  )
  m.add(
    new THREE.TorusGeometry(0.05, 0.018, 4, 6, Math.PI * 1.4),
    at(x - 0.1 * s, y + 0.2, z + 0.05, s),
    '#a9946a',
  )
  m.add(
    new THREE.TorusGeometry(0.05, 0.018, 4, 6, Math.PI * 1.4),
    at(x - 0.1 * s, y + 0.2, z - 0.05, s),
    '#a9946a',
  )
}
let storm = (m: Mesher, x: number, y: number, z: number, s = 1) => {
  for (let i = 0; i < 5; i++) {
    m.add(
      new THREE.IcosahedronGeometry(0.16 - i * 0.02, 0),
      at(
        x + Math.sin(i * 2.1) * 0.1 * s,
        y + 0.25 + i * 0.12 * s,
        z + Math.cos(i * 2.1) * 0.08,
        s,
      ),
      i % 2 ? '#dfe6ee' : '#c4ced9',
    )
  }
}

/** What sits at a site, baked into the valley. */
let siteShape = (
  m: Mesher,
  kind: SiteKind,
  x: number,
  y: number,
  z: number,
) => {
  switch (kind) {
    case 'lowvale':
      house(m, x - 0.15, y, z - 0.05, 1, '#c4664a')
      house(m, x + 0.15, y, z + 0.08, 0.9, '#b4553e')
      house(m, x + 0.02, y, z - 0.2, 1.1, '#3f6fa8', '#efe6d0')
      return flag(m, x + 0.25, y, z - 0.2, '#f2c14e')
    case 'tollhouse':
      house(m, x, y, z, 1.2, '#6b4a33', '#b49b7a')
      return flag(m, x + 0.2, y, z, '#f2c14e')
    case 'cloudhold':
      house(m, x - 0.12, y, z, 1, '#3f6fa8', '#efe6d0')
      house(m, x + 0.15, y, z + 0.1, 0.8, '#c4664a', '#efe6d0')
      return flag(m, x + 0.05, y, z - 0.2, '#e0603f')
    case 'camp':
      tent(m, x - 0.1, y, z, '#c98d4e')
      return tent(m, x + 0.12, y, z + 0.06, '#b07a48')
    case 'cairn':
      for (let i = 0; i < 4; i++) {
        rock(m, x, y + i * 0.06, z, 1 - i * 0.2, '#9a978e')
      }
      return
    case 'crevasse':
      return m.add(
        new THREE.BoxGeometry(0.5, 0.02, 0.08),
        at(x, y + 0.005, z, 1, 0.5),
        '#1f2430',
      )
    case 'traveller':
      return figure(m, x, y, z, '#7d8a6a', 0.8)
    case 'wolves':
      wolf(m, x - 0.1, y, z, 1)
      return wolf(m, x + 0.12, y, z + 0.1, 0.85, '#b2b9c1')
    case 'crows':
      crow(m, x - 0.08, y, z)
      return crow(m, x + 0.1, y - 0.05, z + 0.08, 0.8)
    case 'bandits':
      figure(m, x - 0.08, y, z, '#5b4a3a')
      return figure(m, x + 0.1, y, z + 0.08, '#6b3a3a', 0.9)
    case 'ram':
      return ram(m, x, y, z, 1.2)
  }
}

export type Board = {
  world: World
  day: number
  seen: Set<string>
  cleared: Set<string>
}

/** The valley as one mesh: ground, snow, fog, scenery and what waits at each
 * site that is still standing. */
let bake = ({ world, day, seen, cleared }: Board): THREE.BufferGeometry => {
  let m = new Mesher()
  for (let t of world.tiles) {
    let [x, z] = spot(t.at)
    let open = seen.has(key(t.at))
    let snow = snowed(t.at, day) && t.ground !== 'water'
    let [top, side] = GROUND[t.ground]
    if (snow) top = SNOW
    if (!open) {
      top = new THREE.Color(top).lerp(new THREE.Color(FOG), 0.78).getStyle()
      side = new THREE.Color(side).lerp(new THREE.Color('#252b38'), 0.75)
        .getStyle()
    }
    prism(m, [x, z], t.height, top, side, t.at)
    let y = t.height
    let n = (i: number) => noiseAt(t.at[0], t.at[1], i + 10) - 0.5
    let site = world.sites.find((s) => same(s.at, t.at))
    if (site) {
      let gone = cleared.has(key(site.at)) &&
        !['lowvale', 'tollhouse', 'camp'].includes(site.kind)
      if ((open || site.kind === 'cloudhold') && !gone) {
        siteShape(m, site.kind, x, y, z)
      }
      if (site.kind === 'cloudhold' && !cleared.has(key(site.at))) {
        storm(m, x, y + 0.4, z - 0.1, 1.2)
      }
      continue
    }
    if (!open) continue
    if (t.ground === 'forest') {
      for (let i = 0; i < 3; i++) {
        pine(
          m,
          x + n(i) * 0.5,
          y,
          z + n(i + 3) * 0.4,
          0.9 + n(i + 6) * 0.4,
          snow,
        )
      }
    } else if (t.ground === 'hill' && n(1) > 0.1) {
      pine(m, x + n(2) * 0.3, y, z, 0.9, snow)
    } else if (t.ground === 'rock' && n(3) > -0.1) {
      rock(m, x + n(4) * 0.3, y, z + n(5) * 0.2, 1.2)
    } else if (t.ground === 'peak') peak(m, x, y, z, 0.9 + n(6) * 0.3)
    else if (t.ground === 'bridge') {
      m.add(
        new THREE.BoxGeometry(0.86, 0.04, 0.3),
        at(x, y + 0.02, z),
        '#8a6446',
      )
    }
  }
  return m.geometry()
}

let heroShape = (color: string, cls: Cls): THREE.Group => {
  let m = new Mesher()
  figure(m, 0, 0, 0, color, 1.25)
  if (cls === 'guide') {
    m.add(
      new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4),
      at(0.1, 0.22, 0),
      '#7a5538',
    )
  }
  if (cls === 'medic') {
    m.add(new THREE.BoxGeometry(0.08, 0.08, 0.04), at(-0.1, 0.16, 0), '#f2efe8')
  }
  if (cls === 'tinker') {
    m.add(new THREE.BoxGeometry(0.1, 0.14, 0.07), at(0, 0.18, 0.09), '#8a6a4a')
  }
  if (cls === 'runner') {
    m.add(
      new THREE.ConeGeometry(0.03, 0.12, 3),
      at(0.08, 0.3, 0.02, 1, 1.2),
      '#f2c14e',
    )
  }
  let g = new THREE.Group()
  g.add(new THREE.Mesh(m.geometry(), MATERIAL))
  let ring = new THREE.Mesh(
    new THREE.RingGeometry(0.16, 0.21, 6),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.rotation.z = Math.PI / 6
  ring.position.y = 0.02
  g.add(ring)
  return g
}
let foeShape = (kind: FoeKind): THREE.Group => {
  let m = new Mesher()
  if (kind === 'wolf') wolf(m, 0, 0, 0, 1.6)
  if (kind === 'crow') crow(m, 0, 0, 0, 1.6)
  if (kind === 'bandit') figure(m, 0, 0, 0, '#6b3a3a', 1.3)
  if (kind === 'ram') ram(m, 0, 0, 0, 1.8)
  if (kind === 'whiteout') storm(m, 0, 0, 0, 1.6)
  let g = new THREE.Group()
  g.add(new THREE.Mesh(m.geometry(), MATERIAL))
  return g
}
let yakShape = () => {
  let m = new Mesher()
  m.add(new THREE.BoxGeometry(0.28, 0.16, 0.15), at(0, 0.14, 0), '#5a4234')
  m.add(new THREE.BoxGeometry(0.1, 0.1, 0.1), at(-0.17, 0.16, 0), '#4a3428')
  m.add(new THREE.BoxGeometry(0.12, 0.08, 0.16), at(0.03, 0.26, 0), '#c9a46a')
  m.add(
    new THREE.ConeGeometry(0.02, 0.08, 4),
    at(-0.2, 0.24, 0.05, 1, 0),
    '#efe6d2',
  )
  m.add(
    new THREE.ConeGeometry(0.02, 0.08, 4),
    at(-0.2, 0.24, -0.05, 1, 0),
    '#efe6d2',
  )
  for (
    let [dx, dz] of [[-0.09, 0.05], [-0.09, -0.05], [0.09, 0.05], [0.09, -0.05]]
  ) {
    m.add(new THREE.BoxGeometry(0.04, 0.08, 0.04), at(dx, 0.04, dz), '#3a2a20')
  }
  return new THREE.Mesh(m.geometry(), MATERIAL)
}

let MATERIAL = new THREE.MeshLambertMaterial({
  vertexColors: true,
  flatShading: true,
})

/** What the page asks the look to show this frame. */
export type Scene = {
  board: Board
  heroes: { k: number; cls: Cls; at: Hex; out: boolean; color: string }[]
  active: number
  reach: Hex[]
  path: Hex[]
  aims: { at: Hex; color: string }[]
  fight: null | {
    heroes: { k: number; cls: Cls; out: boolean; color: string }[]
    foes: { i: number; kind: FoeKind; down: boolean }[]
    turn: { side: 'hero' | 'foe'; i: number } | null
    target: number
  }
  moves: { k: number; path: Hex[] }[]
}

export type Look = {
  show(scene: Scene): void
  /** The hex under a screen point, or null. */
  pick(x: number, y: number): Hex | null
  /** The foe under a screen point in a fight, or null. */
  pickFoe(x: number, y: number): number | null
  hover(x: number, y: number): Hex | null
  pan(dx: number, dy: number): void
  zoom(f: number): void
  focus(h: Hex): void
  dispose(): void
}

const ARENA_Z = 40

export let createLook = (canvas: HTMLCanvasElement): Look => {
  let density = Math.min(devicePixelRatio || 1, 2)
  let gpu = renderer(canvas, 1, 1, density)
  gpu.shadowMap.enabled = false
  let scene = new THREE.Scene()
  scene.background = new THREE.Color('#2a3140')
  let camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120)
  scene.add(new THREE.HemisphereLight(0xeaf4ff, 0x6a5a4a, 1.6))
  let sun = new THREE.DirectionalLight(0xfff0d8, 2.2)
  sun.position.set(-6, 10, 4)
  scene.add(sun)

  let valley = new THREE.Mesh(new THREE.BufferGeometry(), MATERIAL)
  scene.add(valley)
  let boardKey = ''
  let marks = new THREE.Group()
  scene.add(marks)
  let party = new Map<number, THREE.Group>()
  let yak = yakShape()
  scene.add(yak)
  let arena = new THREE.Group()
  arena.position.set(0, 0, ARENA_Z)
  scene.add(arena)
  let arenaFoes = new Map<number, THREE.Group>()
  let arenaHeroes = new Map<number, THREE.Group>()
  let arenaKey = ''

  let view = { x: 0, z: 4, dist: 7.5, pitch: 0.95 }
  let goal = { ...view }
  let width = 0, height = 0
  let walks = new Map<number, { path: THREE.Vector3[]; t: number }>()
  let raf = 0
  let last = performance.now()
  let fighting = false

  let place = (h: Hex, lift = 0) => {
    let [x, z] = spot(h)
    let tile = current?.board.world.tiles[h[1] * COLS + h[0]]
    return new THREE.Vector3(x, (tile?.height ?? 0.4) + lift, z)
  }
  let current: Scene | null = null

  let frame = (now: number) => {
    raf = 0
    let dt = Math.min(0.05, (now - last) / 1000)
    last = now
    let moving = false
    let w = canvas.clientWidth, h = canvas.clientHeight
    if (w && h && (w !== width || h !== height)) {
      width = w
      height = h
      gpu.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    for (let [k, walk] of walks) {
      let g = party.get(k)
      if (!g) continue
      walk.t += dt * 4
      let i = Math.min(walk.path.length - 1, Math.floor(walk.t))
      let j = Math.min(walk.path.length - 1, i + 1)
      g.position.lerpVectors(
        walk.path[i],
        walk.path[j],
        Math.min(1, walk.t - i),
      )
      g.position.y += Math.abs(Math.sin(walk.t * Math.PI)) * 0.06
      if (walk.t >= walk.path.length - 1) walks.delete(k)
      moving = true
    }
    let lead = party.get(0)
    if (lead) {
      yak.position.lerp(
        lead.position.clone().add(new THREE.Vector3(0.22, 0, 0.14)),
        Math.min(1, dt * 6),
      )
      if (yak.position.distanceTo(lead.position) > 0.3) moving = true
    }
    for (let key of ['x', 'z', 'dist'] as const) {
      let d = goal[key] - view[key]
      view[key] += d * Math.min(1, dt * 6)
      if (Math.abs(d) > 0.002) moving = true
    }
    let tz = fighting ? ARENA_Z : 0
    camera.position.set(
      view.x,
      Math.sin(view.pitch) * view.dist,
      tz + view.z + Math.cos(view.pitch) * view.dist,
    )
    camera.lookAt(view.x, 0.3, tz + view.z)
    gpu.render(scene, camera)
    if (moving) wake()
  }
  let wake = () => {
    if (!raf) raf = requestAnimationFrame(frame)
  }

  let rebuild = (board: Board) => {
    let k = `${board.world.seed}/${board.day}/${board.seen.size}/${
      [...board.cleared].join(';')
    }`
    if (k === boardKey) return
    boardKey = k
    valley.geometry.dispose()
    valley.geometry = bake(board)
  }

  let ring = (h: Hex, color: string, opacity: number, inner = 0.36) => {
    let mesh = new THREE.Mesh(
      new THREE.RingGeometry(inner, 0.44, 6),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.rotation.z = Math.PI / 6
    mesh.position.copy(place(h, 0.045))
    marks.add(mesh)
  }

  let showFight = (fight: NonNullable<Scene['fight']>) => {
    let k = `${fight.heroes.map((h) => h.k).join()}|${
      fight.foes.map((f) => f.kind).join()
    }`
    if (k !== arenaKey) {
      arenaKey = k
      for (let c of [...arena.children]) arena.remove(c)
      arenaFoes.clear()
      arenaHeroes.clear()
      let m = new Mesher()
      for (let r = -3; r <= 3; r++) {
        for (let c = -4; c <= 4; c++) {
          let x = (c + 0.5 * (r & 1)) * Math.sqrt(3) * 0.5, z = r * 0.75
          let rim = Math.abs(c) >= 3 || Math.abs(r) >= 3
          let h = rim ? 0.35 + noiseAt(c, r, 1) * 0.15 : 0.12
          prism(m, [x, z], h, rim ? '#dfe7ec' : '#eef2f6', '#8c909b', [
            c + 40,
            r + 40,
          ])
          if (rim && noiseAt(c, r, 2) > 0.45) pine(m, x, h, z, 1.3, true)
        }
      }
      arena.add(new THREE.Mesh(m.geometry(), MATERIAL))
      fight.heroes.forEach((h, i) => {
        let g = heroShape(h.color, h.cls)
        g.position.set(-1.1 - (i % 2) * 0.45, 0.12, -0.9 + i * 0.6)
        g.rotation.y = -Math.PI / 2
        arena.add(g)
        arenaHeroes.set(h.k, g)
      })
      fight.foes.forEach((f, i) => {
        let g = foeShape(f.kind)
        g.userData.i = f.i
        g.position.set(1.1 + (i % 2) * 0.45, 0.12, -0.7 + i * 0.6)
        arena.add(g)
        arenaFoes.set(f.i, g)
      })
    }
    for (let h of fight.heroes) {
      let g = arenaHeroes.get(h.k)!
      g.rotation.z = h.out ? Math.PI / 2 : 0
      g.position.y = h.out ? 0.2 : 0.12
      let ring = g.children[1] as THREE.Mesh
      ;(ring.material as THREE.MeshBasicMaterial).opacity =
        fight.turn?.side === 'hero' && fight.turn.i === h.k ? 1 : 0.35
    }
    for (let f of fight.foes) {
      let g = arenaFoes.get(f.i)!
      g.visible = !f.down
      g.scale.setScalar(fight.target === f.i ? 1.12 : 1)
    }
  }

  return {
    show(s) {
      current = s
      rebuild(s.board)
      fighting = !!s.fight
      for (let c of [...marks.children]) {
        marks.remove(c)
        ;(c as THREE.Mesh).geometry.dispose()
      }
      for (let h of s.reach) ring(h, '#f2c14e', 0.45, 0.39)
      for (let h of s.path.slice(1)) ring(h, '#f2c14e', 0.95, 0.3)
      for (let a of s.aims) ring(a.at, a.color, 0.9, 0.41)
      for (let h of s.heroes) {
        let g = party.get(h.k)
        if (!g) {
          g = heroShape(h.color, h.cls)
          g.position.copy(place(h.at))
          scene.add(g)
          party.set(h.k, g)
        }
        g.visible = !h.out
        ;((g.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial)
          .opacity = h.k === s.active ? 1 : 0.5
      }
      // Several heroes on one hex stand side by side.
      let crowd = new Map<string, number>()
      for (let h of s.heroes) {
        let n = crowd.get(key(h.at)) ?? 0
        crowd.set(key(h.at), n + 1)
        let end = place(h.at).add(
          new THREE.Vector3((n - 0.5) * 0.18 * Math.min(1, n), 0, n * 0.06),
        )
        let move = s.moves.find((m) => m.k === h.k)
        let g = party.get(h.k)!
        if (move && move.path.length > 1) {
          walks.set(h.k, {
            path: [...move.path.slice(0, -1).map((p) => place(p)), end],
            t: 0,
          })
        } else if (!walks.has(h.k)) g.position.copy(end)
      }
      if (s.fight) showFight(s.fight)
      wake()
    },
    pick(x, y) {
      return this.hover(x, y)
    },
    hover(x, y) {
      if (!current || fighting) return null
      let r = canvas.getBoundingClientRect()
      let ray = new THREE.Raycaster()
      ray.setFromCamera(
        new THREE.Vector2(
          ((x - r.left) / r.width) * 2 - 1,
          -((y - r.top) / r.height) * 2 + 1,
        ),
        camera,
      )
      let hit = ray.intersectObject(valley)[0]
      if (!hit) return null
      // The nearest hex centre to the point that was hit.
      let best: Hex | null = null, d = Infinity
      let row = Math.round(hit.point.z / 0.75 + (ROWS - 1) / 2)
      for (let rr = row - 1; rr <= row + 1; rr++) {
        for (let c = 0; c < COLS; c++) {
          if (rr < 0 || rr >= ROWS) continue
          let [sx, sz] = spot([c, rr])
          let e = (sx - hit.point.x) ** 2 + (sz - hit.point.z) ** 2
          if (e < d) [d, best] = [e, [c, rr]]
        }
      }
      return d < 0.3 ? best : null
    },
    pickFoe(x, y) {
      if (!fighting) return null
      let r = canvas.getBoundingClientRect()
      let ray = new THREE.Raycaster()
      ray.setFromCamera(
        new THREE.Vector2(
          ((x - r.left) / r.width) * 2 - 1,
          -((y - r.top) / r.height) * 2 + 1,
        ),
        camera,
      )
      let hit = ray.intersectObjects([...arenaFoes.values()], true)[0]
      let o: THREE.Object3D | null = hit?.object ?? null
      while (o && o.userData.i === undefined) o = o.parent
      return o ? o.userData.i as number : null
    },
    pan(dx, dy) {
      let k = view.dist / 600
      goal.x = Math.max(-5, Math.min(5, goal.x - dx * k))
      goal.z = Math.max(-7, Math.min(7, goal.z - dy * k * 1.4))
      view.x = goal.x
      view.z = goal.z
      wake()
    },
    zoom(f) {
      goal.dist = Math.max(3.2, Math.min(14, goal.dist * f))
      wake()
    },
    focus(h) {
      let [x, z] = spot(h)
      goal.x = x
      goal.z = z - 0.6
      wake()
    },
    dispose() {
      cancelAnimationFrame(raf)
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose()
          for (let m of [o.material].flat()) m.dispose()
        }
      })
      gpu.dispose()
    },
  }
}
