/** Highpass's rules, shared by the page and the room's worker. A room's story
 * is its log of turns: every accepted action, foe attack and dice roll is one
 * `trek_turn` row, and {@link replay} folds them into what the party sees now.
 * {@link act} is the worker's side: it checks an action against the replayed
 * room, rolls its pips, adds the foes' answers and the next hero's Pace roll,
 * and returns the rows to write. Nothing here reads a graph or a clock. */
import type { Bundle } from '@yaks/graph'
import { uuidOf } from '@yaks/game'
import { RoomRefused, type Seat } from '@yaks/game/room'
import {
  CLOUDHOLD,
  distance,
  grow,
  type Hex,
  inside,
  key,
  LOWVALE,
  neighbours,
  same,
  seedOf,
  type Site,
  siteAt,
  type SiteKind,
  snowed,
  walkCost,
  type World,
} from './world.ts'

export type Stat = 'grit' | 'pace' | 'heart' | 'craft' | 'wits'
export type Cls = 'guide' | 'runner' | 'medic' | 'tinker'
export type SkillId =
  | 'strike'
  | 'brace'
  | 'quick'
  | 'flare'
  | 'poultice'
  | 'cane'
  | 'sling'
  | 'burst'
  | 'hand'
export type ItemId = 'bandage' | 'tea' | 'smoke'

type Effect = 'hit' | 'all' | 'heal' | 'stun' | 'guard' | 'hand'
export type Skill = {
  title: string
  stat: Stat
  pips: number
  per: number
  does: Effect
  says: string
}
export const SKILLS: Record<SkillId, Skill> = {
  strike: {
    title: 'Staff strike',
    stat: 'grit',
    pips: 3,
    per: 3,
    does: 'hit',
    says: '3 a pip',
  },
  brace: {
    title: 'Brace',
    stat: 'grit',
    pips: 2,
    per: 2,
    does: 'guard',
    says: 'Foes turn on you; blocks 2 a pip',
  },
  quick: {
    title: 'Quick strike',
    stat: 'pace',
    pips: 3,
    per: 3,
    does: 'hit',
    says: '3 a pip',
  },
  flare: {
    title: 'Flare',
    stat: 'wits',
    pips: 2,
    per: 1,
    does: 'stun',
    says: 'Clean roll: the foe loses its turn',
  },
  poultice: {
    title: 'Poultice',
    stat: 'heart',
    pips: 3,
    per: 3,
    does: 'heal',
    says: 'Heals 3 a pip, even a fallen friend',
  },
  cane: {
    title: 'Cane',
    stat: 'grit',
    pips: 2,
    per: 2,
    does: 'hit',
    says: '2 a pip',
  },
  sling: {
    title: 'Sling shot',
    stat: 'craft',
    pips: 3,
    per: 3,
    does: 'hit',
    says: '3 a pip',
  },
  burst: {
    title: 'Lantern burst',
    stat: 'craft',
    pips: 2,
    per: 2,
    does: 'all',
    says: '2 a pip to every foe',
  },
  hand: {
    title: 'Lend a hand',
    stat: 'heart',
    pips: 0,
    per: 0,
    does: 'hand',
    says: 'The next friend to roll gets a pip more',
  },
}

export type ClassDesign = {
  title: string
  hp: number
  stats: Record<Stat, number>
  skills: SkillId[]
  blurb: string
}
export const CLASSES: Record<Cls, ClassDesign> = {
  guide: {
    title: 'Guide',
    hp: 22,
    stats: { grit: 72, pace: 48, heart: 52, craft: 40, wits: 50 },
    skills: ['strike', 'brace', 'hand'],
    blurb: 'Leads the line. Draws the foes onto a sturdy staff.',
  },
  runner: {
    title: 'Runner',
    hp: 16,
    stats: { grit: 42, pace: 72, heart: 46, craft: 44, wits: 58 },
    skills: ['quick', 'flare', 'hand'],
    blurb: 'Fast on the map and first in a fight. Flares blind a foe.',
  },
  medic: {
    title: 'Medic',
    hp: 15,
    stats: { grit: 45, pace: 50, heart: 76, craft: 52, wits: 60 },
    skills: ['poultice', 'cane', 'hand'],
    blurb: 'Heals, warms and steadies. Gets a fallen friend back up.',
  },
  tinker: {
    title: 'Tinkerer',
    hp: 14,
    stats: { grit: 50, pace: 46, heart: 44, craft: 74, wits: 56 },
    skills: ['sling', 'burst', 'hand'],
    blurb: 'Slings and lanterns. Hits every foe at once.',
  },
}
export const CLASS_ORDER: Cls[] = ['guide', 'runner', 'medic', 'tinker']

export type FoeKind = 'wolf' | 'crow' | 'bandit' | 'ram' | 'whiteout'
export type FoeDesign = {
  title: string
  hp: number
  pace: number
  pips: number
  chance: number
  per: number
  xp: number
  stamps: number
}
export const FOES: Record<FoeKind, FoeDesign> = {
  wolf: {
    title: 'Snow wolf',
    hp: 9,
    pace: 60,
    pips: 2,
    chance: 55,
    per: 3,
    xp: 4,
    stamps: 6,
  },
  crow: {
    title: 'Rime crow',
    hp: 6,
    pace: 76,
    pips: 2,
    chance: 60,
    per: 2,
    xp: 3,
    stamps: 4,
  },
  bandit: {
    title: 'Toll bandit',
    hp: 12,
    pace: 44,
    pips: 3,
    chance: 50,
    per: 2,
    xp: 5,
    stamps: 12,
  },
  ram: {
    title: 'The Old Ram',
    hp: 28,
    pace: 40,
    pips: 3,
    chance: 55,
    per: 3,
    xp: 12,
    stamps: 25,
  },
  whiteout: {
    title: 'The Whiteout',
    hp: 44,
    pace: 52,
    pips: 3,
    chance: 55,
    per: 3,
    xp: 0,
    stamps: 0,
  },
}
/** Who waits at a site, before more friends make the pack larger. */
const PACKS: Partial<Record<SiteKind, FoeKind[]>> = {
  wolves: ['wolf', 'wolf'],
  crows: ['crow', 'crow'],
  bandits: ['bandit', 'bandit'],
  ram: ['ram'],
  cloudhold: ['whiteout', 'crow'],
  cairn: ['wolf', 'wolf'],
}
export const PRICES: Record<ItemId, number> = { bandage: 8, tea: 12, smoke: 10 }
export const ITEMS: Record<ItemId, { title: string; says: string }> = {
  bandage: { title: 'Bandages', says: 'Heal 6, even a fallen friend' },
  tea: { title: 'Tea tin', says: 'The party gains a Nerve' },
  smoke: { title: 'Smoke pot', says: 'A foe loses its next turn' },
}
export const LEVELS = [0, 10, 26, 48, 76]
export const DAYS = 12
export const NERVE = 5
const PACE_PIPS = 4

// ---------- the log ----------

/** One accepted turn: what was done and what the dice said. */
export type Turn = {
  room: string
  n: number
  kind: string
  seat?: string
  hero?: number
  foe?: number
  path?: Hex[]
  target?: number
  targets?: number[]
  skill?: string
  item?: string
  pips?: boolean[]
  locked?: boolean
  helped?: boolean
  name?: string
  cls?: string
}

export type Roll = {
  n: number
  who: string
  what: string
  chance: number
  pips: boolean[]
  locked: boolean
  helped: boolean
  says: string
}
export type Line = {
  n: number
  text: string
  roll?: Roll
  tone?: 'good' | 'bad'
}

export type Hero = {
  k: number
  seat: string
  name: string
  cls: Cls
  at: Hex
  from: Hex
  hp: number
  max: number
  xp: number
  level: number
  out: boolean
  since: number
}
export type Foe = {
  i: number
  kind: FoeKind
  title: string
  hp: number
  max: number
  pace: number
  chance: number
  per: number
  pips: number
  stun: boolean
}
export type Actor = { side: 'hero'; k: number } | { side: 'foe'; i: number }
export type Fight = {
  at: Hex
  site: SiteKind
  by: number
  foes: Foe[]
  members: number[]
  order: Actor[]
  next: number
  round: number
  guard: Record<number, number>
  hand: number | null
}
export type Phase = 'lobby' | 'travel' | 'fight' | 'won' | 'lost'
export type State = {
  room: string
  world: World
  n: number
  phase: Phase
  heroes: Hero[]
  day: number
  stamps: number
  nerve: number
  items: Record<ItemId, number>
  active: number
  pace: Roll | null
  steps: number
  moved: boolean
  fight: Fight | null
  cleared: Set<string>
  seen: Set<string>
  taken: Set<number>
  log: Line[]
  why: string
}

let fresh = (room: string, world = grow(seedOf(room))): State => ({
  room,
  world,
  n: 0,
  phase: 'lobby',
  heroes: [],
  day: 1,
  stamps: 30,
  nerve: 3,
  items: { bandage: 2, tea: 0, smoke: 0 },
  active: -1,
  pace: null,
  steps: 0,
  moved: false,
  fight: null,
  cleared: new Set(),
  seen: new Set(),
  taken: new Set(),
  log: [],
  why: '',
})

let worlds = new Map<string, World>()
/** The room as its log tells it. A stored turn the rules no longer accept is
 * passed over, so a room never stops opening. */
export let replay = (room: string, turns: Turn[]): State => {
  let world = worlds.get(room) ?? grow(seedOf(room))
  worlds.set(room, world)
  let s = fresh(room, world)
  for (let t of [...turns].sort((a, b) => a.n - b.n)) {
    if (t.n !== s.n) continue
    try {
      apply(s, t)
    } catch (error) {
      if (!(error instanceof RoomRefused)) throw error
      s.n = t.n + 1
    }
  }
  return s
}

// ---------- reading the state ----------

export let statOf = (h: Hero, stat: Stat): number =>
  Math.min(95, CLASSES[h.cls].stats[stat] + 4 * (h.level - 1))
export let levelOf = (xp: number): number =>
  LEVELS.filter((n) => xp >= n).length
export let maxOf = (cls: Cls, level: number): number =>
  CLASSES[cls].hp + 3 * (level - 1)
export let hero = (s: State, k: number): Hero => {
  let h = s.heroes[k]
  if (!h) throw new RoomRefused('No such hero.')
  return h
}
/** Who acts now in a fight: the next standing hero or foe. */
export let actor = (f: Fight, s: State): Actor | null => {
  for (let i = 0; i < f.order.length; i++) {
    let a = f.order[(f.next + i) % f.order.length]
    if (a.side === 'hero' ? !s.heroes[a.k].out : f.foes[a.i].hp > 0) return a
  }
  return null
}
/** The hero whose turn it is, on the map or in a fight; -1 for none. */
export let current = (s: State): number => {
  if (s.phase === 'travel') return s.active
  if (s.phase !== 'fight' || !s.fight) return -1
  let a = actor(s.fight, s)
  return a?.side === 'hero' ? a.k : -1
}
/** What stands at a hex and still matters: a town or camp always, a foe or
 * event until it is cleared. */
export let siteHere = (s: State, h: Hex): Site | undefined => {
  let site = siteAt(s.world, h)
  if (!site) return
  let lasting = isTown(site.kind) || site.kind === 'camp'
  return lasting || !s.cleared.has(key(site.at)) ? site : undefined
}
export let isTown = (kind?: SiteKind) =>
  kind === 'lowvale' || kind === 'tollhouse'
export let isEvent = (kind?: SiteKind) =>
  kind === 'cairn' || kind === 'crevasse' || kind === 'traveller'
export let isFoe = (kind?: SiteKind) =>
  kind === 'wolves' || kind === 'crows' || kind === 'bandits' ||
  kind === 'ram' || kind === 'cloudhold'

// ---------- applying a turn ----------

let say = (s: State, text: string, roll?: Roll, tone?: Line['tone']) => {
  s.log.push({ n: s.n, text, roll, tone })
}
function refuse(why: string): never {
  throw new RoomRefused(why)
}
let landed = (pips: boolean[] = []) => pips.filter(Boolean).length
let look = (s: State, at: Hex) => {
  for (let h of [at, ...neighbours(at)]) {
    s.seen.add(key(h))
    for (let g of neighbours(h)) s.seen.add(key(g))
  }
}
let owned = (s: State, t: Turn, k: number) => {
  let h = hero(s, k)
  if (t.seat !== h.seat) refuse(`It is ${h.name}’s turn.`)
  return h
}
let rollOf = (
  s: State,
  t: Turn,
  who: string,
  what: string,
  chance: number,
  says: string,
): Roll => ({
  n: s.n,
  who,
  what,
  chance,
  pips: t.pips ?? [],
  locked: !!t.locked,
  helped: !!t.helped,
  says,
})

/** Applies one turn to `s` in place, or throws {@link RoomRefused}. */
export let apply = (s: State, t: Turn): void => {
  if (s.phase === 'won' || s.phase === 'lost') refuse('This journey is over.')
  let kind = t.kind
  if (kind === 'pick') pick(s, t)
  else if (kind === 'start') start(s)
  else if (kind === 'pace') pace(s, t)
  else if (kind === 'move') move(s, t)
  else if (kind === 'camp') camp(s, t)
  else if (kind === 'event') event(s, t)
  else if (kind === 'buy') buy(s, t)
  else if (kind === 'use') use(s, t)
  else if (kind === 'end') endTurn(s, t)
  else if (kind === 'skip') skip(s, t)
  else if (kind === 'skill') skill(s, t)
  else if (kind === 'flee') flee(s, t)
  else if (kind === 'foe') foeTurn(s, t)
  else if (kind === 'gale') gale(s, t)
  else refuse('Choose something to do.')
  s.n++
}

let pick = (s: State, t: Turn) => {
  if (s.heroes.length >= 4) refuse('The party is full: four heroes at most.')
  let cls = t.cls as Cls
  if (!CLASSES[cls]) refuse('Choose a class.')
  if (s.heroes.some((h) => h.cls === cls)) {
    refuse(`The party already has a ${CLASSES[cls].title}.`)
  }
  let name = (t.name ?? '').trim().slice(0, 16) || CLASSES[cls].title
  let max = maxOf(cls, 1)
  s.heroes.push({
    k: s.heroes.length,
    seat: t.seat ?? '',
    name,
    cls,
    at: LOWVALE,
    from: LOWVALE,
    hp: max,
    max,
    xp: 0,
    level: 1,
    out: false,
    since: s.phase === 'lobby' ? 0 : s.day,
  })
  look(s, LOWVALE)
  say(
    s,
    s.phase === 'lobby'
      ? `${name} the ${CLASSES[cls].title} joins the party.`
      : `${name} the ${
        CLASSES[cls].title
      } catches up at Lowvale and sets out tomorrow.`,
  )
}

let start = (s: State) => {
  if (s.phase !== 'lobby') refuse('The party has already set out.')
  if (!s.heroes.length) refuse('Pick a hero first.')
  s.phase = 'travel'
  look(s, LOWVALE)
  say(
    s,
    'Day 1. The party leaves Lowvale with the last mail sack for Cloudhold.',
  )
  nextHero(s)
}

/** Whose turn comes next on the map, ending the day when all have gone. */
let nextHero = (s: State) => {
  s.pace = null
  s.steps = 0
  s.moved = false
  let ready = (h: Hero) => h.since < s.day && !s.taken.has(h.k)
  let next = s.heroes.find(ready)
  if (next) {
    s.active = next.k
    return
  }
  // The day ends: the cold bites whoever is out in the snow.
  for (let h of s.heroes) {
    let site = siteAt(s.world, h.at)
    let sheltered = isTown(site?.kind) || site?.kind === 'camp'
    if (h.since < s.day && snowed(h.at, s.day) && !sheltered && h.hp > 1) {
      h.hp = Math.max(1, h.hp - 2)
      say(
        s,
        `${h.name} spends a freezing night in the snow (−2).`,
        undefined,
        'bad',
      )
    }
  }
  s.day++
  s.taken = new Set()
  if (s.day > DAYS) {
    s.phase = 'lost'
    s.active = -1
    say(
      s,
      'The snow closes the last pass. Cloudhold waits until spring.',
      undefined,
      'bad',
    )
    return
  }
  say(s, `Day ${s.day}. The snowline creeps down to row ${s.day + 1}.`)
  s.active = s.heroes.find(ready)?.k ?? -1
}

let pace = (s: State, t: Turn) => {
  if (s.phase !== 'travel' || s.pace) refuse('Not now.')
  let h = hero(s, t.hero ?? -1)
  if (h.k !== s.active) refuse('Not this hero’s turn.')
  let pips = t.pips ?? []
  if (pips.length !== PACE_PIPS) refuse('A Pace roll is four pips.')
  s.steps = 1 + landed(pips)
  s.pace = rollOf(s, t, h.name, 'Pace', statOf(h, 'pace'), `${s.steps} steps`)
  say(
    s,
    `${h.name}’s turn: ${landed(pips)} of ${PACE_PIPS} for ${s.steps} steps.`,
    s.pace,
  )
}

let mine = (s: State, t: Turn) => {
  if (s.phase !== 'travel') refuse('Finish the fight first.')
  let h = owned(s, t, s.active)
  if (!s.pace) refuse('Wait for the Pace roll.')
  return h
}

let move = (s: State, t: Turn) => {
  let h = mine(s, t)
  if (s.moved) refuse(`${h.name} has already travelled this turn.`)
  let path = (t.path ?? []) as Hex[]
  if (path.length < 2 || !same(path[0], h.at)) refuse('Choose where to go.')
  for (let i = 1; i < path.length; i++) {
    if (!inside(path[i]) || distance(path[i - 1], path[i]) !== 1) {
      refuse('That way is not a path.')
    }
  }
  if (walkCost(s.world, path, s.day) > s.steps) {
    refuse(`That is too far for ${s.steps} steps.`)
  }
  // A foe or a fork in the road stops the walk where it meets them.
  let stop = path.findIndex((p, i) =>
    i > 0 && (isFoe(siteHere(s, p)?.kind) || isEvent(siteHere(s, p)?.kind))
  )
  let walked = stop > 0 ? path.slice(0, stop + 1) : path
  h.from = walked[walked.length - 2]
  h.at = walked[walked.length - 1]
  for (let p of walked) look(s, p)
  s.moved = true
  let site = siteHere(s, h.at)
  say(
    s,
    `${h.name} walks ${walked.length - 1} ${
      walked.length === 2 ? 'hex' : 'hexes'
    }${site ? ` to ${placeName(site.kind)}` : ''}.`,
  )
  if (isFoe(site?.kind)) fightAt(s, h, site!)
}

export let placeName = (kind: SiteKind): string =>
  ({
    lowvale: 'Lowvale',
    tollhouse: 'the Tollhouse',
    cloudhold: 'Cloudhold',
    camp: 'a herders’ camp',
    cairn: 'an old cairn',
    crevasse: 'a crevasse',
    traveller: 'a lost traveller',
    wolves: 'a wolf den',
    crows: 'the crow rocks',
    bandits: 'a bandit toll',
    ram: 'the Old Ram’s ledge',
  })[kind]

let camp = (s: State, t: Turn) => {
  let h = mine(s, t)
  if (s.moved) refuse('Camping takes the whole turn: end it instead.')
  let site = siteAt(s.world, h.at)
  if (isTown(site?.kind) || site?.kind === 'camp') {
    h.hp = h.max
    s.nerve = Math.min(NERVE, s.nerve + 1)
    say(
      s,
      `${h.name} rests by a warm fire: full health, and the party gains a Nerve.`,
      undefined,
      'good',
    )
  } else {
    h.hp = Math.min(h.max, h.hp + 4)
    say(s, `${h.name} makes camp and recovers a little (+4).`)
  }
  s.taken.add(h.k)
  nextHero(s)
}

const EVENTS: Record<string, { stat: Stat; pips: number; what: string }> = {
  cairn: { stat: 'wits', pips: 2, what: 'Add a stone' },
  crevasse: { stat: 'pace', pips: 2, what: 'Leap the crevasse' },
  traveller: { stat: 'heart', pips: 2, what: 'Help the traveller' },
}
export let eventOf = (kind?: SiteKind) => kind ? EVENTS[kind] : undefined

let nerveFor = (s: State, t: Turn) => {
  if (!t.locked) return
  if (s.nerve < 1) refuse('The party has no Nerve left.')
  if (!t.pips?.[0]) refuse('A locked pip lands.')
  s.nerve--
}

let event = (s: State, t: Turn) => {
  let h = mine(s, t)
  let site = siteHere(s, h.at)
  let e = eventOf(site?.kind)
  if (!site || !e) refuse('Nothing here to try.')
  if ((t.pips ?? []).length !== e!.pips + (t.helped ? 1 : 0)) {
    refuse('Roll the event’s pips.')
  }
  nerveFor(s, t)
  let got = landed(t.pips), all = got === t.pips!.length
  s.cleared.add(key(site!.at))
  let roll = rollOf(s, t, h.name, e!.what, statOf(h, e!.stat), '')
  if (site!.kind === 'cairn') {
    if (all) {
      s.nerve = Math.min(NERVE, s.nerve + 1)
      h.xp += 3
      roll.says = 'The cairn stands taller. The party gains a Nerve.'
    } else if (got) roll.says = 'The stone holds. Nothing stirs.'
    else roll.says = 'The cairn topples, and something wakes beneath it.'
  } else if (site!.kind === 'crevasse') {
    if (got) {
      s.stamps += 10
      h.xp += 2
      roll.says = 'Over the gap, and a lost purse on the far lip: +10 stamps.'
    } else {
      h.hp = Math.max(1, h.hp - 4)
      roll.says = `${h.name} slips and climbs out bruised (−4).`
    }
  } else {
    s.stamps += all ? 25 : got ? 10 : 0
    h.xp += all ? 4 : 2
    roll.says = all
      ? 'The traveller reaches the road and pays you well: +25 stamps.'
      : got
      ? 'The traveller thanks you with what they have: +10 stamps.'
      : 'The traveller wanders off into the fog.'
  }
  settle(h)
  say(s, roll.says, roll, got ? 'good' : 'bad')
  if (site!.kind === 'cairn' && !got) fightAt(s, h, site!)
}

let buy = (s: State, t: Turn) => {
  let h = mine(s, t)
  let site = siteAt(s.world, h.at)
  let item = t.item as ItemId
  if (!PRICES[item]) refuse('Choose something to buy.')
  if (!isTown(site?.kind) && !(site?.kind === 'camp' && item === 'bandage')) {
    refuse('Nobody here is selling that.')
  }
  if (s.stamps < PRICES[item]) refuse(`That costs ${PRICES[item]} stamps.`)
  s.stamps -= PRICES[item]
  s.items[item]++
  say(
    s,
    `${h.name} buys ${ITEMS[item].title.toLowerCase()} for ${
      PRICES[item]
    } stamps.`,
  )
}

let use = (s: State, t: Turn) => {
  let item = t.item as ItemId
  if (!ITEMS[item]) refuse('Choose something to use.')
  if (s.items[item] < 1) {
    refuse(`The yak has no ${ITEMS[item].title.toLowerCase()} left.`)
  }
  let k = current(s)
  let h = owned(s, t, k)
  if (s.phase === 'travel' && item === 'smoke') {
    refuse('Save smoke for a fight.')
  }
  if (item === 'bandage') {
    let friend = hero(s, t.target ?? h.k)
    if (s.phase === 'fight' && !s.fight!.members.includes(friend.k)) {
      refuse('They are not in this fight.')
    }
    friend.hp = Math.min(friend.max, friend.hp + 6)
    friend.out = false
    say(
      s,
      `${h.name} bandages ${friend === h ? 'themself' : friend.name} (+6).`,
      undefined,
      'good',
    )
  } else if (item === 'tea') {
    if (s.nerve >= NERVE) refuse('The party’s Nerve is full.')
    s.nerve++
    say(
      s,
      `${h.name} passes round the tea. The party gains a Nerve.`,
      undefined,
      'good',
    )
  } else {
    let foe = s.fight!.foes[t.target ?? -1]
    if (!foe || foe.hp <= 0) refuse('Choose a foe.')
    foe.stun = true
    say(
      s,
      `${h.name} throws a smoke pot. ${foe.title} loses its next turn.`,
      undefined,
      'good',
    )
  }
  s.items[item]--
  if (s.phase === 'fight') passFightTurn(s)
}

let endTurn = (s: State, t: Turn) => {
  let h = mine(s, t)
  s.taken.add(h.k)
  nextHero(s)
}

/** The host moves a stalled turn on: the hero waits where they stand. */
let skip = (s: State, t: Turn) => {
  let k = current(s)
  if (k < 0) refuse('Nobody is waiting on a turn.')
  let h = hero(s, k)
  say(s, `${h.name} waits this turn out.`)
  if (s.phase === 'fight') {
    passFightTurn(s)
    return
  }
  s.taken.add(k)
  nextHero(s)
  void t
}

// ---------- fights ----------

let scaled = (kind: FoeKind, level: number, i: number): Foe => {
  let d = FOES[kind]
  let hp = Math.round(d.hp * (1 + 0.3 * (level - 1)))
  return {
    i,
    kind,
    title: d.title,
    hp,
    max: hp,
    pace: d.pace,
    chance: Math.min(80, d.chance + 3 * (level - 1)),
    per: d.per + (level - 1),
    pips: d.pips,
    stun: false,
  }
}

let fightAt = (s: State, by: Hero, site: Site) => {
  let members = s.heroes.filter((h) =>
    h.since < s.day && (h === by || distance(h.at, site.at) <= 1)
  ).map((h) => h.k)
  let pack = [...PACKS[site.kind] ?? ['wolf']]
  if (members.length >= 3 && site.kind !== 'ram') pack.push(pack[0])
  if (site.kind === 'cloudhold' && members.length >= 2) pack.push('crow')
  let level = site.kind === 'cloudhold' ? 3 : site.level
  let foes = pack.map((kind, i) => scaled(kind, level, i))
  let order: Actor[] = [
    ...members.map((k) => ({ side: 'hero' as const, k })),
    ...foes.map((f) => ({ side: 'foe' as const, i: f.i })),
  ].sort((a, b) => speed(s, foes, b) - speed(s, foes, a))
  s.phase = 'fight'
  s.fight = {
    at: site.at,
    site: site.kind,
    by: by.k,
    foes,
    members,
    order,
    next: 0,
    round: 1,
    guard: {},
    hand: null,
  }
  let names = members.map((k) => s.heroes[k].name)
  say(
    s,
    `${foes.map((f) => f.title).join(', ')}! ${names.join(' and ')} stand${
      names.length === 1 ? 's' : ''
    } to fight.`,
    undefined,
    'bad',
  )
  turnBegins(s)
}
let speed = (s: State, foes: Foe[], a: Actor) =>
  a.side === 'hero'
    ? statOf(s.heroes[a.k], 'pace') + 0.5 - a.k * 0.01
    : foes[a.i].pace - a.i * 0.01

/** A hero's guard lasts until their own next turn. */
let turnBegins = (s: State) => {
  let f = s.fight!
  let a = actor(f, s)
  if (!a) return
  f.next = f.order.indexOf(a)
  if (a.side === 'hero') delete f.guard[a.k]
}

let passFightTurn = (s: State) => {
  let f = s.fight
  if (!f || s.phase !== 'fight') return
  if (f.foes.every((x) => x.hp <= 0)) return won(s)
  if (f.members.every((k) => s.heroes[k].out)) return lost(s)
  let before = f.next
  f.next = (f.next + 1) % f.order.length
  if (f.next <= before) f.round++
  turnBegins(s)
}

let won = (s: State) => {
  let f = s.fight!
  let xp = f.foes.reduce((n, x) => n + FOES[x.kind].xp, 0)
  let stamps = f.foes.reduce((n, x) => n + FOES[x.kind].stamps, 0)
  s.stamps += stamps
  for (let k of f.members) {
    let h = s.heroes[k]
    if (h.out) {
      h.out = false
      h.hp = 1
    }
    h.xp += xp
    settle(h)
  }
  s.cleared.add(key(f.at))
  s.fight = null
  if (f.site === 'cloudhold') {
    s.phase = 'won'
    s.active = -1
    say(
      s,
      `The Whiteout breaks over Cloudhold. The last sack is delivered on day ${s.day}!`,
      undefined,
      'good',
    )
    return
  }
  s.phase = 'travel'
  say(
    s,
    `Victory: +${stamps} stamps and ${xp} experience each.`,
    undefined,
    'good',
  )
  s.taken.add(f.by)
  nextHero(s)
}

let lost = (s: State) => {
  let f = s.fight!
  s.fight = null
  let others = s.heroes.filter((h) =>
    !f.members.includes(h.k) && h.since < s.day
  )
  if (!others.length) {
    s.phase = 'lost'
    s.active = -1
    say(
      s,
      'The party falls in the snow. The mail will not reach Cloudhold this year.',
      undefined,
      'bad',
    )
    return
  }
  s.phase = 'travel'
  s.stamps = Math.max(0, s.stamps - 15)
  for (let k of f.members) {
    let h = s.heroes[k]
    h.out = false
    h.hp = Math.ceil(h.max / 2)
    h.at = LOWVALE
    h.from = LOWVALE
  }
  say(
    s,
    'Herders carry the fallen back to Lowvale. The party pays them 15 stamps.',
    undefined,
    'bad',
  )
  s.taken.add(f.by)
  nextHero(s)
}

/** A hero gains a level for each threshold crossed: more health, sharper. */
let settle = (h: Hero) => {
  let level = levelOf(h.xp)
  if (level > h.level) {
    let max = maxOf(h.cls, level)
    h.hp += max - h.max
    h.max = max
    h.level = level
  }
}

/** How many pips a skill rolls for this hero now. */
export let pipsFor = (s: State, k: number, id: SkillId): number =>
  SKILLS[id].pips +
  (s.fight?.hand !== null && s.fight?.hand !== k && SKILLS[id].pips ? 1 : 0)

let skill = (s: State, t: Turn) => {
  let f = s.fight
  if (s.phase !== 'fight' || !f) refuse('There is no fight.')
  let a = actor(f!, s)
  if (a?.side !== 'hero') refuse('Wait for your turn.')
  let h = owned(s, t, a!.k)
  let id = t.skill as SkillId
  if (!CLASSES[h.cls].skills.includes(id)) refuse('Choose one of your skills.')
  let sk = SKILLS[id]
  if (sk.does === 'hand') {
    f!.hand = h.k
    say(s, `${h.name} gets ready to lend a hand.`)
    passFightTurn(s)
    return
  }
  let helped = f!.hand !== null && f!.hand !== h.k
  if (!!t.helped !== helped) refuse('The helping hand changed. Roll again.')
  if ((t.pips ?? []).length !== sk.pips + (helped ? 1 : 0)) {
    refuse('Roll the skill’s pips.')
  }
  nerveFor(s, t)
  if (helped) f!.hand = null
  let got = landed(t.pips), clean = got === t.pips!.length
  let amount = got * sk.per + (clean && sk.does !== 'guard' ? sk.per : 0)
  let roll = rollOf(s, t, h.name, sk.title, statOf(h, sk.stat), '')
  if (sk.does === 'hit' || sk.does === 'stun') {
    let foe = f!.foes[t.target ?? -1]
    if (!foe || foe.hp <= 0) refuse('Choose a foe.')
    let dmg = sk.does === 'stun' ? got : amount
    foe.hp = Math.max(0, foe.hp - dmg)
    if (sk.does === 'stun' && clean) foe.stun = true
    roll.says = foe.hp <= 0
      ? `${dmg} damage. ${foe.title} goes down!`
      : sk.does === 'stun'
      ? clean
        ? `${foe.title} is blinded and loses its turn.`
        : `${dmg} damage, but ${foe.title} blinks it off.`
      : got
      ? `${dmg} damage to ${foe.title}.`
      : 'A miss.'
  } else if (sk.does === 'all') {
    for (let foe of f!.foes) {
      if (foe.hp > 0) foe.hp = Math.max(0, foe.hp - amount)
    }
    roll.says = got ? `${amount} damage to every foe.` : 'The lantern sputters.'
  } else if (sk.does === 'heal') {
    let friend = hero(s, t.target ?? h.k)
    if (!f!.members.includes(friend.k)) refuse('They are not in this fight.')
    if (got) {
      friend.hp = Math.min(friend.max, friend.hp + amount)
      friend.out = false
    }
    roll.says = got
      ? `${friend.name} +${amount}${
        friend.hp === amount ? ', back on their feet' : ''
      }.`
      : 'The poultice spills.'
  } else {
    f!.guard[h.k] = got * sk.per + 1
    roll.says = `${h.name} braces: foes turn on them, and ${
      f!.guard[h.k]
    } of each blow is blocked.`
  }
  say(s, roll.says, roll, got ? 'good' : 'bad')
  passFightTurn(s)
}

let flee = (s: State, t: Turn) => {
  let f = s.fight
  if (s.phase !== 'fight' || !f) refuse('There is no fight.')
  let a = actor(f!, s)
  if (a?.side !== 'hero') refuse('Wait for your turn.')
  let h = owned(s, t, a!.k)
  if ((t.pips ?? []).length !== 2) refuse('Fleeing is a two-pip Pace roll.')
  let roll = rollOf(s, t, h.name, 'Flee', statOf(h, 'pace'), '')
  if (landed(t.pips)) {
    roll.says = 'The party scrambles back the way it came.'
    say(s, roll.says, roll, 'good')
    for (let k of f!.members) {
      let m = s.heroes[k]
      if (m.out) {
        m.out = false
        m.hp = 1
      }
      if (same(m.at, f!.at)) m.at = m.from
    }
    s.fight = null
    s.phase = 'travel'
    s.taken.add(f!.by)
    nextHero(s)
    return
  }
  roll.says = 'No way out!'
  say(s, roll.says, roll, 'bad')
  passFightTurn(s)
}

/** Who a foe goes for: a bracing guide first, else whoever the dice pick. */
export let foeTarget = (s: State, random: () => number): number => {
  let f = s.fight!
  let up = f.members.filter((k) => !s.heroes[k].out)
  let guard = up.find((k) => f.guard[k])
  if (guard !== undefined) return guard
  let weakest =
    [...up].sort((a, b) =>
      s.heroes[a].hp / s.heroes[a].max - s.heroes[b].hp / s.heroes[b].max
    )[0]
  return random() < 0.4 ? weakest : up[Math.floor(random() * up.length)]
}

let foeTurn = (s: State, t: Turn) => {
  let f = s.fight
  if (s.phase !== 'fight' || !f) refuse('There is no fight.')
  let a = actor(f!, s)
  if (a?.side !== 'foe' || a.i !== t.foe) refuse('Not this foe’s turn.')
  let foe = f!.foes[a.i]
  if (foe.stun) {
    foe.stun = false
    say(s, `${foe.title} stumbles, blinded, and loses its turn.`)
    passFightTurn(s)
    return
  }
  let target = hero(s, t.target ?? -1)
  if (!f!.members.includes(target.k) || target.out) {
    refuse('Choose a standing hero.')
  }
  if ((t.pips ?? []).length !== foe.pips) refuse('Roll the foe’s pips.')
  let got = landed(t.pips)
  let blow = got * foe.per + (got === foe.pips ? foe.per : 0)
  let blocked = Math.min(blow, f!.guard[target.k] ?? 0)
  let dmg = blow - blocked
  target.hp = Math.max(0, target.hp - dmg)
  if (target.hp === 0) target.out = true
  let roll: Roll = {
    n: s.n,
    who: foe.title,
    what: `goes for ${target.name}`,
    chance: foe.chance,
    pips: t.pips!,
    locked: false,
    helped: false,
    says: target.out
      ? `${dmg} damage. ${target.name} falls!`
      : dmg
      ? `${dmg} damage to ${target.name}${
        blocked ? ` (${blocked} blocked)` : ''
      }.`
      : blocked
      ? `${target.name} blocks it all.`
      : `${target.name} dodges.`,
  }
  say(s, roll.says, roll, dmg ? 'bad' : 'good')
  if (foe.kind === 'whiteout') return
  passFightTurn(s)
}

/** After its blow the Whiteout's gale sweeps every standing hero. */
let gale = (s: State, t: Turn) => {
  let f = s.fight
  if (s.phase !== 'fight' || !f) refuse('There is no fight.')
  let a = actor(f!, s)
  if (a?.side !== 'foe' || f!.foes[a.i].kind !== 'whiteout') {
    refuse('No gale now.')
  }
  let targets = t.targets ?? []
  let pips = t.pips ?? []
  if (targets.length !== pips.length) refuse('A pip for each hero.')
  let hurt: string[] = []
  targets.forEach((k, i) => {
    let h = hero(s, k)
    if (!pips[i] || h.out) return
    h.hp = Math.max(0, h.hp - 2)
    if (!h.hp) h.out = true
    hurt.push(h.name)
  })
  say(
    s,
    hurt.length
      ? `The gale howls: ${hurt.join(', ')} −2.`
      : 'The gale howls past.',
    undefined,
    hurt.length ? 'bad' : 'good',
  )
  passFightTurn(s)
}

// ---------- the worker's side ----------

/** What a page asks the room to do. */
export type Action =
  | { kind: 'pick'; cls: Cls; name?: string }
  | { kind: 'start' }
  | { kind: 'move'; path: Hex[] }
  | { kind: 'camp' }
  | { kind: 'event'; lock?: boolean }
  | { kind: 'buy'; item: ItemId }
  | { kind: 'use'; item: ItemId; target?: number }
  | { kind: 'end' }
  | { kind: 'skip' }
  | { kind: 'skill'; skill: SkillId; target?: number; lock?: boolean }
  | { kind: 'flee' }

export let turnsOf = (rows: Bundle[]): Turn[] =>
  rows.flatMap((r) => r.trek_turn ? [r.trek_turn as Turn] : [])

let rolled = (
  count: number,
  chance: number,
  random: () => number,
  lock = false,
) =>
  Array.from(
    { length: count },
    (_, i) => (lock && i === 0) || random() * 100 < chance,
  )

/** The rows an action writes: its own turn, the foes' answers, and the next
 * hero's Pace roll. Each turn's row is new, so of two answers to the same
 * moment only the first lands. */
export let act = (
  member: Seat,
  seats: string[],
  rows: Bundle[],
  action: Action,
  random: () => number,
): Bundle[] => {
  let s = replay(member.room, turnsOf(rows))
  let written: Turn[] = []
  let push = (t: Omit<Turn, 'room' | 'n'>) => {
    let turn = { ...t, room: member.room, n: s.n } as Turn
    apply(s, turn)
    written.push(turn)
  }
  let seat = member.seat
  let k = current(s)
  let me = k >= 0 ? s.heroes[k] : undefined
  switch (action?.kind) {
    case 'pick':
      push({
        kind: 'pick',
        seat,
        cls: action.cls,
        name: String(action.name ?? ''),
      })
      break
    case 'start':
      if (!s.heroes.some((h) => h.seat === seat)) refuse('Pick a hero first.')
      push({ kind: 'start', seat })
      break
    case 'move':
      push({ kind: 'move', seat, hero: k, path: action.path })
      break
    case 'camp':
    case 'end':
      push({ kind: action.kind, seat, hero: k })
      break
    case 'event': {
      let e = me && eventOf(siteHere(s, me.at)?.kind)
      if (!me || !e) refuse('Nothing here to try.')
      push({
        kind: 'event',
        seat,
        hero: k,
        locked: !!action.lock,
        pips: rolled(e!.pips, statOf(me!, e!.stat), random, action.lock),
      })
      break
    }
    case 'buy':
      push({ kind: 'buy', seat, hero: k, item: action.item })
      break
    case 'use':
      push({
        kind: 'use',
        seat,
        hero: k,
        item: action.item,
        target: action.target,
      })
      break
    case 'skip':
      if (seat !== seats[0]) refuse('Only the host can move a turn on.')
      push({ kind: 'skip', seat })
      break
    case 'skill': {
      let sk = SKILLS[action.skill]
      if (!me || !sk) refuse('Choose a skill.')
      let helped = !!s.fight && s.fight.hand !== null && s.fight.hand !== k &&
        sk.pips > 0
      push({
        kind: 'skill',
        seat,
        hero: k,
        skill: action.skill,
        target: action.target,
        locked: !!action.lock && sk.pips > 0,
        helped,
        pips: rolled(
          sk.pips + (helped ? 1 : 0),
          statOf(me!, sk.stat),
          random,
          action.lock && sk.pips > 0,
        ),
      })
      break
    }
    case 'flee':
      if (!me) refuse('Not now.')
      push({
        kind: 'flee',
        seat,
        hero: k,
        pips: rolled(2, statOf(me!, 'pace'), random),
      })
      break
    default:
      refuse('Choose something to do.')
  }
  // The foes answer, and the next hero rolls for Pace, in the same batch.
  for (let guard = 0; guard < 64; guard++) {
    if (s.phase === 'fight' && s.fight) {
      let a = actor(s.fight, s)
      if (a?.side !== 'foe') break
      let foe = s.fight.foes[a.i]
      if (foe.stun) {
        push({ kind: 'foe', foe: a.i })
        continue
      }
      push({
        kind: 'foe',
        foe: a.i,
        target: foeTarget(s, random),
        pips: rolled(foe.pips, foe.chance, random),
      })
      if (foe.kind === 'whiteout' && s.phase === 'fight') {
        let up = s.fight!.members.filter((m) => !s.heroes[m].out)
        push({ kind: 'gale', targets: up, pips: rolled(up.length, 40, random) })
      }
    } else if (s.phase === 'travel' && s.active >= 0 && !s.pace) {
      let h = s.heroes[s.active]
      push({
        kind: 'pace',
        hero: h.k,
        pips: rolled(PACE_PIPS, statOf(h, 'pace'), random),
      })
    } else break
  }
  return written.map(rowOf)
}

/** A turn as the row that keeps it, new or refused. */
export let rowOf = (t: Turn): Bundle => ({
  entity: { eid: uuidOf(`highpass/${t.room}/turn/${t.n}`) },
  trek_turn: t,
  $was: { trek_turn: { n: null } },
} as Bundle)

/** The rows a room shows its seats: its turns and who is here. */
export let line = (room: string): string =>
  `.trek_turn.room=${room}|.trek_here.room=${room}`

/** A seat's presence as the room passes it on: which hex it points at. */
export let relay = (member: Seat, bundle: Bundle): Bundle | undefined => {
  let here = bundle.trek_here as { aim?: unknown } | undefined
  if (!here) return
  let aim = Array.isArray(here.aim) && here.aim.length === 2 &&
      here.aim.every((n) => Number.isInteger(n)) && inside(here.aim as Hex)
    ? here.aim as Hex
    : null
  return {
    entity: { eid: member.seat },
    trek_here: { room: member.room, seat: member.seat, aim },
  } as Bundle
}

export { CLOUDHOLD, LOWVALE }
