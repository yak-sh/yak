// A route across the existing Reedmarsh ground. The high road and its
// shelter are untouched. No save belongs to this route: the local wolves'
// existing fall rows and normal respawn interval are its only switch.
import { along } from '@yaks/game'
import type { Vec } from '@yaks/voxel/mesh'
import { DAY, day, spellAt, spellStart } from './day.ts'
import { groundAt, type Vale } from './terrain.ts'
import { walk } from './walk.ts'
import { groundOf, readyHerd, type Way, wayTo } from './herd.ts'
import type { Spot } from './levels.ts'

export const REEDMARSH = 'reedmarsh'
export const REED_GATE: Spot = [402, 152]
export const REED_BANK: Spot = [365.75, 169.1]
export const FISH_DEPART = 0.77
export const FISH_RETURN = 0.91
export const FISH_SPEED = 1.45
const within = (a: Spot, b: Spot, r: number) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) < r
export const nearReeds = (x: number, z: number) =>
  within([x, z], REED_BANK, 102)
const foot = (v: Vale, [x, z]: Spot): Vec => [x, groundAt(v, x, z), z]

export function reedPath(v: Vale): Vec[] {
  return walk(v, foot(v, REED_GATE), foot(v, REED_BANK))
}

export function reedPosts(v: Vale): Vec[] {
  const path = reedPath(v)
  if (path.length < 2) return []
  const lamps: Vec[] = []
  // Set the lamps off the walking line; they don't add collision voxels.
  for (let i = 3; i < path.length - 1; i += 23) {
    const [x, , z] = path[i], [tx, , tz] = path[i + 1]
    const len = Math.hypot(tx - x, tz - z) || 1
    lamps.push(foot(v, [x - (tz - z) * 0.7 / len, z + (tx - x) * 0.7 / len]))
  }
  return lamps
}

export type FishingPhase = { phase: 'out' | 'fish' | 'back'; metres: number }
export function fishingPhase(
  now: number,
  length: number,
  lag = 0,
): FishingPhase | null {
  const sec = now / 1000, d = day(sec)
  const out = ((d - FISH_DEPART) * DAY - lag) * FISH_SPEED
  const back = ((d - FISH_RETURN) * DAY - lag) * FISH_SPEED
  if (out < 0 || back >= length || length <= 0) return null
  if (back >= 0) return { phase: 'back', metres: length - back }
  if (out < length) return { phase: 'out', metres: out }
  return { phase: 'fish', metres: length }
}

// Lock the destination at the day's departure so a change of spell won't
// teleport the party. Use the herd's checked reach to the bank; without a
// run, fish the local pool anyway (the node still has its normal yield).
let routes = new WeakMap<Vale, WeakMap<Way, { path: Vec[]; length: number }>>()
export function fishRoute(v: Vale, now: number) {
  const herd = readyHerd(REEDMARSH)
  if (!herd) return null
  const seconds = now / 1000, d = day(seconds)
  const leaves = seconds + (FISH_DEPART - d) * DAY
  const { index } = spellAt(leaves)
  const water = groundOf(REEDMARSH, spellStart(index) + 1) ??
    herd.grounds.shoals.find((s) => within(s.bank, REED_BANK, 2)) ??
    herd.grounds.shallow
  const way = wayTo(herd, water.node.eid)
  if (!way) return null
  let by = routes.get(v)
  if (!by) routes.set(v, by = new WeakMap())
  let got = by.get(way)
  if (got) return got
  const path = [
    ...Array.from(way.xs, (x, i) => foot(v, [x, way.zs[i]])),
    ...water.last
      ? Array.from(water.last.xs, (x, i) => foot(v, [x, water.last!.zs[i]]))
      : [],
    foot(v, water.bank),
  ]
  let length = 0
  for (let i = 1; i < path.length; i++) {
    length += Math.hypot(...path[i].map((n, j) => n - path[i - 1][j]))
  }
  got = { path, length }
  by.set(way, got)
  return got
}

export function fishers(v: Vale, now: number) {
  const d = day(now / 1000)
  if (d < FISH_DEPART || d > 0.995) return []
  const route = fishRoute(v, now)
  if (!route) return []
  return [0, 1].flatMap((n) => {
    const at = fishingPhase(now, route.length, n * 3.5)
    if (!at) return []
    const foot = along(
      route.path,
      Math.max(0, at.metres - (at.phase === 'fish' ? n * 2.1 : 0)),
    )
    const [x, y, z] = foot
    const [tx, , tz] = along(
      route.path,
      Math.max(
        0,
        Math.min(route.length, at.metres + (at.phase === 'back' ? -1 : 1)),
      ),
    )
    return [{
      id: `reed-fisher-${n}`,
      x,
      y,
      z,
      yaw: Math.hypot(tx - x, tz - z) > 0.05 ? Math.atan2(x - tx, z - tz) : 0.8,
      walking: at.phase !== 'fish',
    }]
  })
}
