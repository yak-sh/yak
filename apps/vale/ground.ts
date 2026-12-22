// What Mossvale's ground is coloured: what tops a column, the band and earth
// under it and the rock beneath, as the region's look says. @yaks/voxel/surface
// meshes a chunk in these colours.
import { Top } from './features.ts'
import { type Level, levelOf, LEVELS } from './levels.ts'
import type { Paint, Skin } from '@yaks/voxel/surface'

let TOPS: Record<number, number> = {
  [Top.grass]: 0x8cc85c,
  [Top.lush]: 0x5fa24a,
  [Top.dry]: 0xb9bd66,
  [Top.sand]: 0xe8d69c,
  [Top.stone]: 0xa19f96,
  [Top.path]: 0xd2aa70,
  [Top.snow]: 0xf3f5f8,
  [Top.mud]: 0x7f6b4c,
  [Top.heath]: 0x9c8290,
  [Top.spore]: 0x9486c9,
  [Top.ash]: 0x5d5a57,
  [Top.ember]: 0xe0602c,
  [Top.clay]: 0xcd7a4c,
  [Top.ice]: 0xcbe6f3,
}

// What shows on a column's sides: its top layer, then what lies beneath, and
// under that the rock.
let BAND: Record<number, number> = {
  ...TOPS,
  [Top.grass]: 0x7db653,
  [Top.lush]: 0x55933f,
  [Top.dry]: 0xa7ab5a,
  [Top.mud]: 0x6f5d40,
  [Top.heath]: 0x8a707e,
  [Top.spore]: 0x8174b6,
  [Top.ember]: 0xb4401e,
  [Top.ice]: 0xb6dbee,
}
let EARTH: Record<number, number> = {
  [Top.grass]: 0x9c6d47,
  [Top.lush]: 0x8a6040,
  [Top.dry]: 0xa27a4f,
  [Top.sand]: 0xdcc58a,
  [Top.stone]: 0x8f8d85,
  [Top.path]: 0x9c6d47,
  [Top.snow]: 0x9a988f,
  [Top.mud]: 0x5f4b34,
  [Top.heath]: 0x7a5a48,
  [Top.spore]: 0x5e4a6c,
  [Top.ash]: 0x46423f,
  [Top.ember]: 0x4a2a20,
  [Top.clay]: 0xb8683f,
  [Top.ice]: 0xa4cde4,
}
let ROCK: Record<number, number> = {
  [Top.ash]: 0x3c3836,
  [Top.ember]: 0x3c3836,
  [Top.clay]: 0xa65c3a,
  [Top.ice]: 0x8fbdd9,
}
let STONE = 0x8a8983
/** A level's colours: what its look says each top is, the band under it a
 * shade darker, the rock under stone a shade darker again, and its water,
 * deep, shallow and the sheen on it; the rest as every level has them. */
export type Palette = Paint & {
  water: [number, number, number]
}
let shade = (hex: number, k: number) => {
  let [r, g, b] = [16, 8, 0].map((n) =>
    Math.round(Math.min(255, ((hex >> n) & 255) * k))
  )
  return (r << 16) | (g << 8) | b
}
export let paletteOf = (lv: Level): Palette => {
  let look = lv.look ?? plain
  let stamp = JSON.stringify(
    [look.ground, look.water],
    (_key, value) =>
      typeof value == 'number' || value === undefined ? String(value) : value,
  )
  let previous = painted.get(look)
  if (previous?.stamp == stamp) return previous.palette
  let tops = { ...TOPS }, band = { ...BAND }
  for (let [name, hex] of Object.entries(lv.look?.ground ?? {})) {
    let t = Top[name as keyof typeof Top]
    tops[t] = hex
    band[t] = shade(hex, 0.9)
  }
  let stone = lv.look?.ground?.stone
  let under = stone == null ? STONE : shade(stone, 0.88)
  let [deep, shallow, sheen] = lv.look?.water ?? []
  let got: Palette = {
    tops,
    band,
    earth: EARTH,
    rock: (t) => ROCK[t] ?? under,
    water: [deep ?? 0x2f7fa6, shallow ?? 0x5fb8cf, sheen ?? 0xd9edff],
  }
  painted.set(look, { stamp, palette: got })
  return got
}
let plain: NonNullable<Level['look']> = {}
let painted = new WeakMap<
  NonNullable<Level['look']>,
  { stamp: string; palette: Palette }
>()

/** Mossvale's ground as @yaks/voxel/surface paints it: each region's palette. */
export let skin: Skin = {
  paint: (id) => paletteOf(levelOf(id) ?? LEVELS.mossvale),
}
