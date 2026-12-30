// Heroes and creatures on flat ground, and a page for each hero: what a move
// does, played through the real game over rows both pages share.
import { useBeasts, useDens } from './beasts.ts'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { useFigures } from './figure.ts'
import { rows as figures } from './figures_fixture.ts'
import type { Intent } from './input.ts'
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
  seedDesigns()
  useDens([])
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
type Hold = { gear?: Record<string, string>; rows?: Bundle[]; lvl?: number }

export type Spots = Record<string, [number, number]>

export let open = flat(5)

/** Heroes and creatures by place, on flat ground; a page for each hero. */
export let world = (
  heroes: Spots,
  foes: Spots,
  walls: Wall[] = [],
  { gear = { main: 'sword1', off: 'shield1' }, rows: held = [], lvl = 1 }:
    Hold = {},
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
      return [hero, game(net)]
    }),
  )
  let step = (who: string, act: Partial<Intent> = {}, dt = 0): Frame =>
    pages[who].frame(v, { ...still, ...act }, 0, dt)!
  return {
    rows,
    step,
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

export let hits = (events: Event[], eid?: string) =>
  events.filter((e) => e.type == 'hit' && (!eid || e.eid == eid))
export let said = (events: Event[]) =>
  events.flatMap((e) => e.type == 'say' ? [e.text] : [])
