// The world as a three.js scene: ground and props in streamed chunks, shared
// building shapes instanced across them, thinning away where they come
// between the camera and the hero, the roofs and upper floors fading, their
// doors (doors.ts), the water, the sky, the nearest village's fire, the
// lamps, and the light that moves across it all through the day, all in the
// look of the region the focus is in, blended with the next near a border.
// `tick` moves the sun, the water and the flames, and streams the chunks:
// those within sight of the focus are grown and meshed off the page's thread
// (chunks.ts), nearest first and finer the nearer (stream.ts), and those left
// behind are let go, with the lamps and doors of what stands in them. A
// chunk's ground arrays are let go once the GPU has them; natural props and
// their first mesh stay until the chunk leaves, for gathering. The ground a
// finest chunk was grown from is kept in the page's vale for its walkers.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { AIRS } from './air.ts'
import { airOf } from '@yaks/stage/air'
import { skyOf } from '@yaks/stage/sky'
import { modelKey } from './props.ts'
import type { Glow } from './buildings/kit.ts'
import type { Chunk } from './chunks.ts'
import { doors, type Hung } from './doors.ts'
import { type Fire, flames } from '@yaks/stage/flames'
import { paletteOf } from './ground.ts'
import { halo as glowTexture } from '@yaks/stage/halo'
import { instances } from '@yaks/stage/instances'
import { levelOf, LEVELS, SIZE, type Spot } from './levels.ts'
import type { ChunkProps } from './nature_mesh.ts'
import type { Packed, Vec } from '@yaks/voxel/mesh'
import { KINDS } from './props.ts'
import { lerp } from '@yaks/game'
import { blend } from './regions.ts'
import { type Building, cutaway } from './solid.ts'
import { cut, CUTS, geometry, night, sight, soft } from '@yaks/voxel/three'
import { day } from './day.ts'
import { COARSER, type Want, wanted } from '@yaks/voxel/stream'
import {
  adopt,
  adoptProps,
  type Affects,
  buildingOf,
  CHUNK,
  groundAt,
  hearthNear,
  roofOver,
  standAt,
  usedRegions,
  type Vale,
  vale,
  WATER,
} from './terrain.ts'

/** How the page meshes chunk (ci, ck) at a detail (stream.ts), off its
 * thread. */
export type Mesher = {
  capacity: number
  chunk: (ci: number, ck: number, lod: number) => Promise<Chunk>
  template: (
    kind: string,
    seed: number,
    turn: number,
    near: boolean,
  ) => Promise<Packed>
}

export type World = {
  scene: THREE.Scene
  /** the level's haze: nothing past its far edge is seen */
  fog: THREE.Fog
  sun: THREE.DirectionalLight
  /** what the shadows follow */
  focus: THREE.Vector3
  /** the fire's glow, strongest at night */
  fire: THREE.PointLight
  /** 0 at midnight, 0.5 at noon */
  day: number
  tick: (t: number, dt: number) => void
  /** keep the camera's (`from`) sight of the hero clear: standing at
   * `feet`, `tall` metres tall; and fade the roofs and upper floors over
   * them, and between them and the camera */
  see: (
    from: THREE.Vector3,
    feet: THREE.Vector3,
    tall: number,
    dt?: number,
    foes?: THREE.Vector4[],
  ) => void
  /** swing each door open while someone in `near` is near it */
  swing: (near: Vec[], dt: number) => void
  /** once every chunk within FIRST of the focus is drawn, at any detail */
  near: () => Promise<void>
  /** redraw visible chunks after a design changes */
  refresh: (affects?: Affects, kinds?: Set<string>) => void
  /** how many chunks within sight are not yet drawn as finely as wanted */
  pending: number
  /** how many chunks are drawn at each detail */
  chunks: number[]
  /** props and their worker-chosen placements in the chunks now drawn */
  props: () => ChunkProps[]
  /** let the GPU go of everything the world drew */
  dispose: () => void
}

// How near a chunk's middle must be for its flowers and grass to be drawn.
let NEAR = 52
// How near the focus, in metres, every chunk is drawn before the page shows
// it: the ground a hero stands on and the next few steps round them. The rest
// streams in while they look.
let FIRST = 24
// How near the focus a village's fire burns, in metres.
let HEARTH = 90

// Once the GPU has an array, the page lets it go.
let release = (a: THREE.BufferAttribute) =>
  a.onUpload(() => a.array = a.array.slice(0, 0))

let bytes = (p: Packed) =>
  Object.values(p).reduce((n, a) => n + a.byteLength, 0)

// Static voxel arrays can leave the CPU after upload. Stage owns only the
// resulting geometry's retention and disposal, not its packed representation.
let uploaded = (p: Packed) => {
  let g = geometry(p)
  g.userData.bytes = bytes(p)
  for (let a of Object.values(g.attributes)) {
    if (a instanceof THREE.BufferAttribute) release(a)
  }
  if (g.index) release(g.index)
  return g
}

let WATER_FRAGMENT = /* glsl */ `
#include <fog_pars_fragment>
uniform float time;
uniform vec3 deep;
uniform vec3 shallow;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 sheen;
varying vec3 vWorld;
void main() {
  vec2 p = vWorld.xz;
  float w = sin(p.x * 1.7 + time * 1.3) * .5 + sin(p.y * 2.1 - time * 1.1) * .5
    + sin((p.x + p.y) * 3.3 + time * 2.) * .25;
  vec3 n = normalize(vec3(cos(p.x * 1.7 + time * 1.3) * .08, 1., cos(p.y * 2.1 - time * 1.1) * .08));
  vec3 view = normalize(cameraPosition - vWorld);
  float fres = pow(1. - max(dot(view, n), 0.), 3.);
  vec3 c = mix(shallow, deep, .55 + w * .06);
  c = mix(c, sheen, fres * .5);
  vec3 h = normalize(view + sunDir);
  c += sunColor * pow(max(dot(n, h), 0.), 180.) * 1.5;
  gl_FragColor = vec4(c, .78 + fres * .15);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`

let WATER_VERTEX = /* glsl */ `
#include <fog_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.);
  vWorld = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`

/** Build the world's scene, its chunks meshed by `mesh` as the focus comes
 * near them; the ground they were grown from kept in `v`, the page's own. */
export let world = (v: Vale, mesh: Mesher): World => {
  let scene = new THREE.Scene()
  // The look of the region the focus is in, blended with the next near a
  // border (`looks`): its haze, its water, the colour its sky leans to, and
  // what drifts in its air.
  let sky = skyOf(scene)
  let fog = sky.fog

  // Each chunk drawn is two meshes: the ground and what stands on it, which
  // cast shadows, and the flowers and grass, which are drawn only at the
  // finest detail and only near the player; and what glows in it at dusk.
  // Past the fog, nothing is drawn.
  let ground = soft({ speckle: 0.1, see: true })
  let caveRoof = soft({ speckle: 0.1, see: true })
  type Render = {
    buildings: ReturnType<typeof instances>
    hanging: ReturnType<typeof doors>
    used: number
    pending: number
  }
  let makeRender = (): Render => ({
    buildings: instances(
      scene,
      ground,
      (...args) => mesh.template(...args).then(uploaded),
      modelKey,
      (kind) => kind.split('.')[0],
    ),
    hanging: doors(scene, ground),
    used: 0,
    pending: 0,
  })
  let render = makeRender()
  let retire = (r: Render) => {
    if (r == render || r.used || r.pending) return
    r.buildings.dispose()
    r.hanging.dispose()
  }
  type Lamp = {
    lantern: THREE.MeshBasicMaterial
    halo: THREE.SpriteMaterial
    box: THREE.Mesh
    sprite: THREE.Sprite
  }
  type Drawn = {
    revision: number
    render: Render
    lod: number
    solid: THREE.Mesh
    roof: THREE.Mesh | null
    small: THREE.Mesh | null
    lamps: Lamp[]
    glows: Glow[]
    doors: Hung
    props: ChunkProps
    regions: string[]
    /** its middle */
    x: number
    z: number
  }
  let drawn = new Map<string, Drawn>()
  let props: ChunkProps[] | null = null
  let asked = new Map<string, number>()
  let revision = 0
  let base = 0
  let generations = new Map<string, number>()
  let current = (k: string) => generations.get(k) ?? base
  let wants = new Map<string, Want>()
  let waiting: (() => void)[] = []
  let gone = false
  let key = (ci: number, ck: number) => `${ci} ${ck}`

  let meshOf = (
    p: Chunk['solid'],
    ci: number,
    ck: number,
    material = ground,
  ) => {
    let g = uploaded(p)
    let m = new THREE.Mesh(g, material)
    m.position.set(ci * CHUNK, 0, ck * CHUNK)
    m.matrixAutoUpdate = false
    m.updateMatrix()
    return m
  }

  // What glows at dusk in a chunk, the village's lamps, a forge's coals and
  // the like: a bright lantern in a round halo.
  let halo = glowTexture()
  let glowsOf = (ci: number, ck: number): Glow[] => {
    let glows: Glow[] = []
    for (let p of v.plant(ci, ck)) {
      let lit = KINDS[p.kind].glow
      if (lit) {
        glows.push({
          ...lit,
          at: [p.x + lit.at[0], standAt(v, p) + lit.at[1], p.z + lit.at[2]],
        })
      }
      let b = buildingOf(v, p)
      if (b) glows.push(...b.glows)
    }
    return glows
  }
  let lampsOf = (glows: Glow[]): Lamp[] =>
    glows.map((lit) => {
      let [x, y, z] = lit.at
      let lantern = new THREE.MeshBasicMaterial({
        color: lit.color ?? 0xffc860,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      let side = lit.size * 0.175
      let box = new THREE.Mesh(lampBox, lantern)
      box.scale.setScalar(side)
      box.position.set(x, y, z)
      let glow = new THREE.SpriteMaterial({
        map: halo,
        color: lit.color ?? 0xffb84a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      let sprite = new THREE.Sprite(glow)
      sprite.position.set(x, y, z)
      sprite.scale.setScalar(lit.size)
      scene.add(box, sprite)
      return { lantern, halo: glow, box, sprite }
    })
  let lampBox = new THREE.BoxGeometry(1, 1, 1)
  // The doors of the buildings standing in a chunk.
  let doorsOf = (r: Render, ci: number, ck: number) =>
    r.hanging.hang(v.plant(ci, ck).flatMap((p) => buildingOf(v, p) ?? []))

  // Let a chunk go, and its lamps and doors unless it `keeps` them for the
  // same chunk drawn at another detail.
  let drop = (k: string, keeps = false) => {
    let d = drawn.get(k)
    if (!d) return
    for (let m of [d.solid, d.roof, d.small]) {
      if (!m) continue
      scene.remove(m)
      m.geometry.dispose()
    }
    d.render.buildings.drop(k)
    drawn.delete(k)
    props = null
    if (!keeps) {
      for (let l of d.lamps) {
        scene.remove(l.box, l.sprite)
        l.lantern.dispose()
        l.halo.dispose()
      }
      d.doors.drop()
    }
    d.render.used--
    retire(d.render)
  }
  let put = async (c: Chunk, lod: number, rev: number) => {
    let k = key(c.ci, c.ck)
    let r = render
    let prepared = r.buildings.prepare(c.buildings, lod == 0)
    r.pending++
    try {
      await prepared.ready
      if (
        gone || rev != current(k) || !wants.has(k) ||
        (drawn.has(k) && wants.get(k)?.lod != lod)
      ) return
      // What the worker grew is the page's to keep, at whatever detail, as
      // the worker keeps none of it.
      let at = c.patch.voxel == v.voxel ? v : vale(c.patch.voxel)
      if (!at.patches.get(c.ci, c.ck)) adopt(at, c.patch)
      if (c.stood) adoptProps(c.ci, c.ck, c.stood.map(({ prop }) => prop))
      // What was drawn in the chunk at another detail keeps its lamps and
      // doors.
      let was = drawn.get(k)
      let keeps = was?.render == r && was?.revision == rev
      let lamps = keeps ? was?.lamps : undefined
      let hung = keeps ? was?.doors : undefined
      let glows = (keeps ? was?.glows : undefined) ?? glowsOf(c.ci, c.ck)
      let solid = meshOf(c.solid, c.ci, c.ck)
      let roof = c.roof && meshOf(c.roof, c.ci, c.ck, caveRoof)
      let small = c.small && meshOf(c.small, c.ci, c.ck)
      drop(k, keeps)
      prepared.draw(k)
      solid.castShadow = true
      solid.receiveShadow = true
      if (roof) roof.receiveShadow = true
      if (small) small.receiveShadow = true
      scene.add(solid)
      if (roof) scene.add(roof)
      if (small) scene.add(small)
      let x = (c.ci + 0.5) * CHUNK, z = (c.ck + 0.5) * CHUNK
      drawn.set(k, {
        revision: rev,
        render: r,
        lod,
        solid,
        roof,
        small,
        lamps: lamps ?? lampsOf(glows),
        glows,
        doors: hung ?? doorsOf(r, c.ci, c.ck),
        props: {
          ci: c.ci,
          ck: c.ck,
          voxel: c.patch.voxel,
          natural: c.natural ?? [],
          nature: c.nature ?? null,
          stood: c.stood ?? [],
        },
        regions: usedRegions(c.patch),
        x,
        z,
      })
      r.used++
      props = null
    } finally {
      prepared.release()
      r.pending--
      retire(r)
    }
  }
  // Every chunk wanted near the focus is drawn, at any detail.
  let close = () =>
    [...wants].every(([k, c]) =>
      c.d >= FIRST || drawn.get(k)?.revision == current(k)
    )
  let settle = () => {
    if (!waiting.length || !close()) return
    for (let done of waiting.splice(0)) done()
  }
  // Ask for the chunks wanted, nearest first, and let go of the ones left
  // behind.
  let stream = () => {
    if (gone) return
    let list = wanted(
      CHUNK,
      focus.x,
      focus.z,
      fog.far,
      (ci, ck) => drawn.get(key(ci, ck))?.lod,
    )
    wants = new Map(list.map((c) => [key(c.ci, c.ck), c]))
    for (let k of drawn.keys()) if (!wants.has(k)) drop(k)
    // A departed chunk keeps its generation only while an old ask can still
    // answer. Replacements stay wanted, including while their mesh is old.
    for (let k of generations.keys()) {
      if (!wants.has(k) && !asked.has(k)) generations.delete(k)
    }
    let missing = list.filter(({ ci, ck }) => !drawn.has(key(ci, ck)))
    let replace = list.filter(({ ci, ck, lod }) => {
      let d = drawn.get(key(ci, ck))
      return d && (d.lod != lod || d.revision != current(key(ci, ck)))
    })
    w.pending = missing.length + replace.length
    let detailing = [...asked.keys()].filter((k) => drawn.has(k)).length
    // Cover the ground round the hero first, and keep one worker available
    // for new ground while nearby detail catches up. An undrawn chunk keeps
    // its coarsest mesh until its wanted detail is ready.
    let near = (c: Want) => c.d < FIRST
    let order = [
      ...missing.filter(near),
      ...replace.filter(near),
      ...missing.filter((c) => !near(c)),
      ...replace.filter((c) => !near(c)),
    ]
    for (let { ci, ck, lod: want } of order) {
      let k = key(ci, ck)
      let covered = drawn.has(k)
      let lod = covered ? want : COARSER.length - 1
      if (asked.has(k) || asked.size >= mesh.capacity) continue
      if (covered && detailing >= Math.max(1, mesh.capacity - 1)) continue
      let rev = current(k)
      asked.set(k, rev)
      if (covered) detailing++
      mesh.chunk(ci, ck, lod).then(async (c) => {
        if (!gone && rev == current(k) && wants.has(k)) await put(c, lod, rev)
        if (asked.get(k) == rev) asked.delete(k)
        stream()
      }).catch((e) => {
        if (asked.get(k) == rev) asked.delete(k)
        reportError(e)
      })
    }
    w.chunks = [0, 0, 0]
    for (let d of drawn.values()) w.chunks[d.lod]++
    settle()
  }

  // The water: one plane at the water line under the focus, out past the
  // fog, drawn over the ground beneath it.
  let waterMat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    transparent: true,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        time: { value: 0 },
        deep: { value: new THREE.Color() },
        shallow: { value: new THREE.Color() },
        sheen: { value: new THREE.Color() },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        sunColor: { value: new THREE.Color(1, 1, 1) },
      },
    ]),
  })
  let water = new THREE.Mesh(new THREE.PlaneGeometry(512, 512), waterMat)
  water.rotation.x = -Math.PI / 2
  scene.add(water)

  // The nearest village's fire and the forges in drawn chunks share one
  // flame mesh. The village fire alone has its own point light.
  let fire = new THREE.PointLight(0xffa04a, 0, 18, 1.6)
  scene.add(fire)
  let burn = flames(scene)

  let hearth: Spot | null = null
  let floor = 0
  // The fire moves to the nearest village's hearth as the focus comes near
  // it, and is not drawn with none near.
  let kindle = () => {
    let h = hearthNear(focus.x, focus.z, HEARTH)
    if (h?.[0] == hearth?.[0] && h?.[1] == hearth?.[1]) return
    hearth = h
    // A visible light keeps every material's shader signature stable.
    if (!h) return
    floor = groundAt(v, h[0], h[1])
    fire.position.set(h[0], floor + 1.1, h[1])
  }

  // One nearby source lights people in a room; the walls and furniture use
  // their baked light, so this does not grow with the village.
  let nearby = new THREE.PointLight(0xffb45c, 0, 7, 1.8)
  scene.add(nearby)
  let drift = airOf(scene, AIRS)
  // How far each building's roof and upper floors have faded, from the
  // height they fade over.
  let fades = new Map<Building, { from: number; k: number }>()
  let leans = new THREE.Color(0xffffff), lean = 0
  // The look at the focus: each of the two regions' own, blended.
  let looks = () => {
    let b = blend(focus.x, focus.z)
    let la = levelOf(b.a)?.look ?? {}, lb = levelOf(b.b)?.look ?? la
    let haze = lerp(lb.haze ?? 1, la.haze ?? 1, b.t)
    sky.haze(haze)
    leans.set(lb.sky ?? 0xffffff).lerp(new THREE.Color(la.sky ?? 0xffffff), b.t)
    lean = lerp(lb.tint ?? 0, la.tint ?? 0, b.t)
    let wa = paletteOf(levelOf(b.a) ?? LEVELS.mossvale).water
    let wb = paletteOf(levelOf(b.b) ?? LEVELS.mossvale).water
    ;(['deep', 'shallow', 'sheen'] as const).forEach((u, i) =>
      waterMat.uniforms[u].value.set(wb[i]).lerp(new THREE.Color(wa[i]), b.t)
    )
    return b.t > 0.5 ? la.air : lb.air
  }

  let focus = new THREE.Vector3(SIZE / 2, 6, SIZE / 2)
  let w: World = {
    scene,
    fog,
    sun: sky.sun,
    focus,
    fire,
    day: 0.4,
    pending: 0,
    chunks: [0, 0, 0],
    props: () => props ??= [...drawn.values()].map((d) => d.props),
    see: (from, feet, tall, dt = 1 / 60, foes = []) => {
      sight(ground, from, feet, tall, foes)
      sight(caveRoof, from, feet, tall, foes)
      let ceiling = roofOver(v, feet.x, feet.y + 0.5, feet.z)
      cut(
        caveRoof,
        ceiling == Infinity ? [] : [{
          lo: [feet.x - 8, ceiling - 0.5, feet.z - 8],
          hi: [feet.x + 8, ceiling + 32, feet.z + 8],
          fade: 1,
        }],
      )
      let want = cutaway(v, [feet.x, feet.y, feet.z], [from.x, from.y, from.z])
      for (let c of want) {
        let f = fades.get(c.b)
        if (f) f.from = c.from
        else fades.set(c.b, { from: c.from, k: 0 })
      }
      // A fifth of a second to go, and all the way, so nothing is left.
      for (let [b, f] of fades) {
        let on = want.some((c) => c.b == b)
        f.k = Math.min(1, Math.max(0, f.k + (on ? dt : -dt) * 5))
        if (!on && !f.k) fades.delete(b)
      }
      cut(
        ground,
        [...fades].sort((a, b) => b[1].k - a[1].k).slice(0, CUTS).map((
          [b, f],
        ) => ({
          lo: [b.box[0], f.from, b.box[1]],
          hi: [b.box[2], b.top + 1, b.box[3]],
          fade: f.k,
        })),
      )
    },
    swing: (near, dt) => {
      for (let d of drawn.values()) d.doors.swing(near, dt)
    },
    near: () =>
      new Promise((done) => {
        looks()
        waiting.push(done)
        stream()
      }),
    refresh: (affects, kinds) => {
      if (gone) return
      revision++
      if (affects) {
        render.buildings.invalidate(kinds ?? new Set())
        for (let k of new Set([...drawn.keys(), ...asked.keys()])) {
          let [ci, ck] = k.split(' ').map(Number)
          if (affects(ci, ck, drawn.get(k)?.regions)) {
            generations.set(k, revision)
          }
        }
      } else {
        base = revision
        generations.clear()
        let old = render
        render = makeRender()
        retire(old)
      }
      stream()
    },
    dispose: () => {
      if (gone) return
      gone = true
      for (let k of drawn.keys()) drop(k)
      sky.dispose()
      render.hanging.dispose()
      render.buildings.dispose()
      let geometries = new Set<THREE.BufferGeometry>()
      let materials = new Set<THREE.Material>()
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh || o instanceof THREE.Sprite)) return
        if (o instanceof THREE.InstancedMesh) o.dispose()
        geometries.add(o.geometry)
        for (let m of [o.material].flat()) materials.add(m)
      })
      geometries.add(lampBox)
      materials.add(ground)
      materials.add(caveRoof)
      for (let g of geometries) g.dispose()
      for (let m of materials) m.dispose()
      halo.dispose()
    },
    tick: (t, dt) => {
      let air = looks()
      stream()
      kindle()
      let d = day(t)
      w.day = d
      drift.tick(focus, dt, air)
      let { dir, color, lux, dark } = sky.tick(d, focus, {
        color: leans,
        k: lean,
      })
      night(ground, dark)
      night(caveRoof, dark)
      // Lamps unlit by day are left undrawn.
      for (let c of drawn.values()) {
        for (let l of c.lamps) {
          l.lantern.opacity = 0.95 * dark
          l.halo.opacity = 0.55 * dark
          l.box.visible = l.sprite.visible = l.halo.opacity > 0.005
        }
      }
      let lit: Glow | null = null, score = -Infinity
      for (let c of drawn.values()) {
        for (let g of c.glows) {
          let worth = 12 - Math.hypot(g.at[0] - focus.x, g.at[2] - focus.z)
          if (worth > score) score = worth, lit = g
        }
      }
      nearby.intensity = lit
        ? (0.2 + dark * 0.8) * 5 * Math.min(1, Math.max(0, score / 4))
        : 0
      if (lit) {
        nearby.position.set(lit.at[0], lit.at[1], lit.at[2])
        nearby.color.setHex(lit.color ?? 0xffc860)
        nearby.distance = 2 + lit.size * 2
      }
      water.position.set(
        Math.round(focus.x / CHUNK) * CHUNK,
        WATER,
        Math.round(focus.z / CHUNK) * CHUNK,
      )
      waterMat.uniforms.time.value = t
      waterMat.uniforms.sunDir.value.copy(dir)
      waterMat.uniforms.sunColor.value.copy(color).multiplyScalar(lux / 2.7)
      fire.intensity = hearth
        ? 14 + 26 * dark +
          Math.sin(t * 9) * 2 + Math.sin(t * 23) * 1.2
        : 0
      let fires: Fire[] = []
      if (hearth) {
        fires.push({
          at: [hearth[0], floor + 0.3, hearth[1]],
          size: 0.62,
        })
      }
      for (let c of drawn.values()) {
        for (let g of c.glows) {
          if (g.fire) fires.push({ at: g.at, size: 0.42 })
        }
      }
      burn(t, focus, fires)
      for (let d of drawn.values()) {
        if (d.small) {
          d.small.visible = Math.hypot(d.x - focus.x, d.z - focus.z) < NEAR
        }
      }
    },
  }
  return w
}
