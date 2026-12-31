import { type Client, client } from '@yaks/client'
import { beastId } from './beasts.ts'
import { kitOf, type Worn } from './gear.ts'
import type { Home } from './homes.ts'
import type { Intent } from './input.ts'
import { type Frame, game, type Sheet } from './play.ts'
import { HOME } from './levels.ts'
import { maxHp, need } from './rules.ts'
import { skilled } from './skills.ts'
import { arena, type Foe } from './trial-arena.ts'
import { available, type Match, NO_TRIALS, rematchOf, won } from './trials.ts'
import type { Vale } from './terrain.ts'

let level = 1

let loan = ({ trial, round }: Match, name: string): Sheet => {
  let worn: Worn = {
    main: { eid: crypto.randomUUID(), kind: trial.weapon, n: 1, lvl: 1 },
  }
  let learned = round == 'first' ? [] : [trial.skill]
  let hp = maxHp(level)
  let kit = skilled(kitOf(worn), learned, hp)
  return {
    name,
    worn,
    learned,
    kit,
    max: hp + kit.hp,
    lvl: level,
    xp: need(level),
    bag: [],
    firsts: [],
    abilities: [...trial.pair, ''],
    loadouts: [],
    points: 0,
    quests: [],
    unpinned: new Set(),
  }
}

let homeOf = (f: Foe, seed: number): Home => ({
  eid: crypto.randomUUID(),
  beast: beastId(f.kind)!,
  home: [f.x, f.z],
  roam: 0,
  level: HOME,
  lvl: level,
  seed,
  spawned: true,
})

export let admitted = (m: Match, f: Frame): boolean => {
  if (
    !f.rack || f.down || f.mobs.some((m) => m.aim && !m.down) ||
    !available(m.trial)
  ) return false
  let wins = f.sheet.trials ?? NO_TRIALS
  return m.round == 'first' ||
    (m.round == 'borrow'
      ? won(wins, m.trial, 'first')
      : !!rematchOf(wins, m.trial))
}

export type Result = 'clear' | 'missed' | 'faint' | 'left'
export type Outcome = { match: Match; result: Result }

/** Run the actual combat rules with a loan and a graph with no wire or vault.
 * Nothing from this graph can be saved on, or relayed as, the real hero. */
export let practice = (
  vocab: Client['vocab'],
  now: () => number,
  v: Vale,
  f: Frame,
  match: Match,
) => {
  if (!admitted(match, f)) return null
  let field = arena(v, f.body, match)
  if (!field) return null
  let { start, foes } = field
  let hero = crypto.randomUUID()
  let c = client(vocab, [], { vault: false, wireVault: false })
  let began = now()
  let homes = foes.map(homeOf)
  let beasts = new Map(homes.map((h, i) => {
    let { hp, dmg, speed } = foes[i]
    return [h.eid, { hp, dmg, speed, aggro: 22 }]
  }))
  c.mutate([{
    entity: { eid: hero },
    position: { x: start.x, y: start.y, z: start.z, level: f.level, at: began },
    motion: { yaw: start.yaw, gait: 'idle', vx: 0, vz: 0, vy: 0 },
  }])
  let none = () => []
  let g = game(
    {
      hero,
      client: c,
      now,
      move: (bs) => void c.mutate(bs),
      keep: () => {},
      who: () => null,
      settled: () => false,
      follow: () => {},
      mine: none,
      falls: none,
      players: none,
      spawned: none,
      spawnFailures: none,
    },
    undefined,
    {
      sheet: loan(match, f.sheet.name),
      homes: (at) => homes.filter((_, i) => at >= began + (foes[i].delay ?? 0)),
      beasts,
      roll: () => 0.45,
    },
  )
  let shown = false
  let result: Result | null = null
  let taught = false
  let ended: number | undefined
  let last: Frame | undefined
  let aim = (frame: Frame) =>
    frame.mobs.some((m) =>
      m.aim && !m.down && m.bite >= 0 && m.bite < 0.4 && m.near <= m.reach
    )
  return {
    match,
    hero,
    start,

    get result(): Result | null {
      return result
    },
    get taught(): boolean {
      return taught
    },
    get ended(): number | undefined {
      return ended
    },
    close: c.close,
    frame: (intent: Intent, look: number, dt: number): Frame => {
      if (result && last) return { ...last, events: [], now: now() }
      let frame = last = g.frame(v, intent, look, dt, 0)!
      let hits = frame.events.flatMap((e) =>
        e.type == 'hit' && e.by == match.trial.pair[1] &&
          (match.trial.id != 'hammer' || e.counter)
          ? [e.eid]
          : []
      )
      taught ||= new Set(hits).size >= (match.round == 'first' ? 1 : 2)
      if (
        !shown && match.round == 'first' && match.trial.id == 'hammer' &&
        aim(frame)
      ) {
        shown = true
        frame.events.push({
          type: 'say',
          text: 'Brace now. After the block, ring Bell.',
        })
      }
      if (frame.down) result = 'faint'
      else if (
        Math.hypot(frame.body.x - start.x, frame.body.z - start.z) > 23
      ) result = 'left'
      else if (
        frame.mobs.length == foes.length && frame.mobs.every((m) => m.down)
      ) {
        result = taught || match.round == 'rematch' ? 'clear' : 'missed'
      }
      if (result) ended = frame.now
      return frame
    },
  }
}
