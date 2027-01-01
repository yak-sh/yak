// The world as a three.js scene: ground and props in streamed chunks, shared
// building shapes instanced across them, thinning away where they come
// between the camera and the hero, the roofs and upper floors fading, their
// doors (doors.ts), the water, the sky, the nearest village's fire, the
// lamps, and the light that moves across it all through the day, all in the
// look of the region the focus is in, blended with the next near a border.
// `tick` moves the sun, the water and the flames, and streams the chunks:
// those within sight of the focus are grown and meshed off the page's thread
// (chunks.ts), nearest first and finer the nearer (@yaks/voxel/stream), and those left
// behind are let go, with the lamps and doors of what stands in them. A
// chunk's ground arrays are let go once the GPU has them; natural props and
// their first mesh stay until the chunk leaves, for gathering. The ground a
// finest chunk was grown from is kept in the page's vale for its walkers.
// @ts-types="npm:@types/three@^0.186.0"
import { adopt, usedRegions } from '@yaks/voxel/ground'
import * as THREE from 'three'
import { seasonWash, weatherGrades, willowDaylight } from './willow-weather.ts'
import { weatherSpecks } from '@yaks/stage/air'
import { weatherAir, weatherLook } from './air.ts'
import { loop, ripples, skyOf } from '@yaks/stage/sky'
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
import type { Cut } from './solid.ts'
import { canopies, cutaway } from './stand.ts'
import {
  breeze,
  compact,
  cut,
  CUTS,
  geometry,
  leaves,
  night,
  scatter,
  sight,
  soft,
} from '@yaks/voxel/three'
import { willowRow } from './willow-row.ts'
import { willowBuildings } from './buildings/willow-scene.ts'
import { type Air, CUED, type Mark, shelterOver, wholly } from './wayside.ts'
import { vista } from './vista.ts'
import { day, sunAt } from './day.ts'
import { BUILD, person } from './figures.ts'
import { fishers, nearReeds, reedPosts } from './reed-lamps.ts'
import { trailView } from './trail-view.ts'
import { streamer } from '@yaks/voxel/stream'
import {
  adoptProps,
  type Affects,
  buildingOf,
  CHUNK,
  groundAt,
  hearthNear,
  roofOver,
  standAt,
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
    willow?: boolean,
  ) => Promise<Packed>
  /** a land's landmarks, for those seen past the haze */
  marks?: (land: string) => Promise<Mark[]>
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
  reeds: (x: number, z: number, now: number, clear: boolean, dt: number) => void
  /** the people and lamps of the circuits' ways near (x, z), given which are
   * lit; nobody at Infinity */
  ways: (
    x: number,
    z: number,
    now: number,
    lit: ReadonlySet<string>,
    dt: number,
  ) => void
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
  /** how far the view should tip toward a landmark ahead, 0 to 1, with the
   * camera looking from `yaw` round the focus */
  glance: (yaw: number) => number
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

// The willow square's air, its walls' warmth and its sun (willow-row.ts).
let MIST = new THREE.Color(0x9fd0d6)
let WARM = new THREE.Color(0xf6e2b4)
let GOLD = new THREE.Color(0xffc772)

// How near a chunk's middle must be for its flowers and grass to be drawn.
let NEAR = 52
// How near the focus, in metres, every chunk is drawn before the page shows
// it: the ground a hero stands on and the next few steps round them. The rest
// streams in while they look.
let FIRST = 14
// How near the focus a village's fire burns, in metres.
let HEARTH = 90

// Once the GPU has an array, the page lets it go.
let release = (a: THREE.BufferAttribute) =>
  a.onUpload(() => a.array = a.array.slice(0, 0))

let bytes = (p: Packed) =>
  Object.values(p).reduce((n, a) => n + a.byteLength, 0)

// Static voxel arrays can leave the CPU after upload. Stage owns only the
// resulting geometry's retention and disposal, not its packed representation.
let uploaded = (p: Packed, fine = false) => {
  let g = fine ? compact(p) : geometry(p)
  g.userData.bytes = bytes(p) - p.bw.byteLength +
    g.getAttribute('bw').array.byteLength
  for (let a of Object.values(g.attributes)) {
    if (a instanceof THREE.BufferAttribute) release(a)
  }
  if (g.index) release(g.index)
  return g
}

let WATER_FRAGMENT = /* glsl */ `
#ifdef GLINT
${ripples}
#endif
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
  #ifdef GLINT
  c=mix(c,sheen,.48*ripple(p,time,distance(cameraPosition,vWorld)));
  #endif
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
export let world = (
  v: Vale,
  mesh: Mesher,
  phone = false,
  fine = false,
): World => {
  let scene = new THREE.Scene()
  // The look of the region the focus is in, blended with the next near a
  // border (`looks`): its haze, its water, the colour its sky leans to, and
  // what drifts in its air.
  let sky = skyOf(
    scene,
    fine
      ? { haze: phone ? [16, 64] : [25, 104], looks: willowDaylight }
      : phone
      ? { haze: [25, 70] }
      : {},
  )
  let fog = sky.fog

  // Each chunk drawn is two meshes: the ground and what stands on it, which
  // cast shadows, and the flowers and grass, which are drawn only at the
  // finest detail and only near the player; and what glows in it at dusk.
  // Past the fog, nothing is drawn.
  let ground = soft({
    speckle: fine ? 0.2 : 0.1,
    see: true,
    dapple: fine,
    grain: fine,
  })
  let blades = fine ? soft({ sway: true, speckle: 0 }) : null
  let row = fine ? willowRow(scene, v, phone) : null
  let dressed = fine ? willowBuildings(scene, phone) : null
  // The landmarks along the road, near and past the haze.
  let mark = soft({ sway: true, see: true, speckle: 0 })
  // Whether a shelter stands over the hero, asked again as they walk on, and
  // how far its roof has faded.
  let roofed = { x: Infinity, z: Infinity, on: false, k: 0, air: [] as Air[] }
  let beyond = vista(scene, () => mesh.marks?.(CUED) ?? Promise.resolve([]))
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
      (kind, seed, turn, near) =>
        mesh.template(kind, seed, turn, near, fine).then((p) =>
          uploaded(p, fine)
        ),
      (kind, seed, turn, near) =>
        modelKey(kind, seed, turn, near, Infinity, fine),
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
    key: string
    render: Render
    solid: THREE.Mesh
    roof: THREE.Mesh | null
    grass: THREE.InstancedMesh | null
    small: THREE.Mesh | null
    marks: THREE.InstancedMesh[]
    lamps: Lamp[]
    glows: Glow[]
    doors: Hung
    dropDressing?: () => void
    props: ChunkProps
    regions: string[]
    /** its middle */
    x: number
    z: number
  }
  let props: ChunkProps[] | null = null
  let gone = false
  let focus = new THREE.Vector3(SIZE / 2, 6, SIZE / 2)

  let meshOf = (
    p: Chunk['solid'],
    ci: number,
    ck: number,
    material = ground,
  ) => {
    let g = uploaded(p, fine)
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
  let trail = trailView(scene, v, halo)
  // The same small glow as the village lights, with physical, non-blocking
  // posts. Only the nearest glow gets the world's one local point light.
  let reedLights:
    | { glows: Glow[]; lamps: Lamp[]; posts: THREE.InstancedMesh }
    | null = null
  let reedActors: {
    figure: ReturnType<typeof person>
    lamp: Lamp
    light: Glow
  }[] = []
  let localGlows: Glow[] = []
  let reedNear = false
  let reedGlow = (at: Vec, size: number): Glow => ({
    at,
    size,
    color: 0xffac53,
  })
  let brightness = (l: Lamp, power: number) => {
    l.lantern.opacity = power * 0.98
    l.halo.opacity = power * 0.72
    l.box.visible = l.sprite.visible = power > 0.01
  }
  // The doors of the buildings standing in a chunk.
  let doorsOf = (r: Render, ci: number, ck: number) =>
    r.hanging.hang(v.plant(ci, ck).flatMap((p) => buildingOf(v, p) ?? []))

  // Let a chunk go, and its lamps and doors unless it `keeps` them for the
  // same chunk drawn at another detail.
  let drop = (d: Drawn, keeps = false) => {
    for (let m of [d.solid, d.roof, d.small]) {
      if (!m) continue
      scene.remove(m)
      m.geometry.dispose()
    }
    if (d.grass) {
      scene.remove(d.grass)
      d.grass.geometry.dispose()
      d.grass.dispose()
    }
    for (let m of d.marks) {
      scene.remove(m)
      m.geometry.dispose()
      m.dispose()
    }
    d.render.buildings.drop(d.key)
    d.dropDressing?.()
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
  // A chunk made, drawn once its buildings are ready: what was drawn there
  // before, at another detail, keeps its lamps and doors.
  let prepare = (c: Chunk, { lod }: { lod: number }) => {
    let k = `${c.ci} ${c.ck}`
    let r = render
    let prepared = r.buildings.prepare(c.buildings, lod == 0)
    r.pending++
    let show = (was: Drawn | undefined, same: boolean): Drawn => {
      // What the worker grew is the page's to keep, at whatever detail, as
      // the worker keeps none of it.
      let at = c.patch.voxel == v.voxel ? v : vale(c.patch.voxel)
      if (!at.patches.get(c.ci, c.ck)) adopt(at, c.patch)
      if (c.stood) adoptProps(c.ci, c.ck, c.stood.map(({ prop }) => prop))
      let keeps = same && was?.render == r
      let lamps = keeps ? was?.lamps : undefined
      let hung = keeps ? was?.doors : undefined
      let glows = (keeps ? was?.glows : undefined) ?? glowsOf(c.ci, c.ck)
      let solid = meshOf(c.solid, c.ci, c.ck)
      let roof = c.roof && meshOf(c.roof, c.ci, c.ck, caveRoof)
      let small = c.small && meshOf(c.small, c.ci, c.ck)
      let grass = blades && c.grass?.length ? scatter(c.grass, blades) : null
      if (grass) {
        grass.receiveShadow = true
        scene.add(grass)
      }
      let marks = (['hard', 'lush'] as const).flatMap((part) => {
        let bits = c.wayside?.[part]
        if (!bits?.length) return []
        let m = scatter(bits, mark)
        m.castShadow = part == 'hard'
        m.receiveShadow = true
        scene.add(m)
        return [m]
      })
      if (was) drop(was, keeps)
      prepared.draw(k)
      solid.castShadow = true
      solid.receiveShadow = true
      if (roof) roof.receiveShadow = true
      if (small) small.receiveShadow = true
      scene.add(solid)
      if (roof) scene.add(roof)
      if (small) scene.add(small)
      r.used++
      props = null
      return {
        key: k,
        render: r,
        solid,
        roof,
        grass,
        small,
        marks,
        lamps: lamps ?? lampsOf(glows),
        glows,
        doors: hung ?? doorsOf(r, c.ci, c.ck),
        dropDressing: dressed?.draw(c.buildings),
        props: {
          ci: c.ci,
          ck: c.ck,
          voxel: c.patch.voxel,
          natural: c.natural ?? [],
          stood: c.stood ?? [],
        },
        regions: usedRegions(c.patch),
        x: (c.ci + 0.5) * CHUNK,
        z: (c.ck + 0.5) * CHUNK,
      }
    }
    let release = () => {
      prepared.release()
      r.pending--
      retire(r)
    }
    return { ready: prepared.ready, show, release }
  }
  let chunks = streamer<Chunk, Drawn>({
    size: CHUNK,
    capacity: mesh.capacity,
    first: FIRST,
    rings: fine ? phone ? [12, 27] : [24, 54] : phone ? [16, 40] : undefined,
    view: () => [focus.x, focus.z, fog.far],
    make: mesh.chunk,
    prepare,
    drop,
  })

  // The water: one plane at the water line under the focus, out past the
  // fog, drawn over the ground beneath it.
  let waterMat = new THREE.ShaderMaterial({
    defines: fine ? { GLINT: 1 } : {},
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
  let drift = weatherAir(scene)
  let specks = fine ? weatherSpecks(scene, phone) : null
  let wash = new THREE.Color(),
    storm = new THREE.Color(),
    landSky = new THREE.Color()
  let clearAir = { rain: 0, snow: 0, dust: 0 }
  let stormTint = new THREE.Color(0xa8b9d2)
  let dustTint = new THREE.Color(0xe4bb92)
  // How far each roof, and the floors under it, have faded.
  let fades = new Map<string, { cut: Cut; k: number }>()
  let leans = new THREE.Color(0xffffff), lean = 0
  // The look at the focus: each of the two regions' own, blended.
  let looks = (t?: number, dt = 0) => {
    let b = blend(focus.x, focus.z)
    // Prewarming terrain has no frame time: set the region look only.
    let mix = t == undefined ? clearAir : weatherLook(t, focus.x, focus.z, b)
    let wet = mix.rain + mix.snow
    let grades = fine ? weatherGrades(mix) : null
    let shade = grades?.shade ?? (0.3 * wet + 0.16 * mix.dust)
    let la = levelOf(b.a)?.look ?? {}, lb = levelOf(b.b)?.look ?? la
    let under = row?.under(focus.x, focus.z) ?? 0
    let haze = lerp(lb.haze ?? 1, la.haze ?? 1, b.t)
    haze = lerp(haze, Math.max(haze, phone ? 1.12 : 1.7), under)
    sky.haze((phone ? Math.max(1, haze) : haze) * (grades?.haze ?? 1))
    leans.set(lb.sky ?? 0xffffff).lerp(
      landSky.set(la.sky ?? 0xffffff),
      b.t,
    )
    lean = lerp(lb.tint ?? 0, la.tint ?? 0, b.t)
    // Under the willow the air is cool and the sun through it warm.
    leans.lerp(MIST, under)
    lean = lerp(lean, 0.45, under)
    ground.color.setRGB(1, 1, 1).lerp(WARM, under)
    let wa = paletteOf(levelOf(b.a) ?? LEVELS.mossvale).water
    let wb = paletteOf(levelOf(b.b) ?? LEVELS.mossvale).water
    ;(['deep', 'shallow', 'sheen'] as const).forEach((u, i) =>
      waterMat.uniforms[u].value.set(wb[i]).lerp(new THREE.Color(wa[i]), b.t)
    )
    if (grades && t != undefined) {
      seasonWash(t, wash)
      ground.color.multiply(wash)
      // Fold atmospheric and local colours into one tint for the stage sky.
      storm.copy(wash).lerp(stormTint, Math.min(.8, wet * .76)).lerp(
        dustTint,
        mix.dust * .78,
      )
      let weather = .10 + grades.tint
      let combined = lean + (1 - lean) * weather
      leans.lerp(storm, (1 - lean) * weather / combined)
      lean = combined
      specks?.tick(focus, dt, mix)
    } else {
      leans.lerp(stormTint, wet * 0.65).lerp(dustTint, mix.dust * 0.65)
      lean = 1 - (1 - lean) * (1 - shade)
    }
    if (t != undefined) {
      drift(focus, dt, b.t > 0.5 ? la.air : lb.air, fine ? clearAir : mix)
    }
    return shade
  }

  let w: World = {
    scene,
    fog,
    sun: sky.sun,
    focus,
    fire,
    day: 0.4,
    get pending() {
      return chunks.pending
    },
    get chunks() {
      return chunks.chunks
    },
    props: () => props ??= [...chunks.drawn()].map((d) => d.props),
    ways: trail.tick,
    reeds: (x, z, now, clear, dt) => {
      if (!nearReeds(x, z)) {
        if (reedNear) {
          if (reedLights) {
            reedLights.posts.visible = false
            for (let l of reedLights.lamps) brightness(l, 0)
          }
          for (let a of reedActors) {
            a.figure.root.visible = false
            brightness(a.lamp, 0)
          }
          localGlows.length = 0
        }
        reedNear = false
        return
      }
      reedNear = true
      if (!reedLights) {
        let feet = reedPosts(v)
        const glows = feet.map(([x, y, z]) => reedGlow([x, y + 1.26, z], 2.4))
        const posts = new THREE.InstancedMesh(
          lampBox,
          new THREE.MeshLambertMaterial({ color: 0x47382b }),
          feet.length,
        )
        const matrix = new THREE.Matrix4()
        feet.forEach(([x, y, z], i) =>
          posts.setMatrixAt(
            i,
            matrix.makeScale(0.12, 1.25, 0.12).setPosition(x, y + 0.62, z),
          )
        )
        scene.add(posts)
        const lamps = lampsOf(glows)
        for (const lamp of lamps) lamp.box.scale.setScalar(0.2)
        reedLights = { glows, lamps, posts }
      }
      reedLights.posts.visible = true
      const power = clear ? 0.25 + 0.75 * (1 - sunAt(now / 1000)) : 0
      for (const l of reedLights.lamps) brightness(l, power)
      localGlows.length = 0
      if (power) { for (const glow of reedLights.glows) localGlows.push(glow) }
      const walk = fishers(v, now)
      for (let i = 0; i < Math.max(walk.length, reedActors.length); i++) {
        let a = reedActors[i], f = walk[i]
        if (!f) {
          a.figure.root.visible = false
          brightness(a.lamp, 0)
          continue
        }
        if (!a) {
          const figure = person(BUILD, {
            tint: i ? '#8d6947' : '#4b7167',
            hair: '#523323',
            skin: i ? '#b7774d' : '#96583d',
          })
          const light = reedGlow([0, 0, 0], 2.7)
          const [lamp] = lampsOf([light])
          scene.add(figure.root)
          reedActors[i] = a = { figure, lamp, light }
        }
        a.figure.root.visible = true
        a.figure.root.position.set(f.x, f.y, f.z)
        a.figure.root.rotation.y = f.yaw
        a.figure.animate({
          speed: f.walking ? 1.45 : 0,
          swing: -1,
          roll: -1,
          down: false,
          air: false,
          hurt: 0,
          t: now / 1000,
        }, dt)
        const p = a.light.at
        p[0] = f.x + Math.cos(f.yaw) * 0.66
        p[1] = f.y + 1.47
        p[2] = f.z - Math.sin(f.yaw) * 0.66
        a.lamp.box.position.set(...p)
        a.lamp.sprite.position.set(...p)
        a.lamp.box.scale.setScalar(0.18)
        brightness(a.lamp, 1)
        localGlows.push(a.light)
      }
    },
    see: (from, feet, tall, dt = 1 / 60, foes = []) => {
      sight(ground, from, feet, tall, foes)
      sight(caveRoof, from, feet, tall, foes)
      sight(mark, from, feet, tall, foes)
      if (!(Math.hypot(feet.x - roofed.x, feet.z - roofed.z) < 0.7)) {
        roofed.x = feet.x
        roofed.z = feet.z
        let over = shelterOver(v, feet.x, feet.z)
        roofed.on = over.length > 0
        // The roof left behind closes again where it stood.
        if (roofed.on) roofed.air = over
      }
      roofed.k = Math.min(1, Math.max(0, roofed.k + (roofed.on ? dt : -dt) * 5))
      cut(
        mark,
        roofed.k ? roofed.air.map((box) => ({ ...box, fade: roofed.k })) : [],
      )
      beyond.see(from, fog)
      let ceiling = roofOver(v, feet.x, feet.y + 0.5, feet.z)
      cut(
        caveRoof,
        ceiling == Infinity ? [] : [{
          lo: [feet.x - 8, ceiling - 0.5, feet.z - 8],
          hi: [feet.x + 8, ceiling + 32, feet.z + 8],
          fade: 1,
        }],
      )
      let at: Vec = [feet.x, feet.y, feet.z],
        eye: Vec = [from.x, from.y, from.z]
      let want = [...cutaway(v, at, eye), ...canopies(v, at, eye)]
      for (let c of want) {
        let f = fades.get(c.id)
        if (f) f.cut = c
        else fades.set(c.id, { cut: c, k: 0 })
      }
      // A fifth of a second to go, and all the way, so nothing is left.
      for (let [id, f] of fades) {
        let on = want.some((c) => c.id == id)
        f.k = Math.min(1, Math.max(0, f.k + (on ? dt : -dt) * 5))
        if (!on && !f.k) fades.delete(id)
      }
      let boxes = [...fades.values()].sort((a, b) => b.k - a.k).slice(0, CUTS)
        .map((
          { cut: { box, from, top }, k },
        ) => ({
          lo: [box[0], from, box[1]] as Vec,
          hi: [box[2], top, box[3]] as Vec,
          fade: k,
        }))
      cut(ground, boxes)
      row?.see(from, feet, tall, foes, boxes)
      dressed?.see(from, feet, tall, foes, boxes)
    },
    glance: (yaw) => beyond.glance(focus.x, focus.z, yaw),
    swing: (near, dt) => {
      for (let d of chunks.drawn()) d.doors.swing(near, dt)
    },
    near: () => {
      looks()
      return chunks.near()
    },
    refresh: (affects, kinds) => {
      if (gone) return
      beyond.refresh()
      if (affects) {
        row?.refresh()
        render.buildings.invalidate(kinds ?? new Set())
        let stale = wholly(affects)
        chunks.refresh((ci, ck, d) => stale(ci, ck, d?.regions))
      } else {
        row?.refresh()
        let old = render
        render = makeRender()
        retire(old)
        chunks.refresh()
      }
    },
    dispose: () => {
      if (gone) return
      gone = true
      row?.dispose()
      beyond.dispose()
      chunks.dispose()
      dressed?.dispose()
      specks?.dispose()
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
      if (blades) materials.add(blades)
      materials.add(ground)
      materials.add(mark)
      materials.add(caveRoof)
      for (let g of geometries) g.dispose()
      for (let m of materials) m.dispose()
      halo.dispose()
    },
    tick: (t, dt) => {
      let shade = looks(t, dt)
      chunks.tick()
      kindle()
      let d = day(t)
      w.day = d
      let { dir, color, lux, dark } = sky.tick(d, focus, {
        color: leans,
        k: lean,
      })
      if (row) {
        let under = row.under(focus.x, focus.z) * (1 - dark)
        sky.sun.color.lerp(GOLD, under * 0.6)
        sky.sun.intensity *= 1 + under * 0.35
      }
      sky.sun.intensity *= 1 - shade
      if (blades) {
        breeze(blades, t)
        night(blades, dark)
      }
      breeze(mark, t)
      night(mark, dark)
      night(ground, dark)
      night(caveRoof, dark)
      dressed?.tick(dark)
      if (row) {
        row.tick(t, focus, dark)
        let crown = row.crown()
        breeze(ground, t)
        leaves(ground, crown?.at ?? [0, 0], crown?.reach ?? 0, crown ? 0.85 : 0)
      }
      // Lamps unlit by day are left undrawn.
      for (let c of chunks.drawn()) {
        for (let l of c.lamps) {
          l.lantern.opacity = 0.95 * dark
          l.halo.opacity = 0.55 * dark
          l.box.visible = l.sprite.visible = l.halo.opacity > 0.005
        }
      }
      let lit: Glow | null = null, score = -Infinity
      for (let c of chunks.drawn()) {
        for (let g of c.glows) {
          let worth = 12 - Math.hypot(g.at[0] - focus.x, g.at[2] - focus.z)
          if (worth > score) score = worth, lit = g
        }
      }
      for (let g of [...localGlows, ...trail.glows()]) {
        let worth = 12 - Math.hypot(g.at[0] - focus.x, g.at[2] - focus.z)
        if (worth > score) score = worth, lit = g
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
      waterMat.uniforms.time.value = loop(t)
      waterMat.uniforms.sunDir.value.copy(dir)
      waterMat.uniforms.sunColor.value.copy(color).multiplyScalar(
        lux * (1 - shade) / 2.7,
      )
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
      for (let c of chunks.drawn()) {
        for (let g of c.glows) {
          if (g.fire) fires.push({ at: g.at, size: 0.42 })
        }
      }
      burn(t, focus, fires)
      for (let d of chunks.drawn()) {
        if (d.small) {
          d.small.visible = Math.hypot(d.x - focus.x, d.z - focus.z) < NEAR
        }
      }
    },
  }
  return w
}
