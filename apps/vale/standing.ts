// What heroes leave standing and hold up, drawn on the ground so a fight reads
// with no words on the screen: ground areas, traps and their wires, thread
// ends, decoys, banners, faults and raised guards. Each wears a rim that runs
// out as its time does, by the store's clock, so every page shows the same time
// left. A trap's or fault's rim is as wide as the blow its owner can call from
// it, and a line joins a hero to what they can cut or run back along.
//
// This only reads the frame (play.ts): nothing here says what a blow takes.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { pack } from '@yaks/voxel/mesh'
import { geometry, soft } from '@yaks/voxel/three'
import { type Anchor, TETHER } from './areas.ts'
import { type Build, type Dress, hero } from './figures.ts'
import { type Box, meshed } from './items.ts'
import { laid, LIFT } from './laid.ts'
import type { Frame } from './play.ts'
import { groundAt, type Vale } from './terrain.ts'

/** A hero as they are drawn this frame, and what they look like. */
export type Owner = {
  x: number
  y: number
  z: number
  look: { tint: string; hair: string; skin: string }
  dress: Dress
}

type Sign = {
  id: string
  x: number
  y: number
  z: number
  radius: number
  from: number
  until: number
  hex: number
  anchor?: Anchor
}

let TINTS: Record<string, number> = {
  fire: 0xe69875,
  life: 0xd2f78c,
  shadow: 0xcab2ff,
}
let HUES: Record<string, number> = {
  trap: 0xb8d45a,
  thread: 0xcab2ff,
  decoy: 0xcab2ff,
  banner: 0xffe08a,
  fault: 0xe0b070,
}
let GUARD = 0xffe08a
// How wide a rim is, and the rim of a mark no blow is called from, in metres.
let RIM = 0.12
let SMALL = 0.6
let SEGMENTS = 64
// How long a mark takes to rise, and to fade once it is used, in ms.
let RISE = 160
let FADE = 260

// In voxels `CELL` metres across, standing on the ground about its middle.
let CELL = 0.05
let LOOKS: Record<string, Box[]> = {
  trap: [
    [[-1, 0, -1], [2, 13, 2], 0x8a5a34],
    [[-0.5, 13, -0.5], [1, 3, 1], 0xf4e6c4],
    [[-6, 0, 3], [1.5, 7, 1.5], 0x9a6a40],
    [[5, 0, -5], [1.5, 7, 1.5], 0x9a6a40],
    [[-3, 4, -3], [6, 1.5, 6], 0x8da43a],
  ],
  peg: [[[-1, 0, -1], [2, 9, 2], 0x8a5a34]],
  thread: [
    [[-0.5, 0, -0.5], [1, 12, 1], 0x6238a8],
    [[-2, 11, -2], [4, 6, 4], 0xcab2ff],
  ],
  banner: [
    [[-1, 0, -1], [2, 46, 2], 0x7a5232],
    [[-1.5, 46, -1.5], [3, 3, 3], 0xffd45a],
    [[1, 26, -0.5], [16, 17, 1], 0xd9a02e],
    [[1, 32, -0.8], [16, 4, 1.6], 0xfbf7ea],
  ],
  fault: [
    [[-4, 0, -3], [8, 1, 6], 0x3b2a20],
    [[4, 0, 1], [9, 1, 3], 0x3b2a20],
    [[11, 0, 3], [3, 1, 9], 0x3b2a20],
    [[-13, 0, -2], [9, 1, 3], 0x3b2a20],
    [[-14, 0, -11], [3, 1, 10], 0x3b2a20],
    [[-1, 0, -14], [3, 1, 11], 0x3b2a20],
    [[-3, 0, 3], [3, 1, 11], 0x3b2a20],
    [[-2, 0.4, -1], [4, 1, 2], 0xffc066],
    [[4, 0, -9], [4, 5, 4], 0x9a7a55],
    [[-9, 0, 5], [5, 4, 4], 0x8a6a48],
  ],
}

let flat = (hex: number) =>
  new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  })

type Drawn = {
  sign: Sign
  root: THREE.Group
  fill: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  rim: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  prop: THREE.Object3D | null
  line: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null
  /** frees what is this mark's alone */
  free: () => void
  at: string
  gone: number
}

export let standing = (scene: THREE.Scene, v: Vale, build: Build) => {
  let drawn = new Map<string, Drawn>()
  let stuff = soft({ speckle: 0.05 })
  let shapes = new Map<string, THREE.BufferGeometry>()
  let shape = (kind: string) => {
    let g = shapes.get(kind)
    if (!g) {
      let look = LOOKS[kind].map(([at, size, hex]): Box => [
        [at[0] * CELL, at[1] * CELL, at[2] * CELL],
        [size[0] * CELL, size[1] * CELL, size[2] * CELL],
        hex,
      ])
      shapes.set(kind, g = geometry(pack(meshed(look))))
    }
    let m = new THREE.Mesh(g, stuff)
    m.castShadow = true
    return m
  }
  let cord = new THREE.BoxGeometry(1, 1, 1)
  let rope = new THREE.MeshLambertMaterial({ color: 0xf4e6c4 })

  // A still, pale copy of the hero who left it.
  let ghost = (o: Owner) => {
    let fig = hero(build, o.look, o.dress)
    let m = fig.material as THREE.MeshLambertMaterial
    m.transparent = true
    m.opacity = 0.6
    m.color.set(TINTS.shadow)
    m.emissive.set(TINTS.shadow)
    m.emissiveIntensity = 0.45
    fig.animate({
      speed: 0,
      air: false,
      swing: -1,
      hurt: 0,
      roll: -1,
      down: false,
      t: 0,
    }, 0)
    return {
      root: fig.root,
      free: () => {
        fig.root.traverse((x) => {
          if (x instanceof THREE.Mesh) x.geometry.dispose()
          if (x instanceof THREE.SkinnedMesh) x.skeleton.dispose()
        })
        m.dispose()
      },
    }
  }

  let make = (s: Sign, owner: Owner | null): Drawn => {
    let root = new THREE.Group()
    let fill = new THREE.Mesh(
      new THREE.CircleGeometry(s.radius, SEGMENTS),
      flat(s.hex),
    )
    let rim = new THREE.Mesh(
      new THREE.RingGeometry(s.radius - RIM, s.radius, SEGMENTS),
      flat(s.hex),
    )
    // Under the red of a bite (cast.ts), which must always be seen.
    for (let m of [fill, rim]) {
      m.rotation.x = -Math.PI / 2
      m.renderOrder = -1
      root.add(m)
    }
    let a = s.anchor, prop: THREE.Object3D | null = null, free = () => {}
    if (a) {
      prop = new THREE.Group()
      if ((a.kind == 'decoy' || a.lure && a.kind == 'thread') && owner) {
        let g = ghost(owner)
        prop.add(g.root)
        free = g.free
      } else prop.add(shape(LOOKS[a.kind] ? a.kind : 'thread'))
      if (a.wire) {
        let r = new THREE.Mesh(cord, rope)
        r.scale.set(a.wire, 0.05, 0.05)
        r.position.y = 0.32
        prop.add(r)
        for (let side of [-1, 1]) {
          let p = shape('peg')
          p.position.x = side * a.wire / 2
          prop.add(p)
        }
      }
      prop.rotation.y = a.yaw
      scene.add(prop)
    }
    let line = a?.tied ? new THREE.Mesh(cord, flat(s.hex)) : null
    if (line) scene.add(line)
    scene.add(root)
    return { sign: s, root, fill, rim, prop, line, free, at: '', gone: 0 }
  }

  let drop = (d: Drawn) => {
    d.root.removeFromParent()
    d.prop?.removeFromParent()
    d.line?.removeFromParent()
    d.fill.geometry.dispose()
    d.rim.geometry.dispose()
    d.fill.material.dispose()
    d.rim.material.dispose()
    d.line?.material.dispose()
    d.free()
  }

  // On the highest ground it covers, but in a cave on the cave's own floor,
  // and beside a cliff no more than a step above its middle.
  let lie = ({ x, y, z, radius }: Sign) =>
    y < groundAt(v, x, z) - 1.5
      ? y + LIFT
      : Math.min(laid(v, x, z, radius, y), y + 1)

  let signs = (f: Frame, owner: (eid: string) => Owner | null): Sign[] => [
    ...f.areas.map((a): Sign => ({
      id: a.id,
      x: a.x,
      y: a.y,
      z: a.z,
      radius: a.radius,
      from: a.start,
      until: a.until,
      hex: TINTS[a.element ?? ''] ?? 0x7fbbb3,
    })),
    // A grove is the ground area left with it.
    ...f.anchors.filter((a) => a.kind != 'grove').map((a): Sign => ({
      id: a.id,
      x: a.x,
      y: a.y,
      z: a.z,
      radius: a.radius || SMALL,
      from: a.from,
      until: a.until,
      hex: HUES[a.kind] ?? TINTS.shadow,
      anchor: a,
    })),
    ...f.guards.flatMap((g): Sign[] => {
      let o = owner(g.eid)
      return o
        ? [{
          id: `guard:${g.eid}`,
          x: o.x,
          y: o.y,
          z: o.z,
          radius: 1.1,
          from: g.from,
          until: g.until,
          hex: GUARD,
        }]
        : []
    }),
  ]

  return {
    /** Draw what stands this frame, each hero being where `owner` says. */
    tick: (f: Frame, owner: (eid: string) => Owner | null) => {
      let now = f.now, held = new Set<string>()
      for (let s of signs(f, owner)) {
        if (now >= s.until) continue
        held.add(s.id)
        let by = s.anchor ? owner(s.anchor.owner) : null
        let d = drawn.get(s.id)
        if (!d) drawn.set(s.id, d = make(s, by))
        d.sign = s
        d.gone = 0
        let at = `${s.x},${s.y},${s.z}`
        if (d.at != at) {
          d.at = at
          d.root.position.set(s.x, lie(s), s.z)
          d.prop?.position.set(s.x, s.y, s.z)
        }
        let up = Math.min(1, Math.max(0.05, (now - s.from) / RISE))
        d.root.scale.set(up, 1, up)
        d.prop?.scale.setScalar(up)
        let left = (s.until - now) / (s.until - s.from)
        d.rim.geometry.setDrawRange(
          0,
          6 * Math.ceil(SEGMENTS * Math.min(1, Math.max(0, left))),
        )
        d.rim.material.opacity = 0.9
        d.fill.material.opacity = 0.18
        if (d.line) {
          let far = by ? Math.hypot(by.x - s.x, by.z - s.z) : Infinity
          d.line.visible = far > 0.1 && far <= TETHER
          if (by && d.line.visible) {
            let to = new THREE.Vector3(by.x, by.y + 0.8, by.z)
            d.line.position.set(s.x, s.y + 0.7, s.z)
            let long = d.line.position.distanceTo(to)
            d.line.position.lerp(to, 0.5)
            d.line.lookAt(to)
            d.line.scale.set(0.06, 0.06, long)
            d.line.material.opacity = 0.7
          }
        }
      }
      // What was used or ran out flares where it was, and is gone.
      for (let [id, d] of drawn) {
        if (held.has(id)) continue
        if (!d.gone) {
          d.gone = now
          if (d.prop) d.prop.visible = false
        }
        let k = 1 - (now - d.gone) / FADE
        if (k <= 0 || k > 1) {
          drop(d)
          drawn.delete(id)
          continue
        }
        d.rim.material.opacity = k
        d.fill.material.opacity = 0.4 * k
        if (d.line) {
          d.line.material.opacity = k
          d.line.scale.x = d.line.scale.y = 0.06 + 0.2 * k
        }
      }
    },
  }
}
