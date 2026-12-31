// What drifts in a region's air (levels.ts `look.air`): snow, rain, ash, embers
// rising, sparks, spores, wisps, fireflies, midges, petals, reed down, dust,
// heat off the sand, glints of salt, the shimmer off crystal. Each kind of air
// is a row: what colour its bits are and whether they glow, how many a
// second, where round the hero they start (`spread` metres out, `low` to
// `high` metres up), and how they move: flung out at `speed`, `up` at the
// start (down if less than nothing), pulled down by `fall`, gone after `life`
// seconds. None of it is state.
import { type Air, airOf } from '@yaks/stage/air'
import type * as THREE from 'three'
import { lerp, smooth } from '@yaks/game'
import { type Season, seasonAt } from './day.ts'
import { type Level, levelOf } from './levels.ts'
import { blend } from './regions.ts'

let air = (
  color: number,
  rate: number,
  o: Partial<Air> = {},
): Air => ({
  color,
  rate,
  spread: 16,
  low: 6,
  high: 12,
  speed: 0.5,
  up: -1.2,
  fall: 0,
  life: 7,
  size: 0.07,
  ...o,
})

/** Every kind of air, by its name. */
export let AIRS: Record<string, Air> = {
  snow: air(0x9aa0a8, 60, { glow: true }),
  blizzard: air(0x9aa0a8, 170, {
    glow: true,
    speed: 4,
    up: -2,
    life: 4,
    spread: 14,
  }),
  rain: air(0xa9bccc, 260, { up: -14, speed: 0.2, life: 0.8, size: 0.05 }),
  ash: air(0x7a746e, 45, { up: -0.6, speed: 0.4, life: 9, size: 0.06 }),
  embers: air(0xff7a2a, 40, {
    glow: true,
    low: -1,
    high: 2,
    up: 1.2,
    fall: -0.2,
    speed: 0.6,
    life: 3,
    size: 0.06,
  }),
  spores: air(0xc8e07a, 26, {
    glow: true,
    low: -1,
    high: 4,
    up: 0.25,
    speed: 0.3,
    life: 6,
    size: 0.05,
  }),
  glowspores: air(0x8ab8ff, 30, {
    glow: true,
    low: -1,
    high: 5,
    up: 0.2,
    speed: 0.25,
    life: 7,
    size: 0.05,
  }),
  wisps: air(0x9ff0d0, 5, {
    glow: true,
    low: 0,
    high: 3,
    up: 0.1,
    speed: 0.6,
    life: 5,
    size: 0.13,
  }),
  motes: air(0xffe6a0, 16, {
    glow: true,
    low: 0,
    high: 5,
    up: 0.15,
    speed: 0.2,
    life: 5,
    size: 0.04,
  }),
  sparkle: air(0xd8c4ff, 14, {
    glow: true,
    low: 0,
    high: 6,
    up: 0.05,
    speed: 0.1,
    life: 2.5,
    size: 0.05,
  }),
  shimmer: air(0xd8f8ff, 16, {
    glow: true,
    low: 0,
    high: 5,
    up: 0.3,
    speed: 0.15,
    life: 4,
    size: 0.04,
  }),
  sparks: air(0xffc860, 40, {
    glow: true,
    low: 0,
    high: 3,
    up: 3,
    speed: 0.6,
    life: 1.4,
    size: 0.035,
  }),
  heat: air(0xfff4d8, 24, {
    low: 0,
    high: 1.5,
    up: 0.6,
    speed: 0.1,
    life: 1.6,
    size: 0.03,
  }),
  glints: air(0xffffff, 18, {
    glow: true,
    low: 0,
    high: 2,
    up: 0.05,
    speed: 1.2,
    life: 2,
    size: 0.03,
  }),
  pollen: air(0xffe07a, 20, {
    glow: true,
    low: 0,
    high: 3,
    up: 0.1,
    speed: 0.3,
    life: 5,
    size: 0.035,
  }),
  petals: air(0xf6c8d8, 12, { up: -0.5, speed: 0.8, life: 6, size: 0.06 }),
  fluff: air(0xfaf6ea, 12, { up: -0.2, speed: 0.6, life: 8, size: 0.05 }),
  leaves: air(0xb8903a, 8, { up: -0.7, speed: 0.9, life: 7, size: 0.08 }),
  dust: air(0xd8c29a, 45, {
    low: 0,
    high: 3,
    speed: 2.5,
    up: 0.3,
    fall: 0.2,
    life: 3,
    size: 0.08,
  }),
  down: air(0xe0d4b8, 16, {
    low: 0,
    high: 4,
    up: 0.05,
    speed: 0.7,
    life: 8,
    size: 0.05,
  }),
  fireflies: air(0xd8ff6a, 10, {
    glow: true,
    low: 0,
    high: 3,
    up: 0.05,
    speed: 0.35,
    life: 4,
    size: 0.05,
  }),
  midges: air(0x2a2a22, 60, {
    spread: 8,
    low: 0.5,
    high: 2.5,
    up: 0,
    speed: 0.9,
    life: 1.2,
    size: 0.025,
  }),
  spray: air(0xe8f2f6, 30, {
    low: 0,
    high: 2,
    speed: 2,
    up: 1.5,
    fall: 2,
    life: 1.5,
    size: 0.05,
  }),
}

export type WeatherKind = 'rain' | 'snow' | 'dust'
export type LocalWeather = {
  land: string
  season: Season
  kind: WeatherKind
  strength: number
}
export type WeatherBlend = Record<WeatherKind, number>
let kinds: WeatherKind[] = ['rain', 'snow', 'dust']
let cold = new Set([
  'snowmoor',
  'rimewood',
  'snowpines',
  'icefield',
  'highsnow',
])
let dry = new Set([
  'saltflat',
  'dustpan',
  'golddunes',
  'greatdunes',
  'buttes',
  'tombdunes',
  'emberash',
  'cinderflats',
  'ashfield',
  'scorch',
])
type Climate = 'cold' | 'dry' | 'wet' | 'temperate'
let climate = (lv?: Level): Climate => {
  let wild = lv?.wild ?? '', air = lv?.look?.air
  return air == 'snow' || air == 'blizzard' || cold.has(wild)
    ? 'cold'
    : air == 'dust' || air == 'heat' || air == 'ash' || dry.has(wild)
    ? 'dry'
    : air == 'rain'
    ? 'wet'
    : 'temperate'
}
let ease = (d: number) => d * d * (3 - 2 * d)
let corner = (x: number, z: number) => {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ 0xa93b7431
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000
}

/** Continuous seeded showers advect east and south over the ground. Four
 * lattice values per sample; no growing weather table or stored storms. */
let shower = (seconds: number, x: number, z: number) => {
  let u = (x - seconds * 1.8) / 160, v = (z - seconds * 0.75) / 160
  let i = Math.floor(u), j = Math.floor(v), a = ease(u - i), b = ease(v - j)
  return lerp(
    lerp(corner(i, j), corner(i + 1, j), a),
    lerp(corner(i, j + 1), corner(i + 1, j + 1), a),
    b,
  )
}
let intensity = (front: number, c: Climate) =>
  smooth(c == 'wet' ? 0.46 : c == 'dry' ? 0.58 : 0.52, 0.83, front)
let kindOf = (c: Climate, winter: boolean): WeatherKind =>
  c == 'dry'
    ? 'dust'
    : c == 'cold' || c == 'temperate' && winter
    ? 'snow'
    : 'rain'

/** Gameplay/T-12551: sample an actual site in world metres and an absolute
 * shared time in seconds. The site's own region decides its kind; strength
 * is 0 (clear) to 1. Use one timestamp for related samples. */
export let weatherAt = (
  seconds: number,
  x: number,
  z: number,
): LocalWeather => {
  let { a: land } = blend(x, z), c = climate(levelOf(land))
  let { season } = seasonAt(seconds)
  return {
    land,
    season,
    kind: kindOf(c, season == 'winter'),
    strength: intensity(shower(seconds, x, z), c),
  }
}

/** Visual only: blend the two region profiles using the terrain's weights.
 * Temperate precipitation also eases into and out of winter. */
export let weatherLook = (
  seconds: number,
  x: number,
  z: number,
  region = blend(x, z),
): WeatherBlend => {
  let { index, within } = seasonAt(seconds), front = shower(seconds, x, z)
  let flurry = index == 3
    ? smooth(-0.025, 0.025, within) * (1 - smooth(0.975, 1.025, within))
    : index == 2
    ? smooth(0.975, 1.025, within)
    : index == 0
    ? 1 - smooth(-0.025, 0.025, within)
    : 0
  let out = { rain: 0, snow: 0, dust: 0 }
  let add = (land: string, weight: number) => {
    if (!land || weight <= 0) return
    let c = climate(levelOf(land)), n = weight * intensity(front, c)
    if (c == 'temperate') {
      out.snow += n * flurry
      out.rain += n * (1 - flurry)
    } else out[kindOf(c, false)] += n
  }
  add(region.a, region.t)
  add(region.b, 1 - region.t)
  return out
}

let weatherNames = new Set(['rain', 'snow', 'blizzard', 'dust'])
/** Use the existing stage air pools. Size each at full rate once, then feed
 * its blended rate without rebuilding the pool. Keep other local ambience. */
export let weatherAir = (scene: THREE.Scene) => {
  let old = airOf(scene, AIRS)
  let active = kinds.map((kind) => {
    let shape = { ...AIRS[kind] }, limit = shape.rate
    let pool = airOf(scene, { [kind]: shape }), started = false
    return (at: THREE.Vector3, dt: number, strength: number) => {
      if (!started) {
        if (strength <= 0) return
        pool.tick(at, 0, kind)
        started = true
      }
      shape.rate = limit * strength
      pool.tick(at, dt, kind)
    }
  })
  return (
    at: THREE.Vector3,
    dt: number,
    ambient: string | undefined,
    mix: WeatherBlend,
  ) => {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    old.tick(
      at,
      dt,
      ambient && !weatherNames.has(ambient) ? ambient : undefined,
    )
    for (let i = 0; i < kinds.length; i++) active[i](at, dt, mix[kinds[i]])
  }
}
