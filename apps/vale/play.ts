// A frame of the game. The page's graph holds what is true: where each player
// and creature is and how it moves (`position`, `motion`), how each player
// fares (`vitals`, `fight`), whom each creature hunts (`hunt`), and the rows of
// what everyone has done. This reads it, decides what happens next, and hands
// back the frame's changes as one list for one `mutate`, with what happened,
// for the eyes and ears (`Event`).
//
// Who decides what:
//   - A player's own page moves them, swings their weapon or looses its
//     shots, does their abilities (abilities.ts), rolls them clear, takes
//     the bites aimed at them through their armour, and says how they fare
//     and what they wear (`gear`). A page moves what it moves every frame
//     and writes where it is whenever that changed; the peers hear it ten
//     times a second at most (`pace` in vocab.json). It says when, to the
//     second (`BEAT`), so a page that plays says so once a second even
//     standing still, and the others can tell it from one that sleeps.
//   - A bite is said before it lands (`hunt.bite` is when), and the creature
//     winds up for it meanwhile. The bitten player's page decides it when it
//     lands: rolled through, blocked, stepped clear, or taken.
//   - One page moves each creature: of the players near its home whose pages
//     play, the one whose eid sorts first. When that page goes quiet (its tab
//     hidden, or frozen), the next one takes the creature from where it was
//     last said to be. Its position and hunt are relayed from there, and
//     every other page draws what it hears. A creature nobody is near, or
//     that is only wandering, has no position: its wandering says where it
//     is (sim.ts `rest`), the same on every page.
//   - A creature's health is its most, less what the fights say was dealt it
//     in this life (rules.ts `hpOf`), and one that a fight says is held
//     neither moves nor bites (`heldOf`). A fall is a `slain` row, one per
//     player who helped, and the loot it leaves is each player's own.
import { type Body, stepPush, stride, turn, walk } from '@yaks/voxel/walker'
import { nearby } from './interact.ts'
import { landing as castLanding, type Point } from '@yaks/stage/aim'
import {
  ABILITIES,
  type Ability,
  again,
  BLEEDS,
  familyOf,
  WARD,
  type Went,
} from './abilities.ts'
import {
  type AnchorKind,
  effect,
  type Help,
  helps,
  type When,
} from './ability-effects.ts'
import { type Aid, aids, HEARD, type Move, moves } from './sent.ts'
import {
  applied,
  carries,
  elapsed,
  factor,
  lasting,
  refreshed,
  type Status,
} from './status.ts'
import {
  anchored,
  countered,
  crossed,
  dashed,
  following,
  type Guard,
  guarded,
  lureOf,
  pulled,
  pulse,
  received,
  reclaimed,
  slid,
  spent as redeemed,
  type Token,
  within,
} from '@yaks/game'
import {
  type Anchor,
  anchors,
  type Area,
  areas,
  planted,
  type Raised,
  raised,
  TETHER,
} from './areas.ts'
import { type Slot, SLOTS } from './arms.ts'
import { sizeOf } from './figure.ts'
import { fighter, foeOf } from './danger.ts'
import type { Combat } from './beasts.ts'
import type { Home } from './homes.ts'
import { cleared, type Trials } from './trials.ts'
import { heed } from './gaze.ts'
import {
  canWear,
  firsts,
  type Hand,
  handOf,
  type Kit,
  kitOf,
  rack,
  twins,
  type Worn,
  wornOf,
} from './gear.ts'
import { herding, type Said } from './herd.ts'
import { homesNear, homesOf } from './homes.ts'
import { nearReeds, REEDMARSH } from './reed-lamps.ts'
import {
  animalsNear,
  litOn,
  litWaysNear,
  type On,
  packChunks,
} from './trails.ts'
import { reedClear, reedPack } from './rules.ts'
import { formingNear, lendFigures, spawnedNear } from './spawn.ts'
import { publish, pulses, replay, shotSource } from './combat.ts'
import type { Intent } from './input.ts'
import { ITEMS } from './items.ts'
import { HOME, type Spot } from './levels.ts'
import { comp, num, str } from './bundle.ts'
import type { Bundle, Net } from './net.ts'
import { GIVERS, type Quest, QUESTS, questXp } from './quests.ts'
import {
  biteOf,
  blow,
  blowOf,
  type Dealing,
  type Dealt,
  entriesOf,
  fallOf,
  type Held,
  heldOf,
  hpOf,
  hunter,
  killsOf,
  levelOf,
  lootOf,
  maxHp,
  questsOf,
  type Standing,
  unpinnedOf,
  worth,
  xpOf,
} from './rules.ts'
import { itemLevel, type Rarity, rarityOf } from './rarity.ts'
import { destination } from './fires.ts'
import type { Place } from './place.ts'
import {
  clear,
  footing,
  inVillage,
  prowl,
  rest,
  sheltered,
  striding,
} from './sim.ts'
import { barred, bound, type Loadout, movesOf, paired } from './moves.ts'
import { canLearn, formOf, learnedOf, pointsOf, skilled } from './skills.ts'
import { arrivals, ownerOf, shotFlight } from '@yaks/game'
import {
  aimFor,
  aimOf,
  aims,
  LAND,
  landOf,
  takenBy,
  wireOf,
  zonesOf,
} from './strike.ts'
import { regionOf, spotOf } from './regions.ts'
import { destinationOf, nextTeleport, resumed } from './teleport.ts'
import { placeOf } from './area.ts'
import { upgradesOf } from './upgrade.ts'
import { groundAt, hearthNear, hearthOf, type Vale } from './terrain.ts'
import { arriveOf } from './ways.ts'

export type Vec3 = [number, number, number]

export type Event =
  | {
    type: 'hit'
    eid: string
    beast: string
    at: Vec3
    dmg: number
    great: boolean
    by?: string
    counter?: true
  }
  | { type: 'struck'; eid: string; at: Vec3; dmg: number }
  | { type: 'whiff'; family: string }
  | { type: 'roll'; at: Vec3 }
  | { type: 'dodge'; at: Vec3 }
  | { type: 'hurt'; dmg: number; at: Vec3 }
  | { type: 'fall'; eid: string; beast: string; at: Vec3 }
  /** a thing picked up: its kind, how many, and a piece's row and rarity */
  | {
    type: 'loot'
    item: string
    n: number
    at: Vec3
    piece: string
    rarity?: Rarity
  }
  /** a piece finer than common falls to the ground, at `at` */
  | { type: 'spoil'; rarity: Rarity; at: Vec3 }
  | { type: 'xp'; n: number; at: Vec3 }
  | { type: 'level'; lvl: number }
  | { type: 'heal'; n: number; at: Vec3 }
  | { type: 'faint' }
  | { type: 'rise' }
  | { type: 'travel'; to: string }
  | { type: 'say'; text: string }
  /** a thing put on for a slot never chosen for: its kind, row and rarity */
  | { type: 'wear'; item: string; piece: string; rarity?: Rarity }
  /** someone did an ability: `at` their feet, facing `yaw` */
  | {
    type: 'ability'
    id: string
    by: string
    at: Vec3
    from?: Vec3
    /** where a dash or a run back that is under way will stop */
    to?: Vec3
    yaw: number
  }
  /** an ability of mine lands over `r` metres about `at`, in `ms` */
  | { type: 'burst'; id: string; at: Vec3; r: number; ms: number }
  | { type: 'held'; at: Vec3 }
  | { type: 'block'; at: Vec3 }
  | { type: 'ward'; n: number; at: Vec3 }
  | {
    type: 'shot'
    kind: 'arrow' | 'bolt'
    flame?: boolean
    ability?: string
    from: Vec3
    to: Vec3
    /** how long it flies, in ms */
    ms: number
  }

/** Where one player stands with the vale: what they have earned, carry and
 * wear, the skills they chose, and how they fight with all of it. */
export type Sheet = {
  name: string
  xp: number
  lvl: number
  /** the most health they can have: their level's, and their gear's */
  max: number
  bag: Held[]
  worn: Worn
  kit: Kit
  /** what to put on in the slots they never chose for (gear.ts `firsts`) */
  firsts: { slot: Slot; item: string }[]
  /** the abilities on the bar's three slots, by id, or empty */
  abilities: string[]
  /** the skills they know, in the order learned (skills.ts), and the points
   * they have still to spend */
  learned: string[]
  /** the main moves they chose, for each weapon (moves.ts) */
  loadouts: Loadout[]
  points: number
  trials?: Trials
  quests: Standing[]
  /** the quests and deals they unpinned, by id (journal.ts) */
  unpinned: Set<string>
}

export type Vitals = { hp: number; max: number; lvl: number }

/** A creature as this frame sees it. */
export type Mob = {
  eid: string
  /** the creature it is (beasts.ts) */
  beast: string
  /** the level it fights at (danger.ts `fighter`) */
  lvl: number
  home: [number, number]
  body: Body
  hp: number
  most: number
  down: boolean
  /** when it went down, in ms */
  since: number
  /** a blow landed on it this recently, in ms since */
  hurt: number
  /** how far through a bite, 0 to 1, landing at 0.4, or -1 */
  bite: number
  /** its bite is aimed at me */
  aim: boolean
  /** how near, middle to middle, its bite takes whoever is there */
  reach: number
  near: number
  /** held still by someone's blow: it neither moves nor bites */
  held: boolean
  statuses: Status[]
  owner: string
  /** seconds from a fall until it is up again; never, without */
  respawn?: number
}

/** A creature within sight whose kind is still being invented (spawn.ts). */
export type Shaping = { eid: string; name: string; body: Body; near: number }

/** Another player within sight, as this frame sees them. */
export type Other = {
  statuses: Status[]
  eid: string
  name: string
  look: { tint: string; hair: string; skin: string }
  body: Body & { vx: number; vz: number; at: number }
  vitals: Vitals
  /** what they wear, the kind in each slot, as they say */
  gear: Record<string, string>
  /** the creature they are fighting */
  foe: string
  swing: number
  /** how far through a dodge, 0 to 1, or -1 */
  roll: number
}

export type Drop = {
  eid: string
  kind: string
  n: number
  /** a piece of gear's rarity, to show it lying there */
  rarity?: Rarity
  x: number
  y: number
  z: number
  at: number
}

/** Someone who gives quests, where they stand, and what they have for me:
 * a quest to offer (`!`), one to hand in (`?`), or nothing. */
export type Giver = {
  id: string
  name: string
  x: number
  y: number
  z: number
  greets: string
  look: { tint: string; hair: string; skin: string }
  build?: 'child'
  staff: boolean
  next: Standing | null
  mark: '' | '!' | '?'
  near: number
  /** the way they walk, or null while they stand */
  walk: number | null
  /** the hero they look at, the nearest from any page, and whether near
   * enough to talk (gaze.ts) */
  heed: { x: number; z: number; talk: boolean } | null
}

export type Frame = {
  reedLamps?: boolean
  /** the circuits' ways near the hero that are lit, by id (trails.ts) */
  lit?: ReadonlySet<string>
  /** the level whose region the hero is in */
  level: string
  body: Body
  /** Mouse terrain point for the hero's gaze when no creature is held. */
  point?: Point
  friendly?: string
  vitals: Vitals
  down: boolean
  /** an admin request placed this hero during this frame */
  teleported: string | null
  sheet: Sheet
  mobs: Mob[]
  forming: Shaping[]
  others: Other[]
  drops: Drop[]
  givers: Giver[]
  /** the giver close enough to talk to */
  talk: Giver | null
  /** the nearest hero close enough to speak with */
  peer: Other | null
  /** the creature being fought, if one */
  foe: Mob | null
  /** what my next blow or ability would take (strike.ts `aimOf`), which the
   * mark shows */
  aim: Mob | null
  /** by a village's fire, where its rack of plain arms stands */
  rack: boolean
  /** how far through a blow or an ability, 0 to 1, or -1 */
  swing: number
  /** the hand it is struck with (gear.ts `handOf`) */
  hand: Hand
  /** the ability being done, or empty */
  doing: string
  /** how long until each ability on the bar can be done again, in ms */
  cool: Record<string, number>
  /** bites are turned aside */
  guard: boolean
  /** how much of a ward is left, 0 to 1 */
  ward: number
  statuses: Status[]
  areas: Area[]
  /** what I and the heroes in sight have left standing */
  anchors: Anchor[]
  /** the guards up now, mine and theirs, by the hero holding each */
  guards: (Raised & { eid: string })[]
  /** how far through a dodge, 0 to 1, or -1 */
  roll: number
  events: Event[]
  /** the store's time, in ms */
  now: number
}

let SPEED = 5.6
// A strike asked for this soon before the weapon is free is struck once it
// is.
let EARLY = 250
// A dodge: a roll this long and this fast, untouchable all through it, and
// ready again this long after it began.
let ROLL = 380
let ROLL_SPEED = 9.5
let ROLL_AGAIN = 800
// A creature bites at most this often, and winds up this long before the bite
// lands.
let BITE = 1500
let WINDUP = 600
// How far past its reach a creature's bite still takes someone: it lunges.
let LUNGE = 0.6
// A blow this soon after rolling through a bite, or blocking one, is always
// a great one.
let RIPOSTE = 1200
// How long a legendary's rally takes to come back, in ms.
let RALLY = 60_000
/** Shot speed in metres per second, chosen by Mossvale's weapons. */
let FLIGHT = { arrow: 30, bolt: 18 }

// The blows of an ability that lands more than once land this far apart. A
// boss is held a third as long. (How long a ward lasts and how many times a
// bleed lands are the abilities', abilities.ts.)
let HITS = 130
let BOSS_HELD = 1 / 3
// A lunge covers its ground this fast, in metres a second.
let DASH = 24
// What a fight says of a creature is kept this long after it falls, so every
// page has the fall's row before its health comes back.
let KEPT = 15_000
// The lands share one set of coordinates, so an anchor left in one is still
// in reach across a border (areas.ts `TETHER`).
let WORLD = 'vale'
// How near an `ally` ability finds one when its row does not say.
let BESIDE = 8
let DOWN = 5000
let LEASH = 26
let PICK = 1.3
let PULL = 3.8
let DROP_LIFE = 120_000
let TALK = 3.6
// How near its home a player must be for a creature to be moved at all.
let ACTIVE = 45
// How far off the others, the creatures and the people who give quests are
// seen, in metres: as far as the fog shows much of them.
let SIGHT = 90
// A page that plays says where its hero is at least this often, in ms, and
// one that has said nothing for this long sleeps.
let BEAT = 1000
let ASLEEP = 3500

let round = (v: number, k = 1000) => Math.round(v * k) / k
let dist = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z)

type Where = { level: string; x: number; y: number; z: number; at: number }
let where = (b: Bundle | undefined): Where | null => {
  let p = comp(b, 'position')
  return p.x == null ? null : {
    level: str(p.level),
    x: num(p.x),
    y: num(p.y),
    z: num(p.z),
    at: num(p.at),
  }
}
let motion = (b: Bundle | undefined) => {
  let m = comp(b, 'motion')
  return {
    yaw: num(m.yaw),
    gait: str(m.gait, 'idle'),
    vy: num(m.vy),
    vx: num(m.vx),
    vz: num(m.vz),
  }
}
let vitals = (b: Bundle | undefined): Vitals | null => {
  let t = comp(b, 'vitals')
  return t.hp == null
    ? null
    : { hp: num(t.hp), max: num(t.max, 1), lvl: num(t.lvl, 1) }
}
let rec = (v: unknown): Record<string, unknown> =>
  v && typeof v == 'object' ? Object.fromEntries(Object.entries(v)) : {}
// A fight's dealings, one a creature; what a peer sent that is no list says
// none.
let dealtOf = (list: unknown): Dealt[] =>
  (Array.isArray(list) ? list : []).map(rec).map((d) => ({
    foe: str(d.foe),
    life: num(d.life),
    dmg: num(d.dmg),
    held: num(d.held),
  }))
let fight = (b: Bundle | undefined) => {
  let f = comp(b, 'fight')
  return {
    foe: str(f.foe),
    dealt: dealtOf(f.dealt),
    swing: num(f.swing),
    serial: num(f.serial),
    events: pulses(f.events),
    statuses: carries(f.statuses),
    areas: areas(f.areas),
    anchors: anchors(f.anchors),
    guard: raised(f.guard),
    moves: moves(f.moves),
    aid: aids(f.aid),
    ticks: rec(f.ticks),
    level: str(f.level),
  }
}
let hunt = (b: Bundle | undefined) => {
  let h = comp(b, 'hunt')
  return { player: str(h.player), bite: num(h.bite), since: num(h.since) }
}
let bodyOf = (p: Where, m: ReturnType<typeof motion>): Body => ({
  x: p.x,
  y: p.y,
  z: p.z,
  vy: m.vy,
  yaw: m.yaw,
  speed: 0,
  gait: m.gait,
})

// A mover's components as they should be written at `now`: rounded, and said
// to the second, so a mover that has not moved writes nothing new until the
// next second.
let placed = (
  level: string,
  b: Body,
  now: number,
  vx: number,
  vz: number,
) => ({
  position: {
    level,
    x: round(b.x),
    y: round(b.y),
    z: round(b.z),
    at: Math.floor(now / BEAT) * BEAT,
  },
  motion: {
    yaw: round(b.yaw, 100),
    gait: b.gait,
    vy: round(b.vy, 100),
    vx: round(vx, 100),
    vz: round(vz, 100),
  },
})
let same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys(a).every((k) => a[k] === b[k])

/** Where a hero stands by a village's fire: the one nearest `near`, or
 * home's for a hero who has stood nowhere yet.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * import { flat, hearthOf } from './terrain.ts'
 * let v = flat(5)
 * let by = (b: { x: number; z: number }, [x, z]: number[]) =>
 *   Math.hypot(b.x - x, b.z - z) < 6
 * assert(by(arrival(v), hearthOf('mossvale')!))
 * assert(by(arrival(v, [-60, 70]), hearthOf('birchmere')!))
 * ```
 */
export let arrival = (v: Vale, near?: Spot): Body => {
  let [hx, hz] = (near && hearthNear(...near)) ?? hearthOf(HOME) ??
    arriveOf(HOME)
  let x = hx - 1.5 + Math.random() * 3, z = hz + 3.5 + Math.random() * 1.5
  return {
    x,
    y: groundAt(v, x, z),
    z,
    vy: 0,
    yaw: Math.PI,
    speed: 0,
    gait: 'idle',
  }
}

export type PlayNet =
  & Pick<
    Net,
    | 'hero'
    | 'now'
    | 'keep'
    | 'move'
    | 'mine'
    | 'who'
    | 'falls'
    | 'players'
    | 'follow'
    | 'spawned'
    | 'spawnFailures'
    | 'settled'
  >
  & Partial<Pick<Net, 'fights' | 'fallsIn'>>
  & { client: Pick<Net['client'], 'ent' | 'watch'> }

export type Practice = {
  sheet: Sheet
  homes: (now: number) => Home[]
  beasts: ReadonlyMap<string, Partial<Combat>>
  roll: () => number
}

/** The game over one store. Each frame is played round where the hero is.
 * `stand` says where a giver is at a moment, given where their home is: the
 * villagers walk (village.ts). `roll` answers each chance in [0, 1): how hard
 * a blow or a bite lands. */
export let game = (
  net: PlayNet,
  stand = (
    _id: string,
    home: [number, number],
    _now: number,
    v: Vale,
  ): [number, number, number] => [home[0], groundAt(v, ...home), home[1]],
  practice?: Practice,
  roll: () => number = practice?.roll ?? Math.random,
) => {
  let c = net.client
  let drops = c.watch('.drop', { remote: false })
  let swingAt = -1e9
  // How long the blow or ability begun at `swingAt` keeps the weapon busy,
  // the ability, if it is one, and the hand it is struck with.
  let busy = 0
  let doing = ''
  let hand: Hand = 'main'
  let struck = true
  // The creature my blow was aimed at as I swung, and what my next blow or
  // ability would take, as last worked out.
  let aimed = ''
  let castPoint: Point | undefined
  let aimWas = ''
  let chosen = ''
  let askedAt = -1e9
  // The ability asked for, by its slot, and when.
  let asked = { slot: 0, at: -1e9 }
  // When each ability can be done again.
  let ready = new Map<string, number>()
  // The guard raised, and how long a bite it turns aside leaves a counter.
  let guard: Guard & { counter: number } | null = null
  let lower = (now: number) => {
    if (guard) guard = { ...guard, until: Math.min(guard.until, now) }
  }
  let tokens: Token<'counter'>[] = []
  // The cast under way: the ability as it was when begun, so an edit to its row
  // waits for the next cast; where the hero began it and where its dash
  // stopped; and the anchors it uses.
  let cast: {
    id: string
    ability?: Ability
    from: { x: number; z: number }
    stopped: { x: number; z: number } | null
    used: Anchor[]
  } = { id: '', from: { x: 0, z: 0 }, stopped: null, used: [] }
  let ward = { left: 0, of: 1, until: -1e9 }
  // When a legendary's rally can ward me again (rarity.ts).
  let rallies = -1e9
  // A lunge under way: which way, and how far it has still to go.
  let dash: { x: number; z: number; left: number } | null = null
  let said = -1e9
  // How far each nearby player's combat events have been seen.
  let seen = new Map<string, number>()
  let rollAt = -1e9
  let rollTo = { x: 0, z: 0 }
  let riposte = -1e9
  let rolls = new Map<string, number>()
  let downAt = 0
  let hurtAt = 0
  let mend = 0
  let lvlWas = 0
  let shares = new Set<string>()
  let sinking = new Map<string, number>()
  let hpWas = new Map<string, number>()
  let hitAt = new Map<string, number>()
  let bitten = new Map<string, number>()
  let wasDown = new Set<string>()
  let last = new Map<string, Body>()
  // When the first frame played, and where a herd animal finding its way back
  // to the herd last got anywhere.
  let began = 0
  let strays = new Map<string, { x: number; z: number; at: number }>()
  // The region the hero was in last frame, to tell when they cross into
  // another.
  let was = ''
  // The saved place chosen before the first frame plays.
  let saved: Place | null = null
  let travelTo: { level: string; known: ReadonlySet<string> } | null = null
  // Where the hero stands on the first frame: at their saved position,
  // when that spot lies in the region it names and they still fit
  // there, or else by the fire of that region, or of home.
  let landing = (v: Vale): Body => {
    let s = saved
    if (!s) return arrival(v)
    return (regionOf(s.x, s.z) == s.level
      ? resumed(v, { ...s, yaw: 0 })
      : null) ??
      arrival(v, hearthOf(s.level) ?? arriveOf(s.level))
  }

  // Where a mover this page moves is (its hero, the creatures it owns),
  // written when it differs from what the graph holds.
  let sampled = new Map<string, { x: number; z: number; at: number }>()
  let say = (eid: string, level: string, body: Body, bundles: Bundle[]) => {
    let now = net.now(), prior = sampled.get(eid)
    let dt = prior ? Math.max((now - prior.at) / 1000, 1e-3) : 1
    let jump = prior && Math.hypot(body.x - prior.x, body.z - prior.z) > 10
    let vx = prior && !jump ? (body.x - prior.x) / dt : 0
    let vz = prior && !jump ? (body.z - prior.z) / dt : 0
    sampled.set(eid, { x: body.x, z: body.z, at: now })
    let p = placed(level, body, now, vx, vz), e = c.ent(eid)
    if (
      !same(p.position, comp(e, 'position')) ||
      !same(p.motion, comp(e, 'motion'))
    ) bundles.push({ entity: { eid }, ...p })
  }
  // A creature back on its wandering: nothing to say about where it is.
  let hush = (eid: string, bundles: Bundle[]) => {
    sampled.delete(eid)
    bundles.push({ entity: { eid }, position: null, motion: null, hunt: null })
  }

  // The sheet, worked out again only when one of its rows changed.
  let sheetKey: unknown[] = []
  let sheet: Sheet | null = null
  // Whether the hero stood by a village's fire in the last frame.
  let camped = false
  let spared = false
  let sheetOf = (): Sheet => {
    if (practice) return practice.sheet
    let slain = net.mine('slain'), items = net.mine('item')
    let used = net.mine('used'), journal = net.mine('journal')
    let equip = net.mine('equip'), upgraded = net.mine('upgraded')
    let learning = net.mine('learned'), respecs = net.mine('respec')
    let choices = net.mine('loadout')
    let name = net.who(net.hero ?? '')?.name ?? 'Wanderer'
    let key = [
      slain,
      items,
      used,
      journal,
      equip,
      upgraded,
      learning,
      respecs,
      choices,
      name,
      ABILITIES,
    ]
    if (sheet && key.every((k, i) => k == sheetKey[i])) return sheet
    sheetKey = key
    let kills = killsOf(slain)
    let spent = new Set(used.map((b) => str(comp(b, 'used').item)))
    let ups = upgradesOf(upgraded.map((b) => {
      let u = comp(b, 'upgraded')
      return {
        item: str(u.item),
        at: num(u.at),
        eid: b.entity.eid,
        ...u.gain != null && { gain: num(u.gain) },
      }
    }))
    let bag = items.filter((b) => !spent.has(b.entity.eid)).map((b): Held => {
      let i = comp(b, 'item')
      return {
        eid: b.entity.eid,
        kind: str(i.kind),
        n: num(i.n, 1),
        rarity: rarityOf(i.rarity),
        ...i.lvl != null && { lvl: num(i.lvl) },
        ...ups.get(b.entity.eid),
      }
    })
    let entries = entriesOf(journal)
    let rows = equip.map((b) => {
      let e = comp(b, 'equip')
      return { slot: str(e.slot), item: str(e.item), at: num(e.at) }
    })
    let xp = xpOf(kills, QUESTS, entries)
    let lvl = levelOf(xp)
    let known = learnedOf(
      learning.map((b) => {
        let l = comp(b, 'learned')
        return { skill: str(l.skill), at: num(l.at) }
      }),
      respecs.map((b) => num(comp(b, 'respec').at)),
      lvl,
    )
    let learned = known.map((k) => k.skill)
    let worn = wornOf(rows, bag, lvl, known)
    let kit = skilled(kitOf(worn), learned, maxHp(lvl))
    let loadouts = choices.map((b): Loadout => {
      let l = comp(b, 'loadout')
      return {
        weapon: str(l.weapon),
        pair: [str(l.first), str(l.second)],
        at: num(l.at),
      }
    })
    sheet = {
      name,
      xp,
      lvl,
      max: maxHp(lvl) + kit.hp,
      bag,
      worn,
      kit,
      firsts: firsts(rows, bag, lvl),
      abilities: movesOf(worn, loadouts, learned),
      learned,
      loadouts,
      points: pointsOf(lvl) - learned.length,
      trials: cleared(journal),
      quests: questsOf(QUESTS, entries, kills, bag),
      unpinned: unpinnedOf(entries),
    }
    return sheet
  }

  // Each creature's falls, from everyone's rows and mine still waiting.
  let packHomes: ReturnType<typeof homesOf> | undefined
  let pack: ReturnType<typeof reedPack> = []
  let fallsBy = (rows = net.falls()) => {
    let by = new Map<string, { at: number }[]>()
    for (let b of rows) {
      let s = comp(b, 'slain'), eid = str(s.creature)
      if (!by.has(eid)) by.set(eid, [])
      by.get(eid)!.push({ at: num(s.at) })
    }
    return by
  }

  // The ways near, looked for again as the hero walks on, and which are lit. A
  // pack may lie beyond the falls this page reads, so its own are asked for.
  let packs = { x: Infinity, z: Infinity, ways: [] as On[], chunks: [0] }
  let litNow = (x: number, z: number, now: number): Set<string> => {
    if (!(Math.hypot(x - packs.x, z - packs.z) < 8)) {
      let ways = litWaysNear(x, z, SIGHT)
      packs = { x, z, ways, chunks: packChunks(ways) }
    }
    let far = net.fallsIn?.(packs.chunks) ?? []
    if (!packs.ways.length) return new Set()
    let falls = fallsBy([...net.falls(), ...far])
    return new Set(
      packs.ways.filter((w) => litOn(w, homesOf(w.way.pack!.land), falls, now))
        .map((w) => w.id),
    )
  }

  let keepItem = (
    me: string,
    kind: string,
    n: number,
    now: number,
    rarity?: Rarity,
    level?: number,
  ) => {
    let eid = crypto.randomUUID()
    let lvl = level ?? itemLevel(eid, kind)
    net.keep({
      entity: { eid },
      item: {
        kind,
        n,
        owner: me,
        at: now,
        ...rarity && { rarity },
        ...lvl != null && { lvl },
      },
    })
    return eid
  }

  // Put on a thing I carry, in its slot, or take the slot off.
  let wear = (me: string, slot: Slot, item: string) =>
    net.keep({
      entity: { eid: crypto.randomUUID() },
      equip: { player: me, slot, item, at: net.now() },
    })

  // Blows on their way: a shot in flight, the next stab of a flurry, a
  // bleed. Each lands on its creature when it is due, and may hold it; one
  // an ability strikes says which (`by`), for what a killing blow does.
  let blows: {
    eid: string
    lands: number
    dmg: number
    great: boolean
    held: number
    by?: string
    bleed?: boolean
    counter?: true
  }[] = []

  let spend = (me: string, eid: string, now: number) =>
    net.keep({
      entity: { eid: crypto.randomUUID() },
      used: { item: eid, by: me, at: now },
    })

  return {
    trialWin: (quest: string) => {
      let me = net.hero
      if (!me || practice || sheetOf().trials?.has(quest)) return
      net.keep({
        entity: { eid: crypto.randomUUID() },
        journal: { player: me, quest, step: 'done', at: net.now(), xp: 0 },
      })
    },
    /** the hero's current sheet, for the stage before its first frame */
    sheet: sheetOf,
    /** Bring the hero back to their saved position on the first frame. */
    resume: (s: Place) => {
      saved = s
    },
    /** Nothing hurts the hero of this page: a draft's visit is for looking. */
    spare: () => {
      spared = true
    },
    /** ask to travel between village fires on the next frame */
    travel: (level: string, known: ReadonlySet<string>) => {
      travelTo = { level, known }
    },
    /** put on a thing I carry, in its slot; with no item, take it off */
    wear: (slot: Slot, item = '') => {
      let s = sheetOf()
      if (
        net.hero &&
        (!item || s?.bag.some((h) => h.eid == item && canWear(h, s.lvl)))
      ) wear(net.hero, slot, item)
    },
    /** take a plain thing from the rack by a village's fire, and wear it: a
     * second blade in the other hand, for a hero who knows how */
    take: (kind: string) => {
      let me = net.hero, s = sheet
      let slot = s && twins(kind, s.worn, s.learned) ? 'off' : ITEMS[kind]?.slot
      if (!me || !slot || !rack().includes(kind)) return
      wear(me, slot, keepItem(me, kind, 1, net.now(), undefined, 1))
    },
    /** spend a point on a skill, if one is left and it can be learned */
    learn: (skill: string) => {
      let me = net.hero, s = sheet
      if (!me || !s || !canLearn(skill, s.learned, s.lvl)) return
      net.keep({
        entity: { eid: crypto.randomUUID() },
        learned: { player: me, skill, at: net.now() },
      })
    },
    /** put a move the weapon in hand offers on the bar's slot 1 or 2, by a
     * village's fire, when the hero can fight with the pair it makes */
    choose: (slot: number, ability: string) => {
      let me = net.hero, s = sheetOf()
      if (!me || !camped) return
      let weapon = familyOf(s.worn), [a, b, off] = s.abilities
      let pair = paired([a, b], slot, ability)
      if (barred(weapon, pair, off, s.learned)) return
      net.keep({
        entity: { eid: crypto.randomUUID() },
        loadout: {
          player: me,
          weapon,
          first: pair[0],
          second: pair[1],
          at: net.now(),
        },
      })
    },
    /** forget every skill, to spend the points again: by a village's fire */
    respec: () => {
      let me = net.hero
      if (!me) return
      net.keep({
        entity: { eid: crypto.randomUUID() },
        respec: { player: me, at: net.now() },
      })
    },
    /** take up a quest */
    accept: (q: Quest) => {
      let me = net.hero
      if (!me) return
      net.keep({
        entity: { eid: crypto.randomUUID() },
        journal: { player: me, quest: q.id, step: 'taken', at: net.now() },
      })
    },
    /** pin a quest taken, so the glass tracks it, or unpin it */
    pin: (quest: string, on: boolean) => {
      let me = net.hero
      if (!me) return
      net.keep({
        entity: { eid: crypto.randomUUID() },
        journal: {
          player: me,
          quest,
          step: on ? 'pinned' : 'unpinned',
          at: net.now(),
        },
      })
    },
    /** hand a finished quest in: what it asked for goes, the gift comes */
    handIn: (q: Quest): Event[] => {
      // Pip’s slime quest is completed by the server, with its reward.
      if (q.id == 'pip-slimes') return []
      let me = net.hero, s = sheet
      if (!me || !s) return []
      let now = net.now()
      if (q.goal == 'gather') {
        let left = q.count
        for (let h of s.bag) {
          if (h.kind != q.target || left <= 0) continue
          spend(me, h.eid, now)
          left -= h.n
        }
      }
      net.keep({
        entity: { eid: crypto.randomUUID() },
        journal: {
          player: me,
          quest: q.id,
          step: 'done',
          at: now,
          xp: questXp(q),
        },
      })
      if (q.gift) keepItem(me, q.gift, 1, now)
      let giver = GIVERS.find((g) => g.id == q.giver)?.name ?? 'They'
      let gift = q.gift
        ? ` ${giver} gives you ${ITEMS[q.gift]?.name ?? q.gift}.`
        : ''
      return [{
        type: 'say',
        text: `${q.title}: done! +${questXp(q)} xp.${gift}`,
      }]
    },

    frame: (
      v: Vale,
      intent: Intent,
      look: number,
      dt: number,
      openingVillagers = Infinity,
    ): Frame | null => {
      let me = net.hero
      if (!me) return null
      let now = net.now()
      let events: Event[] = []
      let heard: Event[] = []
      let bundles: Bundle[] = []
      let s = sheetOf()
      let row = c.ent(me)
      let teleported: string | null = null
      let at = (b: { x: number; y: number; z: number }, up = 1): Vec3 => [
        b.x,
        b.y + up,
        b.z,
      ]

      // Me, as the graph has me: a hero with no place (new, or back after a
      // reload) stands where they land.
      let pos = where(row)
      let here = pos ? bodyOf(pos, motion(row)) : null
      let body = saved ? landing(v) : here ? { ...here } : landing(v)
      saved = null
      let down = here?.gait == 'down'
      if (down) body.gait = 'idle'
      let vit = vitals(row)
      let hp = vit?.max && vit.max != s.max
        ? Math.min(s.max, Math.round(vit.hp * s.max / vit.max))
        : Math.min(vit?.hp ?? s.max, s.max)
      let damage = !spared && comp(row, 'damageable').on !== false
      if (!damage) {
        hp = s.max
        down = false
      }
      let mine = fight(row)
      let fought = {
        ...mine,
        dealt: mine.dealt.map((d) => ({ ...d })),
        statuses: mine.statuses.map((s) => ({ ...s })),
        areas: mine.areas.map((a) => ({ ...a })),
        anchors: [...mine.anchors],
        moves: [...mine.moves],
        aid: [...mine.aid],
        ticks: { ...mine.ticks },
      }
      // What helps a hero, done to me: by my own ability, or sent by an ally's.
      let help = (effects: Help[], name: string, id: string) => {
        for (let e of effects) {
          if (e.kind == 'hot' || e.kind == 'buff') {
            fought.statuses.push(applied(
              e,
              me,
              0,
              name,
              now,
              blowOf(s.lvl, s.kit, s.kit.dmg),
              s.max,
              `${id}:${e.kind}`,
            ))
          } else if (e.kind == 'guard') {
            guard = {
              id,
              holder: me,
              life: 0,
              from: now,
              until: now + e.ms,
              counter: e.counter ?? 0,
            }
          } else if (e.kind == 'ward') {
            let n = Math.round(s.max * e.share)
            ward = { left: n, of: n, until: now + WARD }
          } else {
            let n = Math.min(s.max - hp, Math.round(s.max * e.share))
            hp += n
            if (n) events.push({ type: 'heal', n, at: at(body, 2) })
          }
        }
      }
      if (lvlWas && s.lvl > lvlWas) {
        events.push({ type: 'level', lvl: s.lvl })
        hp = s.max
      }
      lvlWas = s.lvl

      // The hero: up again at the fire after fainting, or moving as asked.
      if (down) {
        if (now - downAt > DOWN) {
          body = arrival(v, [body.x, body.z])
          hp = s.max
          down = false
          events.push({ type: 'rise' })
        }
      } else {
        let push = { ...stepPush(look, intent.move), jump: intent.jump }
        // A dodge rolls the way I am going, or back from where I face when I
        // am still, facing the same way throughout, and cuts short a blow or
        // an ability not yet landed.
        let len = Math.hypot(push.x, push.z)
        if (
          intent.dodge && body.gait != 'jump' && now - rollAt > ROLL_AGAIN
        ) {
          rollAt = now
          rollTo = len < 0.2
            ? { x: -Math.sin(body.yaw), z: -Math.cos(body.yaw) }
            : { x: push.x / len, z: push.z / len }
          swingAt = -1e9
          struck = true
          doing = ''
          dash = null
          lower(now)
          events.push({ type: 'roll', at: at(body, 0.2) })
        }
        if (now - rollAt < ROLL) {
          let n = walk(
            footing(v),
            body,
            { ...rollTo, jump: false },
            dt,
            ROLL_SPEED,
          )
          body = {
            ...n,
            yaw: body.yaw,
            gait: n.gait == 'jump' ? 'jump' : 'roll',
          }
        } else if (dash) {
          // A lunge: straight at what it was aimed at, facing it, until it
          // gets there or something is in the way; its blow lands then.
          let step = Math.min(dash.left, DASH * dt)
          let n = walk(
            footing(v),
            body,
            { x: dash.x, z: dash.z, jump: false },
            dt,
            step / dt,
          )
          dash.left -= step
          if (
            dash.left <= 0 || Math.hypot(n.x - body.x, n.z - body.z) < step / 2
          ) {
            dash = null
            cast.stopped = { x: n.x, z: n.z }
          }
          body = { ...n, yaw: body.yaw }
        } else {
          body = stride(
            footing(v),
            body,
            intent.move,
            look,
            dt,
            SPEED * (1 + s.kit.speed) * factor(
              [
                ...mine.statuses,
                ...(net.fights?.() ?? net.players()).filter((p) =>
                  p.entity.eid != me
                ).flatMap((p) =>
                  carries(comp(c.ent(p.entity.eid), 'fight').statuses)
                ),
              ],
              me,
              'speed',
              now,
            ),
            intent.jump,
            intent.look && !intent.turn,
            intent.faceMove,
          )
          if (
            (intent.turn || intent.orbit[0] && !intent.look) &&
            !intent.move.some(Boolean)
          ) {
            let face = look + Math.PI
            body.yaw = Math.atan2(Math.sin(face), Math.cos(face))
          }
        }
      }
      if (travelTo) {
        let to = destination(
          body.x,
          body.z,
          travelTo.known,
          travelTo.level,
        )
        travelTo = null
        if (to && !down) {
          body = arrival(v, to.at)
          fought.anchors = []
          dash = null
          busy = 0
          doing = ''
          fought.foe = ''
        }
      }
      let request = nextTeleport(
        net.mine('teleport_request'),
        me,
      )
      if (request) {
        let ask = comp(request, 'teleport_request')
        try {
          let to = destinationOf(v, { x: num(ask.x, NaN), z: num(ask.z, NaN) })
          if (to.level == ask.level) {
            let landed = resumed(v, { x: to.x, z: to.z, yaw: body.yaw })
            if (landed) {
              body = landed
              fought.anchors = []
              dash = null
              busy = 0
              doing = ''
              fought.foe = ''
              teleported = request.entity.eid
              bundles.push({ entity: { eid: teleported }, completed: {} })
            }
          }
        } catch { /* a malformed request never moves a hero */ }
      }
      let rolling = body.gait == 'roll'

      net.follow(body.x, body.z)

      // The others within sight, as relayed.
      let others: Other[] = []
      let theirs: Dealing[] = []
      let otherFights = (net.fights?.() ?? net.players()).filter((b) =>
        b.entity.eid != me
      )
        .map((b) => ({ ...fight(c.ent(b.entity.eid)), by: b.entity.eid }))
      theirs.push(
        ...otherFights.flatMap((f) => f.dealt.map((d) => ({ ...d, by: f.by }))),
      )
      let peerStatuses: Status[] = otherFights.flatMap((f) => f.statuses)
      let ground = [...fought.areas, ...otherFights.flatMap((f) => f.areas)]
      let spots = new Map<
        string,
        { x: number; z: number; prey: boolean; awake: boolean }
      >()
      spots.set(me, { x: body.x, z: body.z, prey: !down, awake: true })
      for (let b of net.players()) {
        let eid = b.entity.eid
        if (eid == me) continue
        let e = c.ent(eid)
        let p = where(e)
        if (!p || dist(p, body) > SIGHT) continue
        let m = motion(e)
        let pl = net.who(eid)
        if (!pl) continue
        let f = fight(e)
        let t = vitals(e) ?? { hp: 1, max: 1, lvl: 1 }
        if (m.gait != 'roll') rolls.delete(eid)
        else if (!rolls.has(eid)) rolls.set(eid, now)
        let rolled = rolls.has(eid) ? (now - rolls.get(eid)!) / ROLL : -1
        others.push({
          statuses: f.statuses.filter((s) => s.target == eid && s.until > now),
          eid,
          name: pl.name,
          look: { tint: pl.tint, hair: pl.hair, skin: pl.skin },
          body: { ...bodyOf(p, m), vx: m.vx, vz: m.vz, at: p.at },
          vitals: t,
          gear: Object.fromEntries(
            Object.entries(comp(e, 'gear')).map(([k, v]) => [k, str(v)]),
          ),
          foe: f.foe,
          swing: f.swing,
          roll: Math.min(1, rolled),
        })

        let next = replay(f.events, f.serial, seen.get(eid) ?? 0, now)
        seen.set(eid, next.seen)
        for (let event of next.events) {
          if (event.type === 'shot') shotSource.set(event, eid)
          heard.push(event)
        }
        spots.set(eid, {
          x: p.x,
          z: p.z,
          prey: m.gait != 'down' && now - p.at < ASLEEP,
          awake: now - p.at < ASLEEP,
        })
      }
      for (let o of others) {
        o.statuses = [...peerStatuses, ...fought.statuses]
          .filter((s) => s.target == o.eid && s.until > now)
      }
      // Help an ally sent me, taken once.
      for (let a of otherFights.flatMap((f) => f.aid)) {
        if (down || a.to != me || now >= a.until || fought.ticks[a.id]) continue
        fought.ticks[a.id] = now
        help(a.effects, a.name, a.id)
      }
      // What draws creatures: anyone's, but for a hero who fell or sleeps.
      let decoys = [
        ...fought.anchors,
        ...otherFights.filter((f) => spots.get(f.by)?.prey != false)
          .flatMap((f) => f.anchors),
      ].filter((a) => a.lure)
      // Where casts send creatures, less those some page has already done.
      let sent: Move[] = [
        ...fought.moves,
        ...otherFights.flatMap((f) => f.moves),
      ].filter((m) =>
        now >= m.at && now < m.until && !fought.ticks[m.id] &&
        !otherFights.some((f) => f.ticks[m.id])
      )
      let falls = fallsBy()
      // Everyone's dealings: the others', and mine as they stand.
      let dealing = (): Dealing[] => [
        ...theirs,
        ...fought.dealt.map((d) => ({ ...d, by: me })),
      ]
      let all = dealing()
      let statuses = [...peerStatuses, ...fought.statuses]

      // The creatures living within sight: the dens', and those spawned.
      let spawned = net.spawned()
      lendFigures(spawned)
      let hunted = (eid: string): Said => {
        let e = c.ent(eid), hu = hunt(e)
        return { since: hu.player ? hu.since : 0, at: where(e) }
      }
      let homes = practice?.homes(now) ?? [
        ...homesNear(body.x, body.z, SIGHT),
        ...spawnedNear(spawned, body.x, body.z, SIGHT),
        // Herds wait until the hero has had a moment to walk.
        ...herding(
          body.x,
          body.z,
          SIGHT,
          now,
          hunted,
          now - (began ||= now) > 4000,
        ),
        ...animalsNear(body.x, body.z, SIGHT, now, hunted),
      ]
      let forming = formingNear(
        spawned.filter((row) => !falls.has(row.entity.eid)),
        net.spawnFailures(),
        body.x,
        body.z,
        SIGHT,
      ).map(({ eid, name, home, roam, seed }): Shaping => {
        let at = rest(v, home, roam, seed, now, false)
        return { eid, name, body: at, near: dist(at, body) }
      })
      let mobs: Mob[] = []
      let beastOf = (m: Pick<Mob, 'eid' | 'beast' | 'lvl'>) => {
        let beast = fighter(m.beast, m.lvl)
        return beast && practice
          ? { ...beast, ...practice.beasts.get(m.eid) }
          : beast
      }
      for (let h of homes) {
        let beast = h.lvl
          ? beastOf({ ...h, lvl: h.lvl })
          : foeOf(h.beast, h.level)
        if (!beast) continue
        let eid = h.eid
        let e = c.ent(eid)
        let home = { x: h.home[0], z: h.home[1] }
        let shelter = !h.spawned && !h.herd
        let safe = (x: number, z: number) => shelter && sheltered(v, x, z)
        let f = fallOf(falls.get(eid) ?? [], h.respawn ?? Infinity, now)
        let life = f.fell
        let hpNow = f.down ? 0 : hpOf(eid, beast.hp, life, all)
        let wasHp = hpWas.get(eid) ?? beast.hp
        hpWas.set(eid, hpNow)
        let fallen = f.down || hpNow <= 0
        if (fallen && !sinking.has(eid)) {
          sinking.set(eid, f.down ? f.fell : now)
        }
        if (!fallen) sinking.delete(eid)
        let up = wasDown.has(eid) && !fallen
        let stuck = !fallen && heldOf(eid, life, all, now)
        if (fallen) wasDown.add(eid)
        else wasDown.delete(eid)
        let p = where(e)
        let hu = hunt(e)
        let held = p && bodyOf(p, motion(e))
        let moving = !!p && !up
        // Where it is: where I have it, or where it is said to be, or where
        // it lay down, or where its wandering has it.
        let mb = held && moving
          ? { ...held }
          : fallen && last.has(eid)
          ? last.get(eid)!
          : rest(v, h.home, h.roam, h.seed, now, shelter, h.was)
        // Who moves it: of the players near its home whose pages play, the
        // first by eid.
        let owner = ownerOf(spots, h.by ?? home, ACTIVE)
        // Peers show the individual blow from its sender's combat events.
        if (!fallen && hpNow < wasHp) hitAt.set(eid, now)
        if (owner == me && !fallen) {
          // Damage draws it first; otherwise keep its quarry until they
          // leave the home leash. The aggro radius wakes a hunt, not ends
          // one. Never hunt someone sheltered, fainted or asleep.
          let quarry = ''
          let prey = (who: string) => {
            let sp = spots.get(who)
            return sp?.prey && !safe(sp.x, sp.z) &&
              dist(sp, home) < h.roam + LEASH
          }
          let hn = hunter(eid, life, all)
          if (hn && prey(hn)) quarry = hn
          else if (hu.player && prey(hu.player)) quarry = hu.player
          else if (beast.aggro) {
            let best = beast.aggro
            for (let [w, sp] of spots) {
              if (!prey(w)) continue
              let d = dist(sp, mb)
              if (d < best) [best, quarry] = [d, w]
            }
          }
          // A decoy in sight draws one on the hunt from its quarry.
          let decoy = quarry && decoys.length
            ? lureOf(
              decoys.filter((a) =>
                dist(a, mb) <= a.lure && !safe(a.x, a.z) &&
                dist(a, home) < h.roam + LEASH
              ),
              { x: mb.x, z: mb.z, level: WORLD },
              Infinity,
              now,
              (a) => clear(v, mb, a),
            )
            : null
          let qs = decoy ?? (quarry ? spots.get(quarry) ?? null : null)
          // Struck: knocked back from whoever is nearest. Held, it stays
          // where it is.
          let knocked = false
          if (hpNow < wasHp && !stuck) {
            let from: { x: number; z: number } | null = null
            for (let sp of spots.values()) {
              if (
                dist(sp, mb) < 3 && (!from || dist(sp, mb) < dist(from, mb))
              ) from = sp
            }
            if (from) {
              let k = 0.45 / Math.max(0.3, sizeOf(h.beast))
              let dx = mb.x - from.x, dz = mb.z - from.z
              let d = Math.hypot(dx, dz) || 1
              mb = walk(
                footing(v),
                mb,
                { x: dx / d, z: dz / d, jump: false },
                dt,
                k / Math.max(dt, 1e-3),
                safe,
                false,
              )
              knocked = true
            }
          }
          // Pulled or pushed by a cast, mine or another's.
          let hauled = false
          for (let m of sent) {
            if (m.foe != eid || m.life != life) continue
            fought.ticks[m.id] = now
            mb = slid(mb, m, striding(v, true))
            knocked = hauled = true
          }
          if (stuck && (!moving || hauled)) say(eid, h.level, mb, bundles)
          if (!stuck && (quarry || moving || knocked)) {
            let next = prowl(
              v,
              mb,
              {
                ...beast,
                speed: beast.speed * factor(statuses, eid, 'speed', now, life),
              },
              h.home,
              h.roam,
              h.seed,
              now,
              dt,
              qs,
              shelter,
              h.was,
            )
            let back = rest(v, h.home, h.roam, h.seed, now, shelter, h.was)
            // A herd animal that can get no nearer its herd is let go to it.
            let lost = false
            if (h.herd) {
              let s = strays.get(eid)
              if (quarry || !s || dist(next, s) > 1) {
                strays.set(eid, { x: next.x, z: next.z, at: now })
              } else lost = now - s.at > 5000
            }
            if (!quarry && !knocked && (lost || dist(next, back) < 0.3)) {
              strays.delete(eid)
              if (p || hu.player) hush(eid, bundles)
              mb = back
            } else {
              mb = next
              say(eid, h.level, mb, bundles)
            }
          }
          // Near enough to bite: it winds up, and says when the bite lands.
          // Held, a bite it was winding up comes to nothing.
          let bite = hu.bite
          if (stuck) {
            if (hu.bite > now) bite = now - BITE
          } else if (
            qs && dist(qs, mb) <= beast.reach + 0.4 &&
            now - hu.bite > BITE - WINDUP
          ) bite = now + WINDUP
          if (quarry != hu.player || bite != hu.bite) {
            bundles.push({
              entity: { eid },
              // A herd animal keeps the ground its fight began on, whichever
              // page owns it, so the season cannot walk it off.
              hunt: quarry
                ? {
                  player: quarry,
                  bite,
                  ...h.herd && { since: hu.since || now },
                }
                : null,
            })
          }
        }
        // Up again after a fall: back to its wandering, from home.
        if (owner == me && up && (p || hu.player)) hush(eid, bundles)
        // A bite, once it lands: the one aimed at me is mine to take, unless
        // I rolled through it, blocked it, or stepped out of its reach, or it
        // was held. Rolling through one or blocking it leaves the creature
        // open. A ward takes what it can of the rest.
        let seen = bitten.get(eid) ?? Math.min(hu.bite, now)
        bitten.set(eid, seen)
        if (hu.bite > seen && hu.bite <= now) {
          bitten.set(eid, hu.bite)
          let near = dist(mb, body) <= beast.reach + LUNGE
          if (
            hu.player == me && damage && !down && hp > 0 &&
            !fallen && near && !stuck &&
            !safe(body.x, body.z)
          ) {
            if (rolling) {
              riposte = now
              events.push({ type: 'dodge', at: at(body, 2) })
              let n = Math.min(s.max - hp, s.max * (s.kit.powers.dodge ?? 0))
              if (n >= 1) {
                hp += Math.round(n)
                events.push({
                  type: 'heal',
                  n: Math.round(n),
                  at: at(body, 2),
                })
              }
            } else if (
              guard && guarded(guard, { holder: me, life: 0, at: hu.bite })
            ) {
              riposte = now
              if (guard.counter) {
                tokens = countered(
                  tokens,
                  guard,
                  { holder: me, life: 0, at: hu.bite },
                  'counter',
                  guard.counter,
                )
              }
              events.push({ type: 'block', at: at(body, 2) })
            } else {
              let dmg = biteOf(
                Math.round(beast.dmg * (0.85 + roll() * 0.3)),
                beast.lvl,
                s.lvl,
                s.kit.armour * factor(statuses, me, 'armor', now),
              ) * factor(statuses, eid, 'damage', now, life)
              dmg = Math.min(dmg, hp + (now < ward.until ? ward.left : 0))
              let soak = now < ward.until ? Math.min(ward.left, dmg) : 0
              if (soak) {
                ward.left -= soak
                dmg -= soak
                events.push({ type: 'ward', n: soak, at: at(body, 2.3) })
              }
              if (dmg) {
                hp -= dmg
                hurtAt = now
                events.push({ type: 'hurt', dmg, at: at(body, 2) })
                // A legendary bites back, and one wards me when I am low.
                let { thorns = 0, rally = 0 } = s.kit.powers
                let back = Math.round(dmg * thorns)
                if (back) {
                  blows.push({
                    eid,
                    lands: now,
                    dmg: back,
                    great: false,
                    held: 0,
                  })
                }
                if (rally && hp > 0 && hp < s.max / 3 && now > rallies) {
                  rallies = now + RALLY
                  let n = Math.round(s.max * rally)
                  ward = { left: n, of: n, until: now + WARD }
                  events.push({ type: 'ward', n, at: at(body, 2.3) })
                }
              }
            }
          }
        }
        let biting = now - hu.bite
        let bite = hu.bite && biting > -WINDUP && biting < WINDUP * 1.5
          ? (biting + WINDUP) / (WINDUP * 2.5)
          : -1
        last.set(eid, mb)
        mobs.push({
          eid,
          beast: h.beast,
          lvl: beast.lvl,
          home: h.home,
          body: mb,
          hp: hpNow,
          most: beast.hp,
          down: fallen,
          since: sinking.get(eid) ?? 0,
          hurt: now - (hitAt.get(eid) ?? -1e9),
          bite,
          aim: hu.player == me,
          reach: beast.reach + LUNGE,
          near: dist(mb, body),
          held: stuck,
          owner,
          statuses: statuses.filter((st) =>
            st.target == eid && st.life == life && st.until > now
          ),
          ...h.respawn != null && { respawn: h.respawn },
        })
      }

      // A fall I had a hand in: my row saying so, and my share of the loot.
      let fell = (m: Mob, life: number, when: number) => {
        let key = `${m.eid}:${life}`
        if (shares.has(key)) return
        shares.add(key)
        events.push({
          type: 'fall',
          eid: m.eid,
          beast: m.beast,
          at: at(m.body, 0.5),
        })
        if (practice) return
        let beast = beastOf(m)
        if (!beast) return
        net.keep({
          entity: { eid: crypto.randomUUID() },
          slain: {
            creature: m.eid,
            by: me,
            beast: m.beast,
            at: when,
            xp: beast.xp,
            lvl: beast.lvl,
          },
          place: placeOf(...m.home),
        })
        // What the kill is worth to me, at the level I am before it.
        events.push({
          type: 'xp',
          n: worth(beast.xp, beast.lvl, s.lvl),
          at: at(m.body, sizeOf(m.beast) + 1),
        })
        let find = s.kit.powers.find ?? 0
        lootOf(beast, m.eid, when, me, s.kit.family, find).forEach((l, i) => {
          let a = (i / 3) * Math.PI * 2 + roll()
          let x = m.body.x + Math.cos(a) * 0.9,
            z = m.body.z + Math.sin(a) * 0.9
          bundles.push({
            entity: { eid: crypto.randomUUID() },
            drop: {
              kind: l.kind,
              n: l.n,
              at: now,
              ...l.rarity && { rarity: l.rarity },
            },
            position: { level: regionOf(x, z), x, y: groundAt(v, x, z), z },
          })
          if (l.rarity && l.rarity != 'common') {
            events.push({
              type: 'spoil',
              rarity: l.rarity,
              at: [x, groundAt(v, x, z), z],
            })
          }
        })
      }

      // A blow landing on a creature: what I have dealt it in this life of
      // it, and, when the blow holds it, until when.
      let land = (
        m: Mob,
        dmg: number,
        great: boolean,
        held = 0,
        by = '',
        counter?: true,
      ) => {
        let beast = beastOf(m)
        if (!beast) return
        let life = fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now)
          .fell
        dmg /= factor(statuses, m.eid, 'armor', now, life)
        let d = fought.dealt.find((d) => d.foe == m.eid && d.life == life)
        if (!d) fought.dealt.push(d = { foe: m.eid, life, dmg: 0, held: 0 })
        d.dmg += dmg
        if (!down) hp = Math.min(s.max, hp + dmg * (s.kit.powers.leech ?? 0))
        m.hp = hpOf(m.eid, beast.hp, life, dealing())
        hitAt.set(m.eid, now)
        m.hurt = 0
        if (dmg > 0) {
          events.push({
            type: 'hit',
            eid: m.eid,
            beast: m.beast,
            at: at(m.body, sizeOf(m.beast) + 0.4),
            dmg,
            great,
            by,
            ...counter && { counter },
          })
        }
        if (m.hp <= 0) {
          m.down = true
          m.since = now
          sinking.set(m.eid, now)
          fell(m, life, now)
        } else if (held) {
          d.held = Math.max(d.held, now + held * (beast.boss ? BOSS_HELD : 1))
          m.held = true
          events.push({ type: 'held', at: at(m.body, sizeOf(m.beast) + 1) })
        }
      }

      // My weapon, when it is free and I am not rolling: an ability asked
      // for, when it is ready, or else a blow. I turn toward what it is aimed
      // at, and a moment in, it lands, or its shot is loosed. With a blade in
      // each hand, blows come a hand at a time (gear.ts `handOf`), each as
      // hard as its own blade; an ability lands as hard as the first's.
      let k = s.kit
      let face = (m: Mob) =>
        body.yaw = turn(
          body.yaw,
          Math.atan2(m.body.x - body.x, m.body.z - body.z),
          1.9,
        )
      let facePoint = (point: Point) =>
        body.yaw = Math.atan2(point.x - body.x, point.z - body.z)
      // Why an ability was not done, said now and then.
      let grumble = (text: string) => {
        if (now - said <= 2000) return
        said = now
        events.push({ type: 'say', text })
      }
      let lifeOf = (m: Mob) =>
        fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now).fell
      // What my moves do with an anchor of a kind, for whoever sees it stand.
      let usesOf = (mark: AnchorKind) => {
        let radius = 0, tied = false
        for (let id of s.abilities) {
          let a = formOf(id, s.learned)
          let e = a && effect(a.effects, 'reclaim')
          if (e?.mark != mark) continue
          radius = Math.max(radius, e.radius ?? 0)
          tied ||= !!e.return || a?.shape == 'path' && !e.radius
        }
        return { radius, tied }
      }
      let leave = (a: Ability, spot: { x: number; z: number }) => {
        let e = effect(a.effects, 'plant')
        if (!e) return
        let id = crypto.randomUUID()
        fought.anchors = anchored(fought.anchors, {
          id,
          owner: me,
          life: 0,
          level: WORLD,
          kind: e.mark,
          x: spot.x,
          y: body.y,
          z: spot.z,
          from: now,
          until: now + e.ms,
          lure: e.lure ?? 0,
          yaw: body.yaw,
          wire: e.wire ?? 0,
          held: e.wire ? effect(a.effects, 'stun')?.ms ?? 0 : 0,
          ...usesOf(e.mark),
        }, Math.max(e.most ?? 1, e.ends ? 2 : 1))
        return id
      }
      // My standing anchors of a kind that are near enough to use.
      let mineOf = (kind: AnchorKind) =>
        reclaimed(
          fought.anchors.filter((a) => dist(a, body) <= TETHER),
          { owner: me, life: 0, level: WORLD, kind },
          now,
        ).used
      // Whom an `ally` ability helps: the hero chosen or pointed at, or else
      // the nearest; none, for myself, when I point at my own feet.
      let friendOf = (a: Ability): Other | null => {
        let near = others.filter((o) =>
          spots.get(o.eid)?.prey &&
          dist(o.body, body) <= (a.far ?? BESIDE)
        )
        let p = intent.point
        if (
          p && !intent.friendly && dist(p, body) < 1.5 &&
          near.every((o) => dist(p, o.body) > dist(p, body))
        ) return null
        return nearby(
          near,
          p,
          intent.friendly,
          (o) => o.eid,
          (o) => o.body,
          (o) => dist(o.body, body),
        )
      }
      // How an ability's blow went: ready again at once, if its row says so
      // for how it went (abilities.ts `again`).
      let went = (id: string, how: Went) => {
        let a = formOf(id, s.learned)
        if (a && again(a, how)) ready.set(id, now)
      }
      // What my next blow or ability would take, worked out once: the mark
      // shows it, and whatever I do now is aimed at it. It looks as far as a
      // blow reaches, or an ability on the bar that is ready or under way.
      let under = now - swingAt < busy ? doing : ''
      if (intent.target != null) chosen = intent.target
      if (chosen && !mobs.some((m) => m.eid == chosen && !m.down)) chosen = ''
      let aim = down ? null : aimOf(
        mobs,
        body,
        k,
        aimWas,
        s.abilities.flatMap((id) => {
          let a = formOf(id, s.learned)
          return a && (id == under || (ready.get(id) ?? 0) <= now) ? [a] : []
        }),
        intent.point,
        chosen,
      )
      aimWas = aim?.eid ?? ''
      if (intent.strike) askedAt = now
      if (intent.ability) asked = { slot: intent.ability, at: now }
      if (
        !down && !rolling && !dash && now - swingAt > busy &&
        now - asked.at < k.pace + EARLY
      ) {
        let id = s.abilities[asked.slot - 1] ?? ''
        let a = formOf(id, s.learned)
        asked = { slot: 0, at: -1e9 }
        let target = a ? aimFor(aim, k, a) : null
        let reclaim = a && effect(a.effects, 'reclaim')
        let used = reclaim ? mineOf(reclaim.mark) : []
        if (!a || (ready.get(id) ?? 0) > now) {
          // Nothing in that slot, or not ready: the bar shows which.
        } else if (!target && aims(a) && !intent.point) {
          grumble(`${a.name}: nothing in reach.`)
        } else if (
          reclaim && !used.length && bound(a)
        ) {
          grumble(`${a.name}: no ${reclaim.mark} near.`)
        } else {
          let from = at(body)
          cast = {
            id: crypto.randomUUID(),
            ability: a,
            from: { x: body.x, z: body.z },
            stopped: null,
            used: reclaim?.carry ? [] : used,
          }
          // A ground area left with an anchor moves with it, and ends with it.
          let spent = new Set(used.map((x) => x.id))
          if (reclaim?.carry) {
            let { x, y, z } = body
            fought.anchors = fought.anchors.map((g) =>
              spent.has(g.id) ? { ...g, x, y, z } : g
            )
            fought.areas = fought.areas.map((g) =>
              spent.has(g.anchor ?? '')
                ? { ...g, x, y, z, level: regionOf(x, z) }
                : g
            )
          } else if (!reclaim?.keep) {
            fought.anchors = fought.anchors.filter((g) => !spent.has(g.id))
            fought.areas = fought.areas.filter((g) =>
              !spent.has(g.anchor ?? '')
            )
          }
          let friend = a.shape == 'ally' ? friendOf(a) : null
          swingAt = now
          busy = a.time ?? k.pace
          doing = id
          struck = false
          lower(now)
          askedAt = -1e9
          aimed = target?.eid ?? ''
          castPoint = !target && intent.point
            ? castLanding(
              body,
              intent.point,
              effect(a.effects, 'dash')?.metres ??
                k.reach + (a.shape == 'one' ? a.far ?? 0 : 0),
            )
            : undefined
          ready.set(id, now + a.cool)
          fought.swing++
          hand = handOf(k, fought.swing)
          if (target) face(target)
          else if (castPoint) facePoint(castPoint)
          // Once facing it, so that a wire is strung across its way.
          let anchor = leave(a, body)
          let dashEffect = effect(a.effects, 'dash')
          // A dash that is not at a foe: back to an anchor, to an ally, away,
          // or right through. Where it stops is settled now, short of walls.
          let guided = a.shape == 'path' || a.shape == 'ally' ||
            !!dashEffect?.away || !!reclaim?.return
          if (guided) {
            let go = striding(v)
            let newest = used.at(-1)
            let metres = dashEffect?.metres ?? 0
            let toward = target
              ? Math.atan2(target.body.x - body.x, target.body.z - body.z)
              : body.yaw
            let goal = friend
              ? pulled(body, friend.body, 1, metres, go)
              : reclaim?.return && newest
              ? slid(body, newest, go)
              : a.shape == 'ally'
              ? newest
                ? slid(body, newest, go, metres)
                : dashed({ ...body, yaw: toward }, metres, go, castPoint)
              : dashEffect?.away
              ? dashed({ ...body, yaw: toward + Math.PI }, metres, go)
              : dashEffect
              ? dashed(
                { ...body, yaw: toward },
                metres,
                go,
                target ? undefined : castPoint,
              )
              : body
            let left = dist(goal, body)
            if (left > 0.01) {
              dash = {
                x: (goal.x - body.x) / left,
                z: (goal.z - body.z) / left,
                left,
              }
              if (!dashEffect?.away) body.yaw = Math.atan2(dash.x, dash.z)
            }
          }
          if (target && dashEffect && !guided) {
            let gap = sizeOf(target.beast) * 0.5 + 0.9
            let ang = Math.atan2(
              target.body.x - body.x,
              target.body.z - body.z,
            )
            if (dashEffect.behind) {
              // Behind it, facing it, or as far behind as there is room.
              let { x, y, z } = slid(
                { x: target.body.x, y: target.body.y, z: target.body.z },
                {
                  x: target.body.x + Math.sin(ang) * gap,
                  z: target.body.z + Math.cos(ang) * gap,
                },
                striding(v),
              )
              body = { ...body, x, y, z, yaw: ang + Math.PI }
            } else {
              body.yaw = ang
              dash = {
                x: Math.sin(ang),
                z: Math.cos(ang),
                left: Math.max(0, target.near - gap),
              }
            }
          }
          if (!target && castPoint && dashEffect && !guided) {
            let ang = body.yaw
            dash = {
              x: Math.sin(ang),
              z: Math.cos(ang),
              left: Math.min(
                dashEffect.metres,
                Math.hypot(
                  castPoint.x - body.x,
                  castPoint.z - body.z,
                ),
              ),
            }
          }
          let groundEffect = effect(a.effects, 'area')
          if (groundEffect) {
            let center = a.shape == 'burst'
              ? target?.body ?? intent.point ?? body
              : body
            fought.areas.push({
              ...planted(
                groundEffect,
                me,
                regionOf(body.x, body.z),
                a.name,
                { x: center.x, y: body.y, z: center.z },
                now,
                blowOf(s.lvl, s.kit, s.kit.dmg),
                s.max,
                a.element,
              ),
              ...anchor && { anchor },
            })
          }
          if (friend) {
            let aid: Aid = {
              id: cast.id,
              to: friend.eid,
              name: a.name,
              until: now + HEARD,
              effects: a.effects.filter(helps),
            }
            if (aid.effects.length) fought.aid.push(aid)
            // A guard raised over a friend covers me too: I stand in the way.
            help(aid.effects.filter((e) => e.kind == 'guard'), a.name, cast.id)
          } else help(a.effects.filter(helps), a.name, cast.id)
          events.push({
            type: 'ability',
            id,
            by: me,
            at: at(body, 0),
            ...(dashEffect || dash) && { from },
            ...dash && {
              to: at({
                x: body.x + dash.x * dash.left,
                y: body.y,
                z: body.z + dash.z * dash.left,
              }, 0),
            },
            yaw: body.yaw,
          })
        }
      }
      if (
        !down && !rolling && !dash && now - askedAt < EARLY &&
        now - swingAt > busy
      ) {
        askedAt = -1e9
        swingAt = now
        busy = k.pace
        doing = ''
        cast = {
          id: crypto.randomUUID(),
          from: { x: body.x, z: body.z },
          stopped: null,
          used: [],
        }
        struck = false
        lower(now)
        fought.swing++
        hand = handOf(k, fought.swing)
        let target = aimFor(aim, k)
        aimed = target?.eid ?? ''
        castPoint = !target && k.shot && intent.point
          ? castLanding(body, intent.point, k.reach)
          : undefined
        if (target) face(target)
        else if (castPoint) facePoint(castPoint)
      }
      if (!struck && !dash && now - swingAt >= k.pace * LAND) {
        struck = true
        let a = cast.ability
        let target = mobs.find((m) => m.eid == aimed) ?? null
        let end = cast.stopped ?? { x: body.x, z: body.z }
        if (a && effect(a.effects, 'plant')?.ends) leave(a, end)
        let ranged = a && (effect(a.effects, 'dash') ||
          effect(a.effects, 'reclaim')?.return)
        let zones = a && a.shape != 'ally'
          ? zonesOf(
            a,
            body,
            a.shape == 'path' && ranged ? { from: cast.from, to: end } : null,
            cast.used,
          )
          : []
        // Each creature once, however many ways the cast reaches it.
        let taken = a
          ? [
            ...new Set([
              ...takenBy(a, mobs, body, k, target, castPoint),
              ...crossed(
                zones,
                mobs,
                (m) => sizeOf(m.beast),
                (p, m) => clear(v, m.body, p),
              ),
            ]),
          ]
          : [landOf(mobs, body, k, aimed)].flatMap((m) => m ? [m] : [])
        let strikes = a?.shape != 'self' && a?.shape != 'ally'
        // An ability that took nothing it was aimed at, stopped short by the
        // world or with its foe gone, went wide.
        if (
          a && strikes &&
          !taken.some((m) => !aimed || a.shape == 'path' || m.eid == aimed)
        ) {
          went(doing, 'miss')
        }
        // The great blow a block earns waits for a cast that deals damage.
        let sure = taken.length > 0 && now - riposte < RIPOSTE &&
          (!a || !!effect(a.effects, 'damage'))
        if (sure) riposte = -1e9
        let lead = taken.find((m) => m.eid == aimed) ?? taken[0]
        if (lead) fought.foe = lead.eid
        // A shot flies at the creature it was aimed at, or straight on at
        // nothing, and what it takes, it takes when it gets there.
        let to = lead
          ? at(lead.body, sizeOf(lead.beast) * 0.6)
          : castPoint
          ? at(castPoint, 0.2)
          : at({
            x: body.x + Math.sin(body.yaw) * k.reach,
            y: body.y,
            z: body.z + Math.cos(body.yaw) * k.reach,
          })
        let flies = !a || a.shape == 'one' || a.shape == 'burst'
          ? k.shot
          : undefined
        let flight = flies
          ? shotFlight(at(body), to, FLIGHT[flies], a?.shots ?? 1, a?.far ?? 0)
          : { ms: 0, shots: [] }
        let ms = flight.ms
        for (let shot of flight.shots) {
          events.push({
            type: 'shot',
            kind: flies!,
            flame: doing == 'blaze',
            ...(a && { ability: doing }),
            ...shot,
          })
        }
        if (a?.shape == 'burst') {
          events.push({ type: 'burst', id: doing, at: to, r: a.far ?? 0, ms })
        }
        let blast = a && effect(a.effects, 'reclaim')?.radius
        for (let u of blast ? cast.used : []) {
          events.push({
            type: 'burst',
            id: doing,
            at: at(u, 0.2),
            r: blast!,
            ms: 0,
          })
        }
        // A help that also pulls or pushes, as Heft makes Brace, is no miss.
        let swung = !a || effect(a.effects, 'damage') ||
          effect(a.effects, 'bonus')
        if (!taken.length && strikes && swung) {
          events.push({ type: 'whiff', family: k.family })
        }
        let might = blowOf(s.lvl, k, !a && hand == 'off' ? k.twin : k.dmg) *
          factor(statuses, me, 'damage', now)
        let damage = a && effect(a.effects, 'damage')
        let stun = a && effect(a.effects, 'stun')
        let bleeding = a && effect(a.effects, 'bleed')
        let bonus = a && effect(a.effects, 'bonus')
        let pull = a && effect(a.effects, 'pull')
        let push = a && effect(a.effects, 'push')
        let reap = a && effect(a.effects, 'reap')
        let reaped = 0
        // A counter is spent by a cast that uses one and hits, and then serves
        // everyone it hit.
        let counter = false
        if (
          taken.length &&
          [bonus, pull, push].some((e) => e?.when == 'countered')
        ) {
          let paid = redeemed(tokens, {
            holder: me,
            life: 0,
            kind: 'counter',
            cast: cast.id,
            at: now,
          })
          tokens = paid.held
          counter = !!paid.token
        }
        // How each creature stood before this cast touched it.
        let holds = (m: Mob, when?: When) => {
          let on = statuses.filter((st) =>
            st.target == m.eid && st.life == lifeOf(m) && st.until > now
          )
          return !when ||
            (when == 'countered'
              ? counter
              : when == 'held'
              ? m.held
              : when == 'slowed'
              ? on.some((st) => st.kind == 'debuff' && st.stat == 'speed')
              : on.some((st) => st.kind == 'dot') ||
                blows.some((b) => b.bleed && b.eid == m.eid))
        }
        let hub = cast.used.at(-1) ?? body
        for (let [j, m] of taken.entries()) {
          let extra = bonus && holds(m, bonus.when) ? bonus.scale : 0
          let haul = pull && holds(m, pull.when)
            ? pull.metres
            : push && holds(m, push.when)
            ? -push.metres
            : 0
          if (haul) {
            if (fighter(m.beast, m.lvl)?.boss) haul *= BOSS_HELD
            let d = dist(m.body, hub)
            let go = striding(v, true)
            // Away from the hub, or the way I face from right on top of it.
            let [ox, oz] = d > 0.01
              ? [(m.body.x - hub.x) / d, (m.body.z - hub.z) / d]
              : [Math.sin(body.yaw), Math.cos(body.yaw)]
            let to = haul > 0
              ? pulled(m.body, hub, sizeOf(m.beast) * 0.5 + 0.9, haul, go)
              : slid(m.body, {
                x: m.body.x - ox * haul,
                z: m.body.z - oz * haul,
              }, go)
            fought.moves = [
              ...fought.moves.filter((x) => x.foe != m.eid),
              {
                id: crypto.randomUUID(),
                foe: m.eid,
                life: lifeOf(m),
                x: to.x,
                z: to.z,
                at: now + ms,
                until: now + ms + HEARD,
              },
            ]
          }
          // Only bleeding of mine is mine to end.
          if (reap) {
            let flows = blows.filter((b) => b.bleed && b.eid == m.eid)
            let dots = fought.statuses.filter((st) =>
              st.kind == 'dot' && st.target == m.eid && st.life == lifeOf(m) &&
              st.until > now
            )
            if (flows.length || dots.length) reaped++
            blows = blows.filter((b) => !flows.includes(b))
            fought.statuses = fought.statuses.filter((st) => !dots.includes(st))
          }
          for (let e of a?.effects.filter(lasting) ?? []) {
            if (e.kind == 'dot' || e.kind == 'debuff') {
              fought.statuses.push(
                applied(
                  e,
                  m.eid,
                  fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now)
                    .fell,
                  a!.name,
                  now + ms,
                  might,
                  s.max,
                ),
              )
            }
          }
          let hits = !a || damage
            ? (damage?.hits ?? 1) + +(roll() < (k.powers.echo ?? 0))
            : 0
          for (let i = 0; i < hits; i++) {
            let last = i == hits - 1
            let { dmg, great } = blow(
              might * (damage?.scale ?? 1),
              roll(),
              (sure && !j && !i) || (!!damage?.sure && last),
              k.luck,
            )
            blows.push({
              eid: m.eid,
              lands: now + ms + i * HITS,
              dmg,
              great,
              held: i
                ? 0
                : Math.max(stun?.ms ?? 0, great ? k.powers.hold ?? 0 : 0),
              by: doing,
              ...(practice && counter && bonus?.when == 'countered') &&
                { counter: true },
            })
          }
          if (extra) {
            blows.push({
              eid: m.eid,
              lands: now + ms,
              ...blow(might * extra, roll(), false, k.luck),
              held: 0,
              by: doing,
            })
          }
          if (a && !damage && stun) {
            blows.push({
              eid: m.eid,
              lands: now + ms,
              dmg: 0,
              great: false,
              held: stun.ms,
              by: doing,
            })
          }
          let burns = (bleeding?.scale ?? 0) +
            ((!a || damage) ? k.powers.burn ?? 0 : 0)
          let bleed = Math.round((might * burns) / BLEEDS)
          for (let i = 1; bleed && i <= BLEEDS; i++) {
            blows.push({
              eid: m.eid,
              lands: now + ms + i * 1000,
              dmg: bleed,
              great: false,
              held: 0,
              bleed: true,
            })
          }
        }
        if (reap && reaped && !down) {
          let n = Math.min(s.max - hp, Math.round(s.max * reap.share * reaped))
          hp += n
          if (n) events.push({ type: 'heal', n, at: at(body, 2) })
        }
      }
      // Blows arriving. One an ability struck that fells what it lands on is
      // that ability's killing blow.
      let arriving = arrivals(blows, now)
      blows = arriving.pending
      for (let b of arriving.due) {
        let m = mobs.find((m) => m.eid == b.eid)
        if (m && !m.down) {
          land(m, b.dmg, b.great, b.held, b.by, b.counter)
          if (m.down && b.by) went(b.by, 'kill')
        }
      }

      // What crosses my wires is held, each creature once a wire. I say so,
      // whoever moves the creature, as for any blow of mine.
      for (let a of fought.anchors) {
        if (!a.wire || now >= a.until) continue
        for (
          let m of crossed(
            [wireOf(a)],
            mobs,
            (m) => sizeOf(m.beast),
            (p, m) => clear(v, m.body, p),
          )
        ) {
          let key = `${a.id}:${m.eid}:${lifeOf(m)}`
          if (fought.ticks[key]) continue
          fought.ticks[key] = now
          land(m, 0, false, a.held)
        }
      }

      ground = [...fought.areas, ...otherFights.flatMap((f) => f.areas)]
      for (let area of ground) {
        if (now > area.until) continue
        let due = pulse(area, now)
        for (
          let m of mobs.filter((m) =>
            m.owner == me && !m.down && within(area, m.body)
          )
        ) {
          let life =
            fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now).fell
          let key = `${area.id}:${m.eid}:${life}`
          let tick = received(area, now)
          if (
            tick <= area.start ||
            Math.max(
                num(fought.ticks[key]),
                ...otherFights.map((f) => num(f.ticks[key])),
              ) >= tick
          ) continue
          fought.ticks[key] = tick
          for (let e of area.effects) {
            if (e.kind == 'damage') land(m, area.blow * e.scale, false, 0)
            if (e.kind == 'dot' || e.kind == 'debuff') {
              fought.statuses = refreshed(
                fought.statuses,
                applied(
                  e,
                  m.eid,
                  life,
                  area.name,
                  now,
                  area.blow,
                  area.max,
                  `${area.id}:${m.eid}:${life}:${e.kind}`,
                ),
              )
            }
          }
        }
        // Only the recipient writes its health, including allied areas.
        if (
          !down && within(area, body) && received(area, now) > area.start &&
          num(fought.ticks[area.id]) < received(area, now)
        ) {
          fought.ticks[area.id] = received(area, now)
          for (let e of area.effects) {
            if (e.kind == 'heal') {
              let n = Math.min(s.max - hp, area.max * e.share)
              hp += n
              if (n) events.push({ type: 'heal', n, at: at(body, 2) })
            }
            if (e.kind == 'hot' || e.kind == 'buff') {
              fought.statuses = refreshed(
                fought.statuses,
                applied(
                  e,
                  me,
                  0,
                  area.name,
                  now,
                  area.blow,
                  s.max,
                  `${area.id}:${me}:${e.kind}`,
                ),
              )
            }
          }
        }
        if (area.source == me && due) area.next = following(area, now)
      }
      fought.areas = fought.areas.filter((a) => a.until > now)
      fought.anchors = fought.anchors.filter((a) => a.until > now)
      fought.moves = fought.moves.filter((m) => m.until > now)
      fought.aid = fought.aid.filter((a) => a.until > now)
      let sentIds = new Set(
        [fought, ...otherFights].flatMap((f) => [...f.moves, ...f.aid])
          .filter((m) => m.until > now).map((m) => m.id),
      )
      ground = ground.filter((a) => a.until > now)
      fought.ticks = Object.fromEntries(
        Object.entries(fought.ticks)
          .filter(([id]) =>
            [...ground, ...fought.anchors].some((a) => id.startsWith(a.id)) ||
            sentIds.has(id)
          ),
      )
      statuses = [...peerStatuses, ...fought.statuses]
      for (let st of fought.statuses) {
        let tick = elapsed(st, now)
        st.next = tick.next
        if (st.kind == 'dot' && tick.amount) {
          let m = mobs.find((m) =>
            m.eid == st.target && !m.down &&
            (fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now).fell) ==
              st.life
          )
          if (m) land(m, tick.amount, false, 0)
        }
        if (st.kind == 'hot' && st.target == me && !down && tick.amount) {
          let n = Math.min(s.max - hp, tick.amount)
          hp += n
          if (n) events.push({ type: 'heal', n, at: at(body, 2) })
        }
      }
      fought.statuses = fought.statuses.filter((st) => st.until > now)
      statuses = [...peerStatuses, ...fought.statuses]
      for (let m of mobs) {
        m.statuses = statuses.filter((st) =>
          st.target == m.eid &&
          st.life ==
            (fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now).fell) &&
          st.until > now
        )
      }
      // Someone else's blow felled what I was hurting: my share.
      for (let d of fought.dealt) {
        let m = d.dmg > 0 && mobs.find((m) => m.eid == d.foe)
        if (!m) continue
        let f = fallOf(falls.get(m.eid) ?? [], m.respawn ?? Infinity, now)
        if (f.down && f.fell > d.life) fell(m, d.life, f.fell)
        else if (m.down && f.fell == d.life) fell(m, d.life, now)
      }
      // What I say I dealt each creature, kept while it lives, and a while
      // after it falls.
      fought.dealt = fought.dealt.filter((d) => {
        let m = mobs.find((m) => m.eid == d.foe)
        let f = m && fallOf(falls.get(d.foe) ?? [], m.respawn ?? Infinity, now)
        return !!f && (f.fell == d.life || now - f.fell < KEPT)
      })

      // A tonic.
      if (!practice && intent.drink && !down) {
        let tonic = s.bag.find((h) => ITEMS[h.kind]?.heals)
        if (!tonic) {
          events.push({
            type: 'say',
            text: 'No tonic left. The Elder brews them.',
          })
        } else if (hp >= s.max) {
          events.push({ type: 'say', text: 'You feel fine already.' })
        } else {
          spend(me, tonic.eid, now)
          let n = Math.min(s.max - hp, ITEMS[tonic.kind]?.heals ?? 60)
          hp += n
          events.push({ type: 'heal', n, at: at(body, 2) })
        }
      }

      // Mending, a point at a time, when nothing has bitten for a while.
      if (!down && now - hurtAt > 6000 && hp < s.max) {
        mend += s.max * 0.025 * dt
        let n = Math.floor(mend)
        mend -= n
        hp = Math.min(s.max, hp + n)
      } else mend = 0
      if (!down && hp <= 0) {
        hp = 0
        down = true
        downAt = now
        // What I left standing, readied or had begun falls with me.
        fought.anchors = []
        tokens = []
        dash = null
        doing = ''
        struck = true
        lower(now)
        events.push({ type: 'faint' })
      }

      // Loot on the ground: drawn to me when near, mine when touched.
      let lying: Drop[] = []
      for (let b of drops.value) {
        let e = c.ent(b.entity.eid)
        let d = comp(e, 'drop'), p = where(e)
        if (d.kind == null || !p || dist(p, body) > SIGHT) continue
        let drop: Drop = {
          eid: b.entity.eid,
          kind: str(d.kind),
          n: num(d.n, 1),
          rarity: d.rarity == null ? undefined : rarityOf(d.rarity),
          x: p.x,
          y: p.y,
          z: p.z,
          at: num(d.at),
        }
        let dd = dist(drop, body)
        let gone = { entity: { eid: drop.eid }, drop: null, position: null }
        if (now - drop.at > DROP_LIFE) bundles.push(gone)
        else if (!down && dd < PICK && now - drop.at > 350) {
          bundles.push(gone)
          events.push({
            type: 'loot',
            item: drop.kind,
            n: drop.n,
            at: at(drop, 0.6),
            piece: keepItem(me, drop.kind, drop.n, now, drop.rarity),
            rarity: drop.rarity,
          })
        } else {
          if (!down && dd < PULL && now - drop.at > 350) {
            let k = Math.min(1, (dt * 7) / dd)
            drop.x += (body.x - drop.x) * k
            drop.z += (body.z - drop.z) * k
            drop.y = Math.max(groundAt(v, drop.x, drop.z), drop.y)
            bundles.push({
              entity: { eid: drop.eid },
              position: {
                level: regionOf(drop.x, drop.z),
                x: drop.x,
                y: drop.y,
                z: drop.z,
              },
            })
          }
          lying.push(drop)
        }
      }

      // At startup admit nearby villagers one at a time, at their actual
      // positions, rather than finding every cold route in the same frame.
      let waiting = openingVillagers
      let givers: Giver[] = GIVERS.flatMap((g) => {
        let [px, pz] = spotOf(g.level, g.place) ?? [Infinity, Infinity]
        if (Math.hypot(px - body.x, pz - body.z) > SIGHT + 45) return []
        if (waiting-- <= 0) return []
        let home: [number, number] = [px + g.offset[0], pz + g.offset[1]]
        let [x, y, z] = stand(g.id, home, now, v)
        if (Math.hypot(x - body.x, z - body.z) >= SIGHT) return []
        // Where they stood a moment ago says the way they walk.
        let [wx, , wz] = stand(g.id, home, now - 250, v)
        let h = heed(x, z, spots.values())
        let theirs = s.quests.filter((q) => q.quest.giver == g.id)
        let next = theirs.find((q) => q.state == 'taken') ??
          theirs.find((q) => q.state == 'open') ?? null
        let mark: '' | '!' | '?' = !next
          ? ''
          : next.state == 'open'
          ? '!'
          : next.have >= next.quest.count
          ? '?'
          : ''
        return [{
          id: g.id,
          name: g.name,
          x,
          y,
          z,
          greets: g.greets,
          look: g.look,
          build: g.build,
          staff: !!g.staff,
          next,
          mark,
          near: Math.hypot(x - body.x, z - body.z),
          walk: Math.hypot(x - wx, z - wz) > 0.02
            ? Math.atan2(x - wx, z - wz)
            : null,
          heed: h && { x: h.x, z: h.z, talk: h.near < TALK },
        }]
      })
      let talk = down ? null : nearby(
        givers.filter((g) => g.near < TALK),
        intent.point,
        intent.friendly,
        (g) => g.id,
        (g) => g,
        (g) => g.near,
      )
      let peer = down ? null : nearby(
        others.filter((o) =>
          Math.hypot(o.body.x - body.x, o.body.z - body.z) < TALK
        ),
        intent.point,
        intent.friendly,
        (o) => o.eid,
        (o) => o.body,
        (o) => Math.hypot(o.body.x - body.x, o.body.z - body.z),
      )

      // Into another region: its name, as the hero comes into it.
      let level = regionOf(body.x, body.z)
      if (was && level != was) {
        events.push({ type: 'travel', to: level })
      }
      was = level

      // What I wear: the first I carry for each slot I never chose for, and
      // for the others, the kind in each.
      if (net.settled()) {
        for (let f of s.firsts) {
          wear(me, f.slot, f.item)
          let h = s.bag.find((h) => h.eid == f.item)
          events.push({
            type: 'wear',
            item: h?.kind ?? '',
            piece: f.item,
            rarity: h?.rarity,
          })
        }
      }
      let gearNow = Object.fromEntries(
        SLOTS.map((sl) => [sl, s.worn[sl]?.kind ?? '']),
      )
      if (!same(gearNow, comp(row, 'gear'))) {
        bundles.push({ entity: { eid: me }, gear: gearNow })
      }

      // What I am, for the others.
      say(me, level, { ...body, gait: down ? 'down' : body.gait }, bundles)
      let vitalsNow = {
        hp: Math.max(0, Math.round(hp)),
        max: s.max,
        lvl: s.lvl,
      }
      if (!same(vitalsNow, comp(row, 'vitals'))) {
        bundles.push({ entity: { eid: me }, vitals: vitalsNow })
      }
      if (guard) fought.guard = { from: guard.from, until: guard.until }
      fought.level = level
      let next = publish(events, fought.events, fought.serial, now)
      fought.events = next.events
      fought.serial = next.serial
      if (JSON.stringify(fought) != JSON.stringify(mine)) {
        bundles.push({ entity: { eid: me }, fight: fought })
      }
      net.move(bundles)

      let foe =
        mobs.find((m) =>
          m.eid == fought.foe && !m.down && now - (hitAt.get(m.eid) ?? 0) < 8000
        ) ?? null
      camped = !practice && !down && inVillage(body.x, body.z)
      return {
        level,
        body,
        reedLamps: !practice && nearReeds(body.x, body.z) && (() => {
          const homes = homesOf(REEDMARSH)
          if (homes !== packHomes) pack = reedPack(packHomes = homes)
          return reedClear(pack, falls, now)
        })(),
        lit: practice ? new Set() : litNow(body.x, body.z, now),
        vitals: vitalsNow,
        down,
        teleported,
        sheet: s,
        mobs,
        forming,
        others,
        drops: lying,
        givers,
        talk,
        peer,
        foe,
        aim,
        point: intent.point,
        friendly: intent.friendly,
        rack: camped,
        swing: now - swingAt < busy ? (now - swingAt) / busy : -1,
        hand,
        doing: now - swingAt < busy ? doing : '',
        cool: Object.fromEntries(
          s.abilities.filter((id) => id).map((id) => [
            id,
            Math.max(0, (ready.get(id) ?? 0) - now),
          ]),
        ),
        guard: !!guard && now < guard.until,
        ward: now < ward.until ? ward.left / ward.of : 0,
        statuses: statuses.filter((st) => st.target == me && st.until > now),
        areas: ground,
        anchors: [
          ...fought.anchors,
          ...otherFights.filter((f) => spots.get(f.by)?.prey != false)
            .flatMap((f) => f.anchors),
        ].filter((a) => a.until > now && dist(a, body) <= SIGHT),
        guards: [
          { eid: me, guard: fought.guard },
          ...otherFights.map((f) => ({
            eid: f.by,
            guard: f.guard,
          })),
        ].flatMap(({ eid, guard: g }) =>
          g && now < g.until ? [{ eid, ...g }] : []
        ),
        roll: rolling ? (now - rollAt) / ROLL : -1,
        events: [...heard, ...events],
        now,
      }
    },
  }
}
