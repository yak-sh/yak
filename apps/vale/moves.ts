// The two main moves a hero fights with. Each family of weapon starts with a
// pair (abilities.ts `GIVES`) and may offer more: an ability naming the
// `weapon` with no `slot`, free to choose or waiting on a `skill`. By a
// village's fire a hero chooses two of them for the weapon in hand, and a
// `loadout` row keeps the pair for that weapon. The other hand's ability is
// not chosen here: it comes with what is held there.
//
// A pair counts only while every move in it can be used: its skill is known,
// and what it uses (a trap to spring, a counter to spend) comes from a move
// on the bar. A pair that stops counting, after a respec or with the shield
// put away, leaves the weapon its first pair until it counts again. What a
// move uses is read from its row, before any skill, so learning a skill never
// takes a move away; what it sets up is read as the hero does it.
import {
  ABILITIES,
  abilitiesOf,
  type Ability,
  familyOf,
  GIVES,
  OFF,
} from './abilities.ts'
import {
  type AnchorKind,
  type Effect,
  effect,
  type When,
} from './ability-effects.ts'
import type { Worn } from './gear.ts'
import { ITEMS } from './items.ts'
import { formOf, SKILLS } from './skills.ts'

export type Pair = [string, string]

/** The two moves chosen for a family of weapon, and when. */
export type Loadout = { weapon: string; pair: Pair; at: number }

type Need = AnchorKind | When

// What a move that sets each up does, for when no move here has a name.
let SETS: Record<Need, string> = {
  trap: 'leaves a trap',
  thread: 'leaves a thread',
  decoy: 'leaves a decoy',
  banner: 'leaves a banner',
  grove: 'leaves a grove',
  fault: 'opens a fault',
  countered: 'readies a counter',
  bleeding: 'makes foes bleed',
  slowed: 'slows foes',
  held: 'stuns foes',
}

let all = (a?: Ability): Effect[] =>
  (a?.effects ?? []).flatMap((e): Effect[] =>
    e.kind == 'area' ? [e, ...e.effects] : [e]
  )

/** Whether an ability does nothing without an anchor to use: it runs back to
 * one, or strikes only from them. One that leaves the same kind is never
 * stuck: with none standing it leaves its first. */
export let bound = (a: Ability): boolean => {
  let r = effect(a.effects, 'reclaim')
  return !!r && effect(a.effects, 'plant')?.mark != r.mark &&
    (!!r.return || !!r.carry || a.shape == 'self' ||
      (a.shape == 'path' || a.shape == 'ally') && !effect(a.effects, 'dash'))
}

let uses = (a?: Ability): Need[] =>
  all(a).flatMap((e): Need[] =>
    e.kind == 'reclaim'
      ? bound(a!) ? [e.mark] : []
      : (e.kind == 'pull' || e.kind == 'push' || e.kind == 'bonus') && e.when
      ? [e.when]
      : e.kind == 'reap'
      ? ['bleeding']
      : []
  )

let sets = (a?: Ability): Need[] =>
  all(a).flatMap((e): Need[] =>
    e.kind == 'plant'
      ? [e.mark]
      : e.kind == 'guard' && e.counter
      ? ['countered']
      : e.kind == 'stun'
      ? ['held']
      : e.kind == 'bleed' || e.kind == 'dot'
      ? ['bleeding']
      : e.kind == 'debuff' && e.stat == 'speed'
      ? ['slowed']
      : []
  )

/** Every move a family of weapon offers: its first pair, then the free ones,
 * then those a skill teaches. */
export let offered = (family: string): string[] => {
  let first = (GIVES[family] ?? []).filter((id) => id)
  let more = Object.keys(ABILITIES).filter((id) =>
    ABILITIES[id].weapon == family && !first.includes(id)
  )
  let rank = (id: string) => `${ABILITIES[id].skill ? 1 : 0}${id}`
  return [...first, ...more.sort((a, b) => rank(a) < rank(b) ? -1 : 1)]
}

/** The skill a move waits on, as the board names it, or '' when it is free or
 * known. A weapon's first pair never waits. */
export let waits = (id: string, learned: string[]): string => {
  let a = ABILITIES[id]
  return !a?.skill || a.slot || learned.includes(a.skill)
    ? ''
    : SKILLS[a.skill]?.name ?? a.skill
}

/** Why a hero cannot fight with `pair`, beside the other hand's `off`, or ''
 * when they can.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { seedAbilities } from './abilities_fixture.ts'
 * seedAbilities()
 * assertEquals(barred('sword', ['lunge', 'cleave'], '', []), '')
 * assertEquals(barred('sword', ['lunge', 'lunge'], '', []), 'Choose two different moves.')
 * assertEquals(barred('sword', ['lunge', 'quake'], '', []), 'Quake needs another weapon.')
 * ```
 */
export let barred = (
  family: string,
  pair: Pair,
  off: string,
  learned: string[],
): string => {
  if (pair[0] == pair[1]) return 'Choose two different moves.'
  let has = offered(family)
  let ready = [...pair, off].flatMap((id) => sets(formOf(id, learned)))
  for (let id of pair) {
    let name = ABILITIES[id]?.name ?? 'That move'
    if (!has.includes(id)) return `${name} needs another weapon.`
    let skill = waits(id, learned)
    if (skill) return `Needs ${skill} first.`
    let need = uses(ABILITIES[id]).find((n) => !ready.includes(n))
    if (!need) continue
    let by = has.filter((o) =>
      o != id && sets(formOf(o, learned)).includes(need)
    ).map((o) => ABILITIES[o].name)
    return `${name} needs ${
      by.length ? by.join(' or ') : `a move that ${SETS[need]}`
    } beside it.`
  }
  return ''
}

/** `pair` with `id` in `slot`, 1 or 2; one already in the other slot trades
 * places.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(paired(['a', 'b'], 2, 'c'), ['a', 'c'])
 * assertEquals(paired(['a', 'b'], 1, 'b'), ['b', 'a'])
 * ```
 */
export let paired = ([a, b]: Pair, slot: number, id: string): Pair =>
  slot == 1 ? [id, id == b ? a : b] : [id == a ? b : a, id]

/** The abilities on the bar's three slots: the pair last chosen for the weapon
 * in hand while it counts, or else its first pair, then the other hand's. */
export let movesOf = (
  worn: Worn,
  loadouts: Loadout[],
  learned: string[],
): string[] => {
  let family = familyOf(worn)
  let last = loadouts.filter((l) => l.weapon == family)
    .sort((a, b) => a.at - b.at || (`${a.pair}` < `${b.pair}` ? -1 : 1)).at(-1)
  let off = OFF[ITEMS[worn.off?.kind ?? '']?.family ?? ''] ?? ''
  return last && !barred(family, last.pair, off, learned)
    ? [...last.pair, off]
    : abilitiesOf(worn)
}
