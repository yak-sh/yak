// How Willow Row draws an ability, read from its own row: colour from its tint
// or element, brightness from how hard it hits, and motion from what it does.
// A sweep crosses the arc it takes, a ring spreads to its real radius, a pull
// draws in, help rises round whoever it helps. So an ability described while
// people play is drawn without anything written for it here.
//
// The sparks have a pool of their own, so embers and fireflies never push a
// blow out of sight, and few of them carry a halo, so the foe under several
// attacks still shows.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import type { bits, Emission } from '@yaks/stage/fx'
import type { Flares } from '@yaks/stage/flares'
import type { Ability, SpellElement } from './abilities.ts'
import { effect, helps } from './ability-effects.ts'

type Pool = ReturnType<typeof bits>

let INK: Record<SpellElement, number> = {
  fire: 0xff8a32,
  earth: 0xd8a45e,
  shadow: 0xa667e8,
  light: 0xffe2a0,
  life: 0x86e87a,
}
let STEEL = 0xffdf9c

export type Look = {
  color: number
  motion: 'sweep' | 'spread' | 'gather' | 'rise'
  /** metres its sparks reach */
  far: number
  /** half the angle a sweep crosses */
  arc: number
  power: number
}

let clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** What an ability's row says it looks like.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let row = {
 *   name: 'Undertow', icon: 'zap', description: 'Drags foes in', cool: 1,
 *   shape: 'ring', pose: 'spin', far: 5, element: 'shadow',
 *   effects: [{ kind: 'pull', metres: 4 }],
 * } as const
 * let look = lookOf({ ...row, effects: [...row.effects] })
 * assertEquals([look.motion, look.far, look.color], ['gather', 5, 0xa667e8])
 * ```
 */
export let lookOf = (a: Ability): Look => {
  let hit = effect(a.effects, 'damage')
  let aid = a.shape == 'self' || a.shape == 'ally' ||
    !hit && a.effects.some(helps)
  let wide = a.shape == 'ring' || a.shape == 'burst'
  return {
    color: a.tint ?? (a.element ? INK[a.element] : STEEL),
    motion: effect(a.effects, 'pull') || effect(a.effects, 'reclaim')
      ? 'gather'
      : aid
      ? 'rise'
      : wide || a.shape == 'path'
      ? 'spread'
      : 'sweep',
    far: wide ? a.far ?? 2 : a.shape == 'arc' ? 1.6 + (a.far ?? 0) : 1.6,
    arc: a.shape == 'arc' ? a.arc ?? 1.2 : 0.7,
    power: clamp(6 + 4 * (hit?.scale ?? 0) * (hit?.hits ?? 1), 8, 18),
  }
}

/** Round only the floating Willow number, never the damage itself. */
export let damageLabel = (n: number, willow: boolean): string => {
  if (!willow || !Number.isFinite(n) || Number.isInteger(n)) return String(n)
  let rounded = Number(n.toFixed(2))
  return String(rounded || Number(n.toPrecision(2)))
}

/** The area recipe paints a burst's landing; its bolt needn't paint it too. */
export let burstOwnsImpact = (a: Ability | undefined) => a?.shape == 'burst'

// A light is as bright as its power says, however dark its tint.
let lit = (color: number) => {
  let c = new THREE.Color(color)
  return c.multiplyScalar(1 / Math.max(c.r, c.g, c.b, 0.01))
}

export let spellLight = (
  glow: Pool,
  dust: Pool,
  lamps: Flares,
) => {
  // Earth throws chips that fall; everything else glows, one in four with a
  // halo.
  let spark = (
    p: THREE.Vector3,
    color: number,
    element: SpellElement | undefined,
    i: number,
    push: THREE.Vector3,
    o: Emission = {},
  ) => {
    let chip = element == 'earth'
    ;(chip ? dust : glow).emit(p, color, 1, {
      speed: 0.25,
      up: chip ? 2 : 0.3,
      fall: chip ? 6 : 0,
      life: 0.45,
      size: chip ? 0.16 : 0.085,
      flame: element == 'fire',
      halo: i % 4 == 0,
      push,
      ...o,
    })
  }
  let round = (at: THREE.Vector3, angle: number, r: number, up: number) =>
    new THREE.Vector3(
      at.x + Math.sin(angle) * r,
      at.y + up,
      at.z + Math.cos(angle) * r,
    )
  let ring = (
    at: THREE.Vector3,
    r: number,
    color: number,
    element: SpellElement | undefined,
    inward = false,
    openCenter = false,
  ) => {
    let n = clamp(Math.round(r * 7), 12, 28), life = openCenter ? 0.32 : 0.42
    for (let i = 0; i < n; i++) {
      let a = i / n * Math.PI * 2
      let from = inward ? r : r * (openCenter ? 0.7 : 0.3)
      let to = inward ? r * 0.2 : r
      let push = round(new THREE.Vector3(), a, (to - from) / life, 0)
      spark(
        round(at, a, from, openCenter ? 0.2 : 0.35),
        color,
        element,
        i,
        push,
        openCenter
          ? {
            life,
            size: element == 'earth' ? 0.11 : 0.055,
            flame: false,
            halo: i % 8 == 0,
          }
          : { life },
      )
    }
  }
  let trail = (
    from: THREE.Vector3,
    to: THREE.Vector3,
    color: number,
    element?: SpellElement,
  ) => {
    let still = new THREE.Vector3()
    for (let i = 0; i <= 10; i++) {
      let p = from.clone().lerp(to, i / 10)
      p.y += 0.4 + (i % 3) * 0.4
      spark(p, color, element, i, still, { life: 0.3 + i * 0.03 })
    }
    lamps.light({
      at: from.clone().setY(from.y + 1),
      to: to.clone().setY(to.y + 1),
      color: lit(color),
      radius: 4,
      power: 8,
      life: 0.35,
    })
  }
  return {
    /** someone at `at`, facing `yaw`, does `a`, moving `from` there `to` */
    cast: (
      a: Ability,
      at: THREE.Vector3,
      yaw: number,
      from?: THREE.Vector3,
      to?: THREE.Vector3,
    ) => {
      let { color, motion, far, arc, power } = lookOf(a), { element } = a
      if (motion == 'sweep') {
        for (let i = 0; i < 14; i++) {
          let angle = yaw + arc * (1 - 2 * i / 13)
          let push = round(new THREE.Vector3(), angle - 1.2, 2.4, 0)
          let p = round(at, angle, far * (0.8 + i % 2 * 0.2), 0.9)
          spark(p, color, element, i, push, { life: 0.22 + i * 0.012 })
        }
      } else if (motion == 'rise') {
        for (let i = 0; i < 16; i++) {
          let angle = i * 2.4
          let push = round(new THREE.Vector3(), angle + 1.6, 0.9, 1.5)
          spark(
            round(at, angle, 0.75, 0.1 + i * 0.06),
            color,
            element,
            i,
            push,
            {
              life: 0.8,
            },
          )
        }
      } // A burst is drawn where it lands; its caster only lights up.
      else if (a.shape != 'burst') {
        ring(at, far, color, element, motion == 'gather')
      }
      if (from) trail(from, to ?? at, color, element)
      lamps.light({
        at: round(at, yaw, motion == 'sweep' ? 1 : 0, 1.1),
        color: lit(color),
        radius: clamp(2.5 + far, 4, 7),
        power: a.shape == 'burst' ? power * 0.6 : power,
        life: motion == 'rise' ? 0.8 : 0.4,
      })
    },
    /** an ability of mine lands over `r` metres */
    land: (a: Ability | undefined, at: THREE.Vector3, r: number) => {
      let look = a && lookOf(a), color = look?.color ?? STEEL
      // Leave the target and its bite marker in the clear, inside the sparks.
      let openCenter = burstOwnsImpact(a)
      ring(at, r, color, a?.element, false, openCenter)
      lamps.light({
        at: at.clone().setY(at.y + 0.8),
        color: lit(color),
        radius: clamp(2.5 + r, 4, 7),
        power: (look?.power ?? 10) * (openCenter ? 0.45 : 1),
        life: openCenter ? 0.32 : 0.5,
      })
    },
    /** a blow from `from` lands: sparks fly on past the foe, off its body */
    hit: (
      a: Ability | undefined,
      at: THREE.Vector3,
      from: THREE.Vector3,
      great: boolean,
    ) => {
      let color = a ? lookOf(a).color : STEEL
      let away = Math.atan2(at.x - from.x, at.z - from.z)
      for (let i = 0, n = great ? 12 : 7; i < n; i++) {
        let angle = away + (i / (n - 1) - 0.5) * 2
        let push = round(new THREE.Vector3(), angle, great ? 4.5 : 3.4, 0.8)
        spark(at.clone(), color, a?.element, i, push, {
          life: 0.28,
          fall: 5,
          size: 0.075,
          // One halo a blow, so a foe under many still shows.
          halo: i == 0,
        })
      }
      lamps.light({
        at: at.clone().setY(at.y + 0.3),
        color: lit(color),
        radius: 3.5,
        power: great ? 11 : 6,
        life: great ? 0.3 : 0.2,
      })
    },
    /** a bolt's light goes with it */
    shot: (
      from: THREE.Vector3,
      to: THREE.Vector3,
      ms: number,
      flame = false,
      a?: Ability,
    ) =>
      lamps.light({
        at: from,
        to,
        color: a ? lit(lookOf(a).color) : flame ? 0xff9b35 : 0x9fd8ff,
        radius: 4,
        power: 7,
        life: Math.max(60, ms) / 1000,
      }),
    tick: (dt: number, camera?: THREE.Camera) => {
      dust.tick(dt)
      glow.tick(dt, camera)
      lamps.tick(dt)
    },
    clear: () => {
      dust.clear()
      glow.clear()
      lamps.clear()
    },
  }
}
