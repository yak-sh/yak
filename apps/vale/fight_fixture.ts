// Heroes and creatures on flat ground, and a page for each hero: what a move
// does, played through the real game over rows both pages share.
import { hashOf, stream } from '@yaks/game'
import { useBeasts, useDens } from './beasts.ts'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { useFigures } from './figure.ts'
import { rows as figures } from './figures_fixture.ts'
import type { Intent } from './input.ts'
import { memos } from './memos.ts'
import type { Pair } from './moves.ts'
import type { Bundle, Net } from './net.ts'
import { type Event, type Frame, game } from './play.ts'
import { flat, type Wall } from './terrain.ts'

export let still: Intent = {
  move: [0, 0],
  turn: 0,
  faceMove: false,
  jump: false,
  strike: false,
  ability: 0,
  dodge: false,
  talk: false,
  gather: false,
  drink: false,
  snap: false,
  mic: false,
  orbit: [0, 0],
  look: false,
  zoom: 0,
}

export let KIND = 'recipe-beast'
export let install = (over = {}) => {
  // A herd follows the fish a land was found to have. An earlier test file may
  // have looked, and its deer would walk into these fights.
  memos.forage.drop()
  seedDesigns()
  // Only the creatures a test places: no dens, and no fishing grounds another
  // file worked out, which would bring a herd (herd.ts) into the fight.
  useDens([])
  memos.forage.drop()
  useBeasts([...beasts, {
    entity: { eid: KIND },
    beast_design: { name: 'Post' },
    combat: {
      lvl: 1,
      hp: 5000,
      dmg: 3,
      speed: 2,
      reach: 1,
      aggro: 0,
      xp: 1,
      ...over,
    },
  }])
  useFigures([...figures, {
    entity: { eid: 'recipe-figure' },
    figure: { ...figures[0].figure, of: KIND },
  }])
}

/** What each hero holds by slot, their other rows (skills, a chosen pair), and
 * the creatures' level. */
type Hold = {
  gear?: Record<string, string>
  rows?: Bundle[]
  lvl?: number
  /** the falls kept in some chunks, however far off */
  fallsIn?: (chunks: number[]) => Bundle[]
}

export type Spots = Record<string, [number, number]>

export let open = flat(5)

/** Heroes and creatures by place, on flat ground; a page for each hero. */
export let world = (
  heroes: Spots,
  foes: Spots,
  walls: Wall[] = [],
  {
    gear = { main: 'sword1', off: 'shield1' },
    rows: held = [],
    lvl = 1,
    fallsIn = () => [],
  }: Hold = {},
) => {
  let now = 100_000
  let put = (eid: string, [x, z]: [number, number], more = {}): Bundle => ({
    entity: { eid },
    position: { level: 'mossvale', x, y: 5, z, at: now },
    motion: { yaw: 0, gait: 'idle', vy: 0, vx: 0, vz: 0 },
    ...more,
  })
  let rows = new Map<string, Bundle>([
    ...Object.entries(heroes).map(([eid, at]): [string, Bundle] => [
      eid,
      put(eid, at, { player: {} }),
    ]),
    ...Object.entries(foes).map(([eid, at]): [string, Bundle] => [
      eid,
      put(eid, at),
    ]),
  ])
  let spawned = Object.entries(foes).map(([eid, [x, z]]): Bundle => ({
    entity: { eid },
    spawned: { beast: KIND, lvl, x, z, roam: 0 },
    place: { level: 'mossvale' },
  }))
  let v = walls.length ? flat(5, walls) : open
  let pages = Object.fromEntries(
    Object.keys(heroes).map((hero) => {
      let net = {
        hero,
        client: {
          ent: (eid: string) => rows.get(eid),
          watch: () => ({ value: [] }),
        },
        now: () => now,
        mine: (c: string) =>
          c == 'item'
            ? Object.values(gear).map((kind) => ({
              entity: { eid: kind },
              item: { player: hero, kind, n: 1, at: 1 },
            }))
            : c == 'equip'
            ? Object.entries(gear).map(([slot, item]) => ({
              entity: { eid: slot },
              equip: { player: hero, slot, item, at: 2 },
            }))
            : held.filter((b) => c in b),
        who: (eid: string) => ({ name: eid, tint: '', hair: '', skin: '' }),
        falls: () => [],
        fallsIn,
        spawned: () => spawned,
        spawnFailures: () => [],
        follow: () => {},
        players: () => Object.keys(heroes).map((eid) => rows.get(eid)!),
        settled: () => false,
        keep: () => {},
        tick: () => {},
        // Sent as the wire sends it, so no page shares another's objects.
        move: (bundles: Bundle[]) => {
          for (let b of structuredClone(bundles)) {
            rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
          }
        },
      } as unknown as Net
      // The same rolls every run, so a fight ends the same way each time.
      return [hero, game(net, undefined, undefined, stream(hashOf(hero)))]
    }),
  )
  let step = (who: string, act: Partial<Intent> = {}, dt = 0): Frame =>
    pages[who].frame(v, { ...still, ...act }, 0, dt)!
  return {
    rows,
    step,
    /** Open a hero's page as a draft's visit does. */
    spare: (who: string) => pages[who].spare(),
    fight: (who: string) => comp(rows.get(who), 'fight'),
    at: (eid: string) => {
      let { x, z } = comp(rows.get(eid), 'position') as { x: number; z: number }
      return [x, z]
    },
    set: (eid: string, more: Record<string, unknown>) =>
      rows.set(eid, { ...rows.get(eid)!, ...more } as Bundle),
    wait: (ms: number) => now += ms,
    now: () => now,
    /** Play on in short frames, gathering what `who` saw happen. */
    run: (who: string, ms: number, act: Partial<Intent> = {}): Event[] => {
      let seen: Event[] = []
      for (let t = 0; t < ms; t += 50) {
        seen.push(...step(who, t ? {} : act, 0.05).events)
        now += 50
      }
      return seen
    },
  }
}

let row = (eid: string, more: Record<string, unknown>) =>
  ({ entity: { eid }, ...more }) as Bundle

/** Level 5 heroes with a plain `family` weapon, and `off` or nothing in the
 * other hand, facing +z, who know `skills` and chose `pair`, among creatures
 * of level `lvl`. */
export let wielding = (family: string, off = '') =>
(
  foes: Spots,
  skills: string[] = [],
  pair?: Pair,
  lvl = 1,
  heroes: Spots = { a: [70, 70] },
) =>
  world(heroes, foes, [], {
    gear: { main: `${family}1`, ...off && { off } },
    lvl,
    rows: [
      row('xp', { journal: { quest: 'past', step: 'done', at: 1, xp: 3000 } }),
      ...skills.map((skill, at) => row(skill, { learned: { skill, at } })),
      ...pair
        ? [row('pair', {
          loadout: { weapon: family, first: pair[0], second: pair[1], at: 1 },
        })]
        : [],
    ],
  })

/** Creatures that fight as a Grey wolf does. */
export let installWolves = () => {
  let wolf = (beasts as Bundle[]).find((r) =>
    comp(r, 'beast_design').name == 'Grey wolf'
  )!
  install(comp(wolf, 'combat'))
}
/** Where three of them start, for a hero at [70, 70]. */
export let PACK: Spots = { f: [70, 78], g: [76, 77], h: [64, 77] }

type Mobs = Frame['mobs']

/** Hero `a` fights until every one of `foes` was seen to go down, or a minute
 * passes: a creature merely out of sight is not a win. `play` picks a move,
 * knowing whether a bite is `due` and which creatures are `up`; with none
 * picked, the hero rolls from a bite, or else turns to the nearest, closes and
 * strikes. Answers the share of health left, 0 for a loss. */
export let duel = (
  w: ReturnType<typeof world>,
  play: (f: Frame, due: boolean, up: Mobs) => number,
  { foes = 3, roll = true } = {},
): number => {
  let f = w.step('a'), felled = new Set<string>()
  for (let t = 0; t < 60_000 && !f.down && felled.size < foes; t += 50) {
    let up = f.mobs.filter((m) => !m.down), [x, z] = w.at('a')
    let due = up.some((m) => {
      let ms = Number(comp(w.rows.get(m.eid), 'hunt').bite ?? 0) - w.now()
      return m.near < 3.5 && ms > 0 && ms <= 400
    })
    let ability = play(f, due, up)
    let act: Partial<Intent> = ability ? { ability } : { strike: true }
    // Up the screen is -z.
    if (!ability && due && roll) {
      // Away from them all, the nearest most.
      let dx = 0, dz = 0
      for (let m of up) {
        dx += (x - m.body.x) / m.near ** 2
        dz += (z - m.body.z) / m.near ** 2
      }
      let far = Math.hypot(dx, dz) || 1
      act = { move: [dx / far, -dz / far], faceMove: true, dodge: true }
    } else if (!ability && up.length) {
      let m = up.reduce((a, b) => b.near < a.near ? b : a)
      let dx = m.body.x - x, dz = m.body.z - z, d = Math.hypot(dx, dz) || 1
      let yaw = Number(comp(w.rows.get('a'), 'motion').yaw)
      let ahead = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d
      if (d > 2.2 || ahead < 0.88) {
        act = { strike: true, move: [dx / d, -dz / d], faceMove: true }
      }
    }
    f = w.step('a', act, 0.05)
    w.wait(50)
    for (let m of f.mobs) if (m.down) felled.add(m.eid)
  }
  return !f.down && felled.size == foes ? f.vitals.hp / f.vitals.max : 0
}

export let hits = (events: Event[], eid?: string) =>
  events.filter((e) => e.type == 'hit' && (!eid || e.eid == eid))
export let said = (events: Event[]) =>
  events.flatMap((e) => e.type == 'say' ? [e.text] : [])
