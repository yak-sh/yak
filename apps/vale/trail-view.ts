// The people and lamps on the circuits' ways (trails.ts), drawn round the hero.
// A few posts, lanterns and figures are kept and moved to whatever is near, so
// a longer road draws no more.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import type { Vec } from '@yaks/voxel/mesh'
import type { Glow } from './buildings/kit.ts'
import { sunAt } from './day.ts'
import { BUILD, person } from './figures.ts'
import type { Vale } from './terrain.ts'
import { folkNear, lampsNear } from './trails.ts'

// How far off they are drawn, in metres, how many lamps, and how often the
// lamps near are looked for, in seconds.
let FAR = 75, LAMPS = 10, LOOK = 0.15
let AMBER = 0xffac53
let LOOKS = [
  { tint: '#6b4f8a', hair: '#2f2430', skin: '#b7774d' },
  { tint: '#4b7167', hair: '#523323', skin: '#96583d' },
  { tint: '#8d6947', hair: '#8a7a5c', skin: '#c98f68' },
]

export let trailView = (scene: THREE.Scene, v: Vale, halo: THREE.Texture) => {
  let box = new THREE.BoxGeometry(1, 1, 1)
  let wood = new THREE.MeshLambertMaterial({ color: 0x47382b })
  let glass = new THREE.MeshBasicMaterial({
    color: AMBER,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  let light = () =>
    new THREE.SpriteMaterial({
      map: halo,
      color: AMBER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  let roadside = light(), carried = light()
  let add = <T extends THREE.Object3D>(o: T): T => {
    o.visible = false
    scene.add(o)
    return o
  }
  let lamps: { post: THREE.Mesh; lantern: THREE.Mesh; glow: THREE.Sprite }[] =
    []
  let lampFor = (i: number) => {
    if (lamps[i]) return lamps[i]
    let post = add(new THREE.Mesh(box, wood))
    post.scale.set(0.12, 1.25, 0.12)
    let lantern = add(new THREE.Mesh(box, glass))
    lantern.scale.setScalar(0.2)
    let glow = add(new THREE.Sprite(roadside))
    glow.scale.setScalar(2.4)
    return lamps[i] = { post, lantern, glow }
  }
  type Walking = { figure: ReturnType<typeof person>; glow: THREE.Sprite }
  let folk: Walking[] = []
  let walkerFor = (i: number): Walking => {
    if (folk[i]) return folk[i]
    let figure = person(BUILD, LOOKS[i % LOOKS.length])
    add(figure.root)
    let glow = add(new THREE.Sprite(carried))
    glow.scale.setScalar(2.7)
    return folk[i] = { figure, glow }
  }
  let near: ReturnType<typeof lampsNear> = []
  let glows: Glow[] = [], since = Infinity
  return {
    /** what shines just now, for the world's one near light */
    glows: (): readonly Glow[] => glows,
    tick: (
      x: number,
      z: number,
      now: number,
      lit: ReadonlySet<string>,
      dt: number,
    ) => {
      if ((since += dt) > LOOK) {
        since = 0
        near = lampsNear(v, x, z, FAR).slice(0, LAMPS)
      }
      glows = []
      let shine = (at: Vec, size: number) =>
        glows.push({ at, size, color: AMBER })
      let dark = 1 - sunAt(now / 1000), power = 0.25 + 0.75 * dark
      glass.opacity = power * 0.98
      roadside.opacity = power * 0.72
      // A lamp somebody carries is out by day.
      carried.opacity = dark * 0.72
      for (let i = 0; i < Math.max(near.length, lamps.length); i++) {
        let l = lampFor(i), at = near[i], on = !!at && lit.has(at.way)
        l.post.visible = !!at
        l.lantern.visible = l.glow.visible = on
        if (!at) continue
        let [px, py, pz] = at.feet
        l.post.position.set(px, py + 0.62, pz)
        l.lantern.position.set(px, py + 1.26, pz)
        l.glow.position.copy(l.lantern.position)
        if (on) shine([px, py + 1.26, pz], 2.4)
      }
      let out = folkNear(v, x, z, FAR, now)
      for (let i = 0; i < Math.max(out.length, folk.length); i++) {
        let w = walkerFor(i), f = out[i]
        w.figure.root.visible = !!f
        w.glow.visible = !!f && dark > 0.05
        if (!f) continue
        w.figure.root.position.set(f.x, f.y, f.z)
        w.figure.root.rotation.y = f.yaw
        w.figure.animate({
          speed: f.walking ? 1.45 : 0,
          swing: -1,
          roll: -1,
          down: false,
          air: false,
          hurt: 0,
          t: now / 1000 + i,
        }, dt)
        let at: Vec = [
          f.x + Math.cos(f.yaw) * 0.66,
          f.y + 1.47,
          f.z - Math.sin(f.yaw) * 0.66,
        ]
        w.glow.position.set(...at)
        if (dark > 0.05) shine(at, 2.7)
      }
    },
  }
}
