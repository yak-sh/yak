import { beastId, BEASTS } from './beasts.ts'
import { clear } from './sim.ts'
import { figureOf } from './figure.ts'
import { resumed } from './teleport.ts'
import type { Vale } from './terrain.ts'
import type { Body } from '@yaks/voxel/walker'
import type { Match, Round } from './trials.ts'

// Foes approach together in the first lesson; the second closes from both
// sides. In the rematch wolves reach you before the slower, heavier boar.
export type Foe = {
  kind: string
  x: number
  z: number
  hp: number
  dmg: number
  speed: number
  delay?: number
}
let wolf = (x: number, z: number, hp = 26, delay = 0, dmg = 4): Foe => ({
  kind: 'beast:wolf',
  x,
  z,
  hp,
  dmg,
  speed: 3.3,
  delay,
})
let packs: Record<Round, Foe[]> = {
  first: [wolf(-0.85, 5), wolf(0.85, 5.8)],
  borrow: [wolf(-0.6, 5, 30), wolf(-3.5, -4, 30, 500), wolf(3.5, -4, 30, 850)],
  rematch: [
    wolf(-1.4, 5.6, 41, 0, 6),
    wolf(4.5, -5, 41, 750, 6),
    wolf(-4.8, -4, 41, 1400, 6),
    { kind: 'beast:boar', x: 1.5, z: 7, hp: 62, dmg: 9, speed: 2.5 },
  ],
}

let place = (x: number, z: number, yaw: number, f: Foe): Foe => ({
  ...f,
  x: x + f.x * Math.cos(yaw) + f.z * Math.sin(yaw),
  z: z - f.x * Math.sin(yaw) + f.z * Math.cos(yaw),
})

// Metres behind the hero, out to where the camera starts (main.ts): a house
// there would stand between the two.
let BEHIND = [2, 4, 6, 8, 10]

/** Find walkable ground for both flanks, not just the hero's feet, and open
 * ground behind for the camera where there is any. */
export let arena = (
  v: Vale,
  at: Body,
  { round }: Match,
): { start: Body; foes: Foe[] } | null => {
  let pack = packs[round]
  if (
    pack.some((f) => {
      let id = beastId(f.kind)
      return !id || !BEASTS[id]?.combat || !figureOf(id)
    })
  ) return null
  let walledIn: { start: Body; foes: Foe[] } | null = null
  for (let r of [19, 26, 13, 0, 34]) {
    for (let n = 0; n < 16; n++) {
      let yaw = n * Math.PI / 8
      let start = resumed(v, {
        x: at.x + r * Math.sin(yaw),
        z: at.z + r * Math.cos(yaw),
        yaw,
      })
      if (!start) continue
      let foes = pack.map((f) => place(start.x, start.z, yaw, f))
      let room = [-5, 5].every((x) =>
        [-6, 6].every((z) =>
          clear(v, start, place(start.x, start.z, yaw, wolf(x, z)))
        )
      )
      if (!room || !foes.every((f) => clear(v, start, f))) continue
      let housed = BEHIND.some((back) => {
        let { x, z } = place(start.x, start.z, yaw, wolf(0, -back))
        return v.buildings(x, z, 1.5).length > 0
      })
      if (!housed) return { start, foes }
      walledIn ??= { start, foes }
    }
  }
  return walledIn
}
