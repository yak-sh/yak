// Who is on stage: a figure for every player and creature the frame knows,
// the people who give quests, loot on the ground, the plates over heads and
// over signposts, and under each creature on my trail a red ring round the
// ground its bite takes. As a bite winds up, a red disc grows from its middle
// and fills the ring the moment the bite lands. Red means a bite and nothing
// else: what my next blow or ability would take wears a pale mark at its feet
// instead, in a fight or out of one.
// Each hero is drawn in what they wear, and swings at their weapon's pace,
// with a blade in each hand a hand at a time, posed as the ability they do
// asks (`pose`); an arrow or a bolt flies from whoever looses it to what it
// was loosed at.
// A figure is made when someone arrives and dropped when they go; each frame
// moves it to where the frame says it is, smoothing what arrives in steps (a
// peer's position comes when their page sends it, not on this page's beat).
import { floorAt } from '@yaks/voxel/walker'
import { footing } from './sim.ts'
import { shotSource } from './combat.ts'
import { LAND } from './strike.ts'
import { puppet } from '@yaks/voxel/three'
import { labels } from '@yaks/game'
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { ABILITIES } from './abilities.ts'
import { effect } from './ability-effects.ts'
import { creatureShape } from './creature-pilot/creature-shape.ts'
import { gelRecipe, isGel } from './creature-pilot/creature-recipe.ts'
import { BEASTS } from './beasts.ts'
import { type Figure, figureOf } from './figure.ts'
import { skull } from './danger.ts'
import {
  type Act,
  type Build,
  carryPose,
  CHILD,
  type Dress,
  freePerson,
  hero,
  person,
  type Puppet,
} from './figures.ts'
import type { bits, overlay } from '@yaks/stage/fx'
import { halo } from '@yaks/stage/halo'
import { focus, type Gaze, gaze, neck } from './gaze.ts'
import { type Hand, handOf, kitOf } from './gear.ts'
import { ITEMS, itemVersion, meshed, onGround, type Thing } from './items.ts'
import { laid } from './laid.ts'
import { levelOf } from './levels.ts'
import { pack } from '@yaks/voxel/mesh'
import type { Drop, Frame } from './play.ts'
import { GRADES, type Rarity } from './rarity.ts'
import { follow, type Remote } from '@yaks/game'
import { geometry, soft } from '@yaks/voxel/three'
import { groundAt, type Vale } from './terrain.ts'
import { standing } from './standing.ts'
import { signsNear } from './ways.ts'

type Look = { tint: string; hair: string; skin: string }
let dressOf = (s: Frame['sheet']): Dress =>
  Object.fromEntries(
    Object.entries(s.worn).map(([slot, h]) => [slot, h?.kind]),
  )

type Actor = {
  fig: Puppet
  remote: Remote | null
  x: number
  y: number
  z: number
  yaw: number
  /** head turn from the body's facing */
  eye: number
  speed: number
  /** metres a second the way it faces, back when negative */
  ahead: number
  /** which way a roll tumbles it: 1 forward, -1 back, 0 not yet known */
  tumble: number
  swingAt: number
  swingPace: number
  swings: number
  /** the hand their last blow was struck with */
  hand: Hand
  /** the ability they are doing, and since when */
  doing: { id: string; at: number } | null
  hp: number
  hurtAt: number
  seen: boolean
  look: string
  /** how a villager holds themself (gaze.ts) */
  gaze?: Gaze
  creature?: boolean
}

let esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// How a hero in `gear` (the kind in each slot, as they say) strikes: at what
// pace, loosing what, with a blade in one hand or in each.
let kitIn = (gear: Record<string, string>) =>
  kitOf(Object.fromEntries(
    Object.entries(gear).filter(([, kind]) => kind).map((
      [slot, kind],
    ) => [slot, { eid: slot, kind, n: 1 }]),
  ))

let bar = (k: number, cls = '') =>
  `<span class="Plate_Bar ${cls}"><i class=Plate_Fill style="--k:${
    Math.max(0, Math.min(1, k)).toFixed(3)
  }"></i></span>`

// How tall the beam over a piece lying on the ground stands, by its rarity:
// a legendary's is seen from across the land.
let BEAMS: Partial<Record<Rarity, number>> = {
  uncommon: 1.4,
  rare: 3,
  epic: 6,
  legendary: 18,
}

// A shape in `rgb`, seen through as much as `k` says at each corner: a beam
// fading up from its foot, a glow fading out from its middle.
let fade = (
  g: THREE.BufferGeometry,
  rgb: number,
  k: (x: number, y: number, z: number) => number,
) => {
  let c = new THREE.Color(rgb), p = g.getAttribute('position')
  let cs = new Float32Array(p.count * 4)
  for (let i = 0; i < p.count; i++) {
    cs.set([c.r, c.g, c.b, k(p.getX(i), p.getY(i), p.getZ(i))], i * 4)
  }
  g.setAttribute('color', new THREE.BufferAttribute(cs, 4))
  return g
}

// How far across the glow under a piece of loot is, in metres.
let GLOW = 0.8

// The light a piece finer than common gives off where it lies, in its
// rarity's colour: a bright beam in a fainter one, and a glow on the ground
// under it (laid.ts).
let beamOf = (r: Rarity, glow: THREE.Material) => {
  let tall = BEAMS[r] ?? 0, rgb = GRADES[r].light
  let beam = (top: number, foot: number, most: number) => {
    let b = new THREE.CylinderGeometry(top, foot, tall, 12, 8, true)
    b.translate(0, tall / 2, 0)
    return fade(b, rgb, (_, y) => most * (1 - y / tall) ** 1.4)
  }
  let disc = new THREE.CircleGeometry(GLOW, 24)
  disc.rotateX(-Math.PI / 2)
  let glowing = fade(
    disc,
    rgb,
    (x, _, z) => 0.8 * (1 - Math.hypot(x, z) / GLOW),
  )
  let g = new THREE.Group()
  for (let shape of [beam(0.05, 0.12, 0.95), beam(0.16, 0.4, 0.35), glowing]) {
    let m = new THREE.Mesh(shape, glow)
    m.renderOrder = 2
    g.add(m)
  }
  return g
}

/** A voice is marked only when its own audio samples arrive at this page. */
type Meter =
  | { talking?: boolean; points?: string; hint?: string | null }
  | null
export let voicePlate = (meter: Meter) => {
  if (!meter) return ''
  let trace = meter.points
    ? `<svg class="Plate_Voice${
      meter.talking ? ' Plate_Voice-talking' : ''
    }" viewBox="0 0 64 16" width="64" height="16" role="img" aria-label="${
      meter.talking ? 'Talking' : 'Quiet'
    }"><polyline points="${meter.points}" /></svg>`
    : ''
  return trace +
    (meter.hint
      ? `<span class="Plate_MicWarning" role="status">${esc(meter.hint)}</span>`
      : '')
}

/** The stage over one level's scene, its people built `build`. */
export let cast = (
  scene: THREE.Scene,
  v: Vale,
  plates: ReturnType<typeof overlay>,
  build: Build,
  glow: ReturnType<typeof bits>,
  willow = false,
) => {
  let actors = new Map<string, Actor>()
  let cuts = new WeakMap<Figure, ReturnType<typeof gelRecipe>>()
  let makeCreature = (f: Figure) => {
    if (!willow) return puppet(f)
    let cut = cuts.get(f)
    if (!cut) cuts.set(f, cut = gelRecipe(f))
    return creatureShape(cut, isGel(f), 0.4)
  }
  let lootMat = soft({ speckle: 0.05 })
  let lootGeo = new Map<
    string,
    { item: Thing | undefined; geo: THREE.BufferGeometry }
  >()
  let loot = new Map<string, THREE.Mesh>()
  let ground = standing(scene, v, build)
  let glowing = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    toneMapped: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  })
  let lights = new Map<string, THREE.Group>()
  // The light over a piece lying there, made the first time it is drawn.
  let lit = (d: Drop) => {
    let g = lights.get(d.eid)
    if (!g && d.rarity && BEAMS[d.rarity]) {
      g = beamOf(d.rarity, glowing)
      lights.set(d.eid, g)
      scene.add(g)
    }
    return g
  }
  // What my next blow or ability would take (play.ts `aim`): four pale arcs
  // round its feet, turning slowly, drawn over any red beneath them (laid.ts).
  // A broken ring the colour of paper, so it reads as a selection and never
  // as a second bite.
  let mark = new THREE.Group()
  let arc = new THREE.RingGeometry(0.84, 1, 12, 1, 0, Math.PI / 3)
  let pale = new THREE.MeshBasicMaterial({
    color: 0xfbf7ea,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  })
  for (let i = 0; i < 4; i++) {
    let m = new THREE.Mesh(arc, pale)
    m.rotation.z = (i * Math.PI) / 2
    m.renderOrder = 2
    mark.add(m)
  }
  mark.rotation.x = -Math.PI / 2
  mark.visible = false
  scene.add(mark)
  // A creature on my trail: the ground its bite takes (`zone`, a thin ring
  // whose outer edge is its reach) and the bite winding up (`fill`, a disc
  // drawn over the ring).
  let red = (opacity: number) =>
    new THREE.MeshBasicMaterial({
      color: 0xff3b2f,
      transparent: true,
      opacity,
      depthWrite: false,
    })
  let thin = new THREE.RingGeometry(0.9, 1, 56)
  let disc = new THREE.CircleGeometry(1, 56)
  let edge = red(0.75)
  let lay = <M extends THREE.Material>(
    g: THREE.BufferGeometry,
    m: M,
    order: number,
  ) => {
    let r = new THREE.Mesh(g, m)
    r.rotation.x = -Math.PI / 2
    r.renderOrder = order
    r.visible = false
    scene.add(r)
    return r
  }
  let pair = () => ({ zone: lay(thin, edge, 0), fill: lay(disc, red(0), 1) })
  let warns = new Map<string, ReturnType<typeof pair>>()
  let warn = (eid: string) => {
    let w = warns.get(eid) ?? pair()
    warns.set(eid, w)
    return w
  }
  let at = new THREE.Vector3()

  // Shots in the air: an arrow, a thin shaft turned the way it flies, or a
  // bolt, a glowing mote; each from where it was loosed to where it lands,
  // along a shallow arc.
  let shaft = new THREE.BoxGeometry(0.04, 0.04, 0.55)
  let mote = new THREE.BoxGeometry(0.2, 0.2, 0.2)
  let tongue = new THREE.ConeGeometry(0.15, 0.46, 5)
  let wood = new THREE.MeshLambertMaterial({ color: 0xe8dcc0 })
  let light = new THREE.MeshBasicMaterial({ color: 0xbfe8ff })
  let ember = new THREE.MeshBasicMaterial({ color: 0xff9b35 })
  let shine = halo()
  let auraMat = (color: number) =>
    new THREE.SpriteMaterial({
      map: shine,
      color,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  let iceHalo = auraMat(0x8fdcff), fireHalo = auraMat(0xff8a32)
  let flying: {
    mesh: THREE.Object3D
    from: THREE.Vector3
    to: THREE.Vector3
    born: number
    ms: number
    flame: boolean
    areaImpact: boolean
    trail: number
  }[] = []
  let fly = (
    kind: 'arrow' | 'bolt',
    from: THREE.Vector3,
    to: THREE.Vector3,
    ms: number,
    flame = false,
    areaImpact = false,
  ) => {
    let mesh = new THREE.Group()
    if (kind == 'arrow') mesh.add(new THREE.Mesh(shaft, wood))
    else {
      mesh.add(new THREE.Mesh(flame ? tongue : mote, flame ? ember : light))
      let aura = new THREE.Sprite(flame ? fireHalo : iceHalo)
      aura.scale.setScalar(flame ? 1.1 : 0.9)
      mesh.add(aura)
    }
    if (flying.length == 20) scene.remove(flying.shift()!.mesh)
    scene.add(mesh)
    flying.push({
      mesh,
      from,
      to,
      born: performance.now(),
      ms: Math.max(60, ms),
      flame,
      areaImpact,
      trail: 0,
    })
  }
  let soar = (now: number) => {
    flying = flying.filter((f) => {
      let k = (now - f.born) / f.ms
      if (k >= 1) {
        scene.remove(f.mesh)
        if (!f.areaImpact && f.mesh.children.length > 1) {
          glow.emit(f.to, f.flame ? 0xff9b35 : 0x9fd8ff, 8, {
            speed: f.flame ? 0.8 : 2,
            up: f.flame ? 2 : 1,
            life: 0.4,
            size: f.flame ? 0.12 : 0.07,
            flame: f.flame,
            halo: true,
          })
        }
        return false
      }
      let p = f.from.clone().lerp(f.to, k)
      p.y += Math.sin(k * Math.PI) * f.from.distanceTo(f.to) * 0.06
      f.mesh.position.copy(p)
      if (f.mesh.children.length == 1) f.mesh.lookAt(f.to)
      else {
        f.mesh.rotation.z = f.flame ? Math.sin(now * 0.014) * 0.25 : now * 0.002
        if (now - f.trail > 70) {
          glow.emit(p, f.flame ? 0xff9b35 : 0x9fd8ff, 2, {
            speed: 0.3,
            up: f.flame ? 1.2 : 0.2,
            life: 0.35,
            size: 0.055,
            flame: f.flame,
            halo: true,
          })
          f.trail = now
        }
      }
      return true
    })
  }
  // Each figure row drawn, by a number of its own: a creature whose figure
  // changes is drawn again from the new row.
  let figures = new WeakMap<Figure, string>(), made = 0
  let drawn = (f: Figure) => {
    let n = figures.get(f)
    if (!n) figures.set(f, n = String(++made))
    return n
  }
  // Small things are lost in the haze sooner than big ones.
  let hazed = (near: number, f: Figure) => near > Math.min(75, 30 + 25 * f.size)
  // Take a figure off the stage, freeing what was its alone: creatures of a
  // kind share a shape (@yaks/voxel/three `puppet`).
  let gone = (fig: Puppet, creature = false) => {
    scene.remove(fig.root)
    fig.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      if (!o.geometry.userData.shared) o.geometry.dispose()
      if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose()
    })
    if (creature) fig.material.dispose()
    else freePerson(fig)
  }
  let actor = (
    key: string,
    make: () => Puppet,
    look = '',
    creature = false,
  ): Actor => {
    let a = actors.get(key)
    if (!a || a.look != look) {
      let fig = make()
      fig.root.rotation.order = 'YXZ'
      if (a) {
        let old = a.fig
        fig.root.position.copy(old.root.position)
        fig.root.quaternion.copy(old.root.quaternion)
        fig.root.visible = old.root.visible
        carryPose(old, fig)
        a.fig = fig
        a.look = look
        a.seen = true
        scene.add(fig.root)
        gone(old, a.creature)
        a.creature = creature
        return a
      }
      scene.add(fig.root)
      a = {
        fig,
        remote: null,
        x: NaN,
        y: 0,
        z: 0,
        yaw: 0,
        eye: 0,
        speed: 0,
        ahead: 0,
        tumble: 0,
        swingAt: -1e9,
        swingPace: 0,
        swings: -1,
        hand: 'main',
        doing: null,
        hp: -1,
        hurtAt: -1e9,
        seen: true,
        look,
        creature,
      }
      actors.set(key, a)
    }
    a.seen = true
    return a
  }

  // Move an actor toward where it is said to be: at once the first time, and
  // after that smoothly, fast enough that a step of a tenth of a second is
  // never seen as a step.
  let glide = (
    a: Actor,
    x: number,
    y: number,
    z: number,
    yaw: number,
    dt: number,
    k = 14,
  ) => {
    if (Number.isNaN(a.x)) [a.x, a.y, a.z, a.yaw] = [x, y, z, yaw]
    let f = 1 - Math.exp(-dt * k)
    let px = a.x, pz = a.z
    a.x += (x - a.x) * f
    a.z += (z - a.z) * f
    a.y += (y - a.y) * (1 - Math.exp(-dt * 20))
    a.yaw += Math.atan2(Math.sin(yaw - a.yaw), Math.cos(yaw - a.yaw)) *
      (1 - Math.exp(-dt * 12))
    let t = Math.max(dt, 1e-3)
    a.speed += (Math.hypot(a.x - px, a.z - pz) / t - a.speed) * 0.25
    let ahead = ((a.x - px) * Math.sin(a.yaw) + (a.z - pz) * Math.cos(a.yaw)) /
      t
    a.ahead += (ahead - a.ahead) * 0.25
    a.fig.root.position.set(a.x, a.y, a.z)
    a.fig.root.rotation.y = a.yaw
  }

  // A roll tumbles a figure head over heels about its middle, the way it is
  // going: forward, or backward when it steps back from what it faces.
  let tumble = (a: Actor, roll: number) => {
    let r = a.fig.root
    if (roll < 0) {
      a.tumble = 0
      r.rotation.x = 0
      return
    }
    if (!a.tumble && Math.abs(a.ahead) > 2) a.tumble = Math.sign(a.ahead)
    let th = a.tumble * roll * Math.PI * 2, c = a.fig.height * 0.3
    r.rotation.x = th
    r.position.y += c * (1 - Math.cos(th))
    r.position.x -= c * Math.sin(th) * Math.sin(a.yaw)
    r.position.z -= c * Math.sin(th) * Math.cos(a.yaw)
  }

  let play = (
    a: Actor,
    act: Partial<Act> & { impactMs?: number },
    t: number,
    dt: number,
  ) =>
    a.fig.animate({
      speed: a.speed,
      air: false,
      swing: -1,
      hurt: 0,
      roll: -1,
      down: false,
      t,
      ...act,
    }, dt)

  let head = (a: Actor, up = 0) => at.set(a.x, a.y + a.fig.height + up, a.z)

  return {
    /** Put the hero's materials in the scene before its first frame. */
    prepare: (eid: string, look: Look, sheet: Frame['sheet']) => {
      let dress = dressOf(sheet)
      let a = actor(
        eid,
        () => hero(build, look, dress, willow),
        JSON.stringify([look, dress, itemVersion]),
      )
      a.fig.root.visible = false
    },
    /** Put this frame on stage. While the hero works a node (work.ts), they
     * face it, and `work.swing` is how far through a stroke they are. */
    tick: (
      f: Frame,
      me: string,
      look: Look,
      dt: number,
      meter: (eid: string) => Meter,
      name: string,
      work: { swing: number; x: number; z: number } | null = null,
    ) => {
      let t = performance.now() / 1000
      let now = performance.now()
      for (let a of actors.values()) a.seen = false
      for (let area of f.areas) {
        plates.plate(
          `area:${area.id}`,
          new THREE.Vector3(area.x, area.y + .3, area.z),
          `<small>${esc(area.name)} ${
            Math.ceil((area.until - f.now) / 1000)
          }s</small>`,
        )
      }

      // Me, in what I wear, facing the node I work at.
      let dress = dressOf(f.sheet)
      let mine = actor(
        me,
        () => hero(build, look, dress, willow),
        JSON.stringify([look, dress, itemVersion]),
      )
      mine.fig.root.visible = true
      let facing = work
        ? Math.atan2(work.x - f.body.x, work.z - f.body.z)
        : f.body.yaw
      glide(mine, f.body.x, f.body.y, f.body.z, facing, dt, 30)
      mine.eye = focus(
        mine.eye,
        { x: mine.x, z: mine.z, yaw: mine.yaw },
        f.aim?.body ?? f.point ?? null,
        dt,
      )
      tumble(mine, f.roll)
      plates.plate(
        me,
        head(mine, 0.25),
        `<span><b class=Plate_Name>${
          esc(name)
        }</b> <em class=Plate_Level>${f.vitals.lvl}</em></span>${
          voicePlate(meter(me))
        }`,
        'Plate Plate-friend',
      )
      mine.speed = f.body.speed
      let shot = willow
        ? f.events.find((e) => e.type === 'shot' && !shotSource.has(e))
        : undefined
      let hurt = f.events.some((e) => e.type == 'hurt')
      if (hurt) mine.hurtAt = now
      play(
        mine,
        {
          air: f.body.gait == 'jump',
          roll: f.roll,
          swing: f.swing >= 0
            ? f.swing
            : shot
            ? LAND
            : f.guard
            ? 0.5
            : work?.swing ?? -1,
          pose: f.swing < 0 && f.guard ? 'guard' : ABILITIES[f.doing]?.pose,
          hand: f.swing >= 0 ? f.hand : 'main',
          hurt: Math.max(0, 1 - (now - mine.hurtAt) / 250),
          down: f.down,
          shot: shot?.type === 'shot' ? shot.kind : undefined,
          converse: !!f.talk && !f.foe && !work,
          look: mine.eye,
        },
        t,
        dt,
      )

      // The others.
      for (let o of f.others) {
        let b = o.body
        let a = actor(
          o.eid,
          () => hero(build, o.look, o.gear, willow),
          JSON.stringify([o.look, o.gear, itemVersion]),
        )
        a.remote = follow(a.remote, b, now, dt)
        ;[a.x, a.y, a.z, a.yaw, a.speed, a.ahead] = [
          a.remote.x,
          a.remote.y,
          a.remote.z,
          a.remote.yaw,
          a.remote.speed,
          a.remote.ahead,
        ]
        a.fig.root.position.set(a.x, a.y, a.z)
        a.fig.root.rotation.y = a.yaw
        tumble(a, o.roll)
        let k = kitIn(o.gear)
        if (a.swings >= 0 && o.swing > a.swings) {
          a.swingAt = now
          a.swingPace = k.pace
          a.hand = handOf(k, o.swing)
        }
        a.swings = o.swing
        if (a.hp >= 0 && o.vitals.hp < a.hp) a.hurtAt = now
        a.hp = o.vitals.hp
        // An ability takes its own time, and is posed its own way.
        let d = a.doing, ab = d ? ABILITIES[d.id] : undefined
        let took = (ab && effect(ab.effects, 'guard')?.ms) || ab?.time ||
          (willow ? a.swingPace || k.pace : k.pace)
        let since = now - (d && ab ? d.at : a.swingAt)
        if (d && since >= took) a.doing = null
        play(
          a,
          {
            air: b.gait == 'jump',
            roll: o.roll,
            swing: since < took ? since / took : -1,
            pose: ab?.pose,
            hand: a.hand,
            hurt: Math.max(0, 1 - (now - a.hurtAt) / 250),
            down: b.gait == 'down',
          },
          t,
          dt,
        )
        let life = o.vitals.hp / Math.max(1, o.vitals.max)
        plates.plate(
          o.eid,
          head(a, 0.25),
          `<span><b class=Plate_Name>${
            esc(o.name)
          }</b> <em class=Plate_Level>${o.vitals.lvl}</em></span>${
            voicePlate(meter(o.eid))
          }${life < 0.999 ? bar(life, 'Plate_Bar-friend') : ''}<small>${
            labels(o.statuses, f.now)
          }</small>`,
          'Plate Plate-friend',
        )
      }

      // What we left standing and hold up, about where we are drawn.
      ground.tick(f, (eid) => {
        let a = actors.get(eid)
        let o = eid == me ? { look, dress } : f.others.find((o) => o.eid == eid)
        return a?.seen && o
          ? {
            x: a.x,
            y: a.y,
            z: a.z,
            look: o.look,
            dress: 'dress' in o ? o.dress : o.gear,
          }
          : null
      })

      // The creatures.
      mark.visible = false
      for (let w of warns.values()) w.zone.visible = w.fill.visible = false
      for (let m of f.mobs) {
        let b = BEASTS[m.beast], fig = figureOf(m.beast)
        if (!b || !fig || hazed(m.near, fig)) continue
        let a = actor(m.eid, () => makeCreature(fig), drawn(fig), willow)
        let gone = m.down ? (f.now - m.since) / 1000 : 0
        // A fallen creature lies a moment, sinks into the moss, and is gone
        // until it wakes.
        let sink = Math.max(0, gone - 1.4) * 0.9
        a.fig.root.visible = !m.down || gone < 3
        glide(
          a,
          m.body.x,
          m.body.y - sink * fig.size,
          m.body.z,
          m.body.yaw,
          dt,
          16,
        )
        play(
          a,
          {
            swing: m.bite,
            hurt: Math.max(0, 1 - m.hurt / 220),
            impactMs: m.hurt,
            down: m.down,
            air: false,
          },
          t,
          dt,
        )
        // On my trail, a ring at its reach; winding up a bite, a disc that
        // grows from faint and small to fill the ring as the bite lands (0.4
        // of the way through), and holds there a moment after.
        if (m.aim && !m.down) {
          let w = warn(m.eid), y = laid(v, a.x, a.z, m.reach)
          w.zone.visible = true
          w.zone.position.set(a.x, y, a.z)
          w.zone.scale.setScalar(m.reach)
          if (m.bite >= 0 && m.bite < 0.46) {
            let k = Math.min(1, m.bite / 0.4)
            w.fill.visible = true
            w.fill.position.set(a.x, y, a.z)
            w.fill.scale.setScalar(Math.max(0.01, m.reach * k))
            w.fill.material.opacity = 0.12 + 0.5 * k
          }
        }
        let foe = f.foe?.eid == m.eid, aimed = f.aim?.eid == m.eid
        if (aimed) {
          let r = 0.55 + fig.size * 0.6
          mark.visible = true
          mark.position.set(a.x, laid(v, a.x, a.z, r), a.z)
          mark.rotation.z = t * 0.8
          mark.scale.setScalar(r)
        }
        if (!m.down && (foe || aimed || m.near < 12 || m.hurt < 4000)) {
          plates.plate(
            m.eid,
            head(a, 0.15),
            `<span><b class=Plate_Name>${
              esc(b.name)
            }</b> <em class="Plate_Level ${
              skull(m.lvl, f.sheet.lvl) ? 'Plate_Danger' : ''
            }">${skull(m.lvl, f.sheet.lvl) ? '☠' : m.lvl}</em></span>${
              bar(m.hp / m.most, 'Plate_Bar-foe')
            }<small>${labels(m.statuses, f.now)}</small>`,
            `Plate Plate-foe${b.combat?.boss ? ' Plate-boss' : ''}`,
          )
        }
      }

      // The creatures still being invented, each in a figure lent to it. The
      // same actor goes on once its kind is known, and is made again when its
      // own figure lands.
      for (let m of f.forming) {
        let fig = figureOf(m.eid)
        if (!fig || hazed(m.near, fig)) continue
        let a = actor(m.eid, () => puppet(fig), drawn(fig))
        glide(a, m.body.x, m.body.y, m.body.z, m.body.yaw, dt, 16)
        play(a, {}, t, dt)
        if (m.near < 12) {
          plates.plate(
            m.eid,
            head(a, 0.15),
            `<span><b class=Plate_Name>${
              esc(
                m.name.length > 32 ? `${m.name.slice(0, 31).trim()}…` : m.name,
              )
            }</b></span><small>Taking shape</small>`,
            'Plate Plate-foe',
          )
        }
      }

      // The people who give quests, with a mark over their heads when they
      // have something for me.
      for (let g of f.givers) {
        let a = actor(
          g.id,
          () =>
            person(
              g.build == 'child' ? CHILD : build,
              g.look,
              g.staff,
              undefined,
              g.id == 'pip' ? 'cheerful' : 'calm',
            ),
          JSON.stringify([
            g.look.tint,
            g.look.hair,
            g.look.skin,
            g.build,
            g.staff,
          ]),
        )
        // A villager faces the way they walk, and turns their head to look
        // at the hero they heed.
        let yaw = a.gaze?.body ?? g.walk ?? 0.6
        glide(
          a,
          g.x,
          floorAt(footing(v), g.x, g.z, g.y),
          g.z,
          yaw,
          dt,
          3,
        )
        a.gaze = gaze(
          a.gaze ?? { body: yaw, eye: yaw, wait: 0 },
          { x: a.x, z: a.z, walk: g.walk, heed: g.heed },
          dt,
        )
        play(
          a,
          { look: neck(a.gaze.eye, a.yaw), converse: !!g.heed?.talk },
          t,
          dt,
        )
        let mark = g.mark == '!'
          ? '<span class=Mark>!</span>'
          : g.mark == '?'
          ? '<span class="Mark Mark-ready">?</span>'
          : ''
        plates.plate(
          g.id,
          head(a, 0.2),
          `${mark}<b class=Plate_Name>${esc(g.name)}</b>`,
          'Plate Plate-npc',
        )
      }

      // Each signpost near, named for the way its road goes and where it
      // leads.
      for (let r of signsNear(f.body.x, f.body.z, 30)) {
        let [x, z] = r.at
        plates.plate(
          `road:${r.level}:${r.to}`,
          at.set(x, groundAt(v, x, z) + 3.4, z),
          `${
            r.side[0].toUpperCase() + r.side.slice(1)
          } road to <b class=Plate_Name>${
            esc(levelOf(r.to)?.name ?? r.to)
          }</b>`,
          'Plate Plate-npc',
        )
      }

      // Loot.
      let lying = new Set<string>()
      for (let d of f.drops) {
        lying.add(d.eid)
        let item = ITEMS[d.kind] ?? ITEMS.coin
        let look = item?.look ?? []
        let model = lootGeo.get(d.kind)
        if (!model || model.item != item) {
          model?.geo.dispose()
          model = { item, geo: geometry(pack(meshed(look))) }
          lootGeo.set(d.kind, model)
        }
        let mesh = loot.get(d.eid)
        if (!mesh) {
          mesh = new THREE.Mesh(model.geo, lootMat)
          mesh.castShadow = true
          scene.add(mesh)
          loot.set(d.eid, mesh)
        }
        mesh.geometry = model.geo
        mesh.scale.setScalar(onGround(look))
        let bob = Math.sin(t * 3 + d.at) * 0.08
        mesh.position.set(d.x, d.y + 0.25 + bob, d.z)
        mesh.rotation.y = t * 1.8 + d.at
        let g = lit(d)
        g?.position.set(d.x, laid(v, d.x, d.z, GLOW, d.y), d.z)
        g?.scale.set(1 + Math.sin(t * 4 + d.at) * 0.15, 1, 1)
      }
      glowing.opacity = 0.75 + Math.sin(t * 3) * 0.2
      for (let [eid, mesh] of loot) {
        if (lying.has(eid)) continue
        scene.remove(mesh)
        loot.delete(eid)
      }
      for (let [eid, g] of lights) {
        if (lying.has(eid)) continue
        scene.remove(g)
        for (let m of g.children) {
          if (m instanceof THREE.Mesh) m.geometry.dispose()
        }
        lights.delete(eid)
      }

      soar(now)

      for (let [key, a] of actors) {
        if (a.seen) continue
        gone(a.fig, a.creature)
        actors.delete(key)
        let w = warns.get(key)
        if (w) scene.remove(w.zone, w.fill)
        warns.delete(key)
      }
    },
    /** an arrow or a bolt, from where it was loosed to where it lands */
    /** someone else begins an ability: they are posed for it */
    doing: (eid: string, id: string) => {
      let a = actors.get(eid)
      if (a) a.doing = { id, at: performance.now() }
    },
    fly: (
      kind: 'arrow' | 'bolt',
      from: [number, number, number],
      to: [number, number, number],
      ms: number,
      flame = false,
      by?: string,
      areaImpact = false,
    ) =>
      fly(
        kind,
        (willow && by
          ? actors.get(by)?.fig.muzzle?.(kind, new THREE.Vector3())
          : undefined) ??
          new THREE.Vector3(...from),
        new THREE.Vector3(...to),
        ms,
        flame,
        areaImpact,
      ),
    /** where someone's head is, for what floats up from them */
    headOf: (eid: string): THREE.Vector3 | null => {
      let a = actors.get(eid)
      return a ? new THREE.Vector3(a.x, a.y + a.fig.height, a.z) : null
    },
  }
}
