// What a hero can do beyond a plain blow. Each family of weapon gives two
// abilities, which a hero may change for others it offers (moves.ts), and
// what is held in the other hand one more, so a hero's abilities are what
// they carry: sword and shield cleave, lunge and block; staff and tome blaze,
// ward and mend; a dagger in each hand flurry, shadowstep and crosscut. An
// ability is a row: the shape of what it takes, how hard it lands, what else
// it does, and how soon it can be done again. The authored rows live in
// seed/abilities/ and each page watches them in the store. strike.ts finds
// what an ability takes; play.ts does it, on the hero's own page, the way it
// does a blow.
//
// The shapes: `one` lands on the creature it was aimed at, and waits for one
// in reach; an `arc` sweeps everything before the hero; a `ring` takes
// everything about them; a `burst` lands on the creature aimed at and
// everything about it; `self` takes nothing, and does its work on the hero; a
// `path` takes what it crosses, where the hero dashed or about the anchors it
// uses (strike.ts `zonesOf`); `ally` helps another hero near, or else the hero.
//
// Its short description comes from the row; its effects are named from the
// current numbers (`does`), including what a skill changed.
import { comp, str } from './bundle.ts'
import { type Effect, effect } from './ability-effects.ts'
import { lasting } from './status.ts'
import type { Glyph } from './glyphs.ts'
import { ITEMS } from './items.ts'
import type { Worn } from './gear.ts'
import type { Bundle } from './net.ts'

export type Shape = 'one' | 'arc' | 'ring' | 'burst' | 'self' | 'path' | 'ally'

/** How a hero moves as they do it: their weapon's own blow, a turn all the
 * way round, the other hand raised, both hands up, or both blades across the
 * foe at once. */
export type Pose = 'swing' | 'spin' | 'guard' | 'cast' | 'cross'

export type SpellElement = 'fire' | 'earth' | 'shadow' | 'light' | 'life'

export type Ability = {
  /** The visual language of this ability's cast and landing. */
  element?: SpellElement
  name: string
  icon: Glyph
  /** A short description of the move, without stats; `does` adds its effects. */
  description: string
  /** Which held item grants it, and its position in that weapon's first
   * pair; one with no position is offered in place of either (moves.ts). */
  weapon?: string
  slot?: number
  /** the skill a hero must know to choose it, when not free */
  skill?: string
  offhand?: string
  shape: Shape
  pose: Pose
  /** metres past the weapon's reach for `one` and `arc`; the radius of a
   * `ring` or a `burst`, half the width of a `path`, how near an `ally` is */
  far?: number
  /** how far either side of ahead an `arc` takes, in radians */
  arc?: number
  /** how many shots it looses, over where it lands */
  shots?: number
  /** What happens to the hero or to each creature the shape takes. */
  effects: Effect[]
  /** how long it keeps the weapon busy, in ms, when not its pace */
  time?: number
  /** ms before it can be done again */
  cool: number
  /** the colour of its dust and light, when not the dust's own */
  tint?: number
}

/** A bleed or a burn lands this many times, a second apart, and a ward lasts
 * this long, in ms (play.ts does them). */
export let BLEEDS = 4
export let WARD = 8000

/** Who does an ability: how hard their blow lands before the dice (rules.ts
 * `blowOf`), and the most health they can have. */
export type Doer = { blow: number; max: number }

/** A span in ms, as a person reads it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals([1500, 18000, 8000].map(secs), ['1.5 s', '18 s', '8 s'])
 * ```
 */
export let secs = (ms: number): string => `${+(ms / 1000).toFixed(1)} s`

/** What `a` does, done by `d`, with its numbers, and what else a skill made
 * it do: pass the ability as their skills make it (skills.ts `formOf`).
 *
 * ```ts
 * import { assertEquals, assertMatch, assertNotMatch } from '@std/assert'
 * import { seedAbilities } from './abilities_fixture.ts'
 * import { formOf } from './skills.ts'
 * seedAbilities()
 * let d = { blow: 20, max: 120 }
 * assertEquals(does(ABILITIES.mend, d), 'Read a word of healing. Restores 36 Health · 18 Healing over 5 s.')
 * // Kindness mends nearer half and drives foes back, and Mend says so.
 * assertEquals(does(formOf('mend', ['kindness'])!, d), 'Read a word of healing. 4 m radius · Pushes foes 4 m · Restores 54 Health · 18 Healing over 5 s.')
 * assertEquals(
 *   does(ABILITIES.rend, d),
 *   'A deep cut. 28 Damage · 32 Bleed Damage over 4 s.',
 * )
 * // Earthbreaker's Crush leaves the foe senseless and opens a fault; the plain one does neither.
 * assertEquals(does(ABILITIES.crush, d), 'An enormous overhead blow. 52 Damage.')
 * assertEquals(
 *   does(formOf('crush', ['earthbreaker'])!, d),
 *   'An enormous overhead blow. 64 Damage · 1.5 s Stun · Leaves a fault for 20 s · Up to 2 faults.',
 * )
 * // A Lunge that misses is given back, and Relentless readies one that
 * // kills; Lunge says so.
 * assertNotMatch(does(ABILITIES.lunge, d), /kill/)
 * assertMatch(does(ABILITIES.lunge, d), /misses/)
 * assertMatch(does(formOf('lunge', ['relentless'])!, d), /killing blow/)
 * assertNotMatch(does(ABILITIES.crush, d), /again/)
 * ```
 */
export let does = (a: Ability, d: Doer): string => {
  let effects = abilityStats(a, d)
  let when = [
    effect(a.effects, 'renew') && 'after a killing blow',
    effect(a.effects, 'refund') && 'if it misses',
  ].filter(Boolean)
  let intro = (a.description?.trim() || a.name).replace(/[.!?]+$/, '')
  return `${intro}.${effects.length ? ` ${effects.join(' · ')}.` : ''}` +
    (when.length ? ` Ready again at once ${when.join(', or ')}.` : '')
}

/** A displayed ability number, with whether increasing it improves the move. */
export type AbilityNumber = {
  key: string
  n: number
  text: string
  more: boolean
}

/** One effect's words and calculated numbers, shared by descriptions and previews. */
export type AbilityLine = { key: string; parts: (string | AbilityNumber)[] }

let WHEN = { bleeding: 'bleeding', slowed: 'slowed', held: 'stunned' }

/** Named effects with their numbers intact, so previews can compare the values
 * that combat uses without interpreting their displayed words. */
export let abilityLines = (a: Ability, d: Doer): AbilityLine[] => {
  let damage = effect(a.effects, 'damage')
  let bleed = effect(a.effects, 'bleed')
  let stun = effect(a.effects, 'stun')
  let dash = effect(a.effects, 'dash')
  let guard = effect(a.effects, 'guard')
  let ward = effect(a.effects, 'ward')
  let heal = effect(a.effects, 'heal')
  let reap = effect(a.effects, 'reap')
  let num = (key: string, n: number, text = String(n)): AbilityNumber => ({
    key,
    n,
    text,
    more: true,
  })
  let span = (ms: number, more = true) => ({
    ...num('duration', ms, secs(ms)),
    more,
  })
  let rows: AbilityLine[] = []
  let add = (key: string, ...parts: AbilityLine['parts']) =>
    rows.push({ key, parts })
  if (damage?.hits && damage.hits > 1) {
    add('hits', num('hits', damage.hits), ' hits')
  }
  if (damage) {
    add(
      'damage',
      num('damage', Math.round(d.blow * damage.scale)),
      ` Damage${damage.hits && damage.hits > 1 ? ' each' : ''}`,
    )
  }
  if (a.arc) {
    add('arc', num('arc', Math.round((a.arc * 360) / Math.PI)), '° arc')
  }
  if (a.far) {
    if (a.shape == 'ring' || a.shape == 'burst') {
      add('far', num('far', a.far), ' m radius')
    } else if (a.shape == 'path') {
      add('far', 'Cuts ', num('far', a.far), ' m either side')
    } else if (a.shape == 'ally') {
      add(
        'far',
        'An ally within ',
        num('far', a.far),
        guard ? ' m, and yourself' : ' m, or yourself',
      )
    } else add('far', 'Extends reach by ', num('far', a.far), ' m')
  }
  if (dash) {
    add(
      'dash',
      num('metres', dash.metres),
      dash.away ? ' m leap away' : ' m dash',
    )
  }
  if (stun) add('stun', span(stun.ms), ' Stun')
  if (bleed) {
    add(
      'bleed',
      num('damage', Math.round((d.blow * bleed.scale) / BLEEDS) * BLEEDS),
      ` ${a.element == 'fire' ? 'Burn' : 'Bleed'} Damage over `,
      span(BLEEDS * 1000),
    )
  }
  if (guard) add('guard', span(guard.ms), ' Guard')
  if (guard?.counter) {
    add('counter', 'A blocked bite readies a counter for ', span(guard.counter))
  }
  let plant = effect(a.effects, 'plant')
  let reclaim = effect(a.effects, 'reclaim')
  let bonus = effect(a.effects, 'bonus')
  if (plant) {
    add('plant', `Leaves a ${plant.mark} for `, span(plant.ms))
    if ((plant.most ?? 1) > 1) {
      add('most', 'Up to ', num('most', plant.most!), ` ${plant.mark}s`)
    }
    if (plant.wire) {
      add(
        'wire',
        num('wire', plant.wire),
        ' m wire across your path stuns what crosses it',
      )
    }
    if (plant.ends) add('ends', `Leaves a second ${plant.mark} where you land`)
    if (plant.lure) {
      add('lure', 'Draws creatures within ', num('lure', plant.lure), ' m')
    }
  }
  if (reclaim) {
    add(
      'reclaim',
      reclaim.return
        ? `Returns to your ${reclaim.mark}`
        : reclaim.carry
        ? `Moves your ${reclaim.mark} to you`
        : !dash && reclaim.keep
        ? `Needs your ${reclaim.mark}, and leaves it standing`
        : !dash && (a.shape == 'ally' || a.shape == 'self')
        ? `Uses up your ${reclaim.mark}`
        : a.shape == 'ally'
        ? `Runs to your ${reclaim.mark} with no ally near`
        : `Strikes from your ${reclaim.mark}`,
      ...(reclaim.radius
        ? [', ', num('radius', reclaim.radius), ' m around it']
        : []),
    )
  }
  for (let kind of ['pull', 'push'] as const) {
    let e = effect(a.effects, kind)
    if (!e) continue
    add(
      kind,
      kind == 'pull' ? 'Pulls ' : 'Pushes ',
      e.when && e.when != 'countered' ? `${WHEN[e.when]} foes ` : 'foes ',
      num('metres', e.metres),
      ` m${e.when == 'countered' ? ' after a block' : ''}`,
    )
  }
  if (bonus) {
    add(
      'bonus',
      '+',
      num('damage', Math.round(d.blow * bonus.scale)),
      bonus.when == 'countered'
        ? ' Damage after a block'
        : ` Damage to ${WHEN[bonus.when]} foes`,
    )
  }
  if (ward) {
    add(
      'ward',
      'Absorbs ',
      num('damage', Math.round(d.max * ward.share)),
      ' Damage for ',
      span(WARD),
    )
  }
  if (heal) {
    add(
      'heal',
      'Restores ',
      num('health', Math.round(d.max * heal.share)),
      ' Health',
    )
  }
  if (reap) {
    add(
      'reap',
      'Ends bleeding, restoring ',
      num('health', Math.round(d.max * reap.share)),
      ' Health for each foe',
    )
  }
  for (let e of a.effects.filter(lasting)) {
    if (e.kind == 'dot') {
      add(
        'dot',
        num('damage', Math.round(d.blow * e.scale)),
        ' Damage over ',
        span(e.ms, false),
      )
    } else if (e.kind == 'hot') {
      add(
        'hot',
        num('health', Math.round(d.max * e.share)),
        ' Healing over ',
        span(e.ms, false),
      )
    } else {
      add(
        `${e.kind}:${e.stat}`,
        e.kind == 'buff' ? '+' : '-',
        num('share', Math.round(e.share * 100)),
        `% ${e.stat} for `,
        span(e.ms),
      )
    }
  }
  for (let e of a.effects.filter((e) => e.kind == 'area')) {
    let nested = abilityLines({
      ...a,
      far: undefined,
      arc: undefined,
      effects: e.effects,
    }, d)
    add(
      'area',
      num('radius', e.radius),
      ' m ground area for ',
      span(e.ms),
      ': ',
      ...nested.flatMap((line, i) => [
        ...(i ? [', '] : []),
        ...line.parts.map((part) =>
          typeof part == 'string'
            ? part
            : { ...part, key: `${line.key}:${part.key}` }
        ),
      ]),
      ' per pulse',
    )
  }
  if (damage?.sure) {
    add(
      'sure',
      num(
        'sure',
        1,
        damage.hits && damage.hits > 1
          ? 'Final hit is a great blow'
          : 'Always a great blow',
      ),
    )
  }
  return rows
}

/** Named effect lines, shared by ability descriptions and skill previews. */
export let abilityStats = (a: Ability, d: Doer): string[] =>
  abilityLines(a, d).map((line) =>
    line.parts.map((part) => typeof part == 'string' ? part : part.text).join(
      '',
    )
  )

/** How an ability's blow went, as far as its cooldown cares: it felled what
 * it struck, or it took nothing it was aimed at. */
export type Went = 'kill' | 'miss'

/** Whether an ability is ready again at once, as its blow went: after a
 * killing blow, one a skill renews (`renew`); after a miss, one that gives
 * its cooldown back (`refund`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { changed } from './ability-effects.ts'
 * import { seedAbilities } from './abilities_fixture.ts'
 * seedAbilities()
 * let a = ABILITIES.crush
 * let went = (b: Ability) => [again(b, 'kill'), again(b, 'miss')]
 * assertEquals(went(a), [false, false])
 * assertEquals(went({ ...a, effects: changed(a.effects, [{ kind: 'renew' }]) }), [true, false])
 * assertEquals(went({ ...a, effects: changed(a.effects, [{ kind: 'refund' }]) }), [false, true])
 * ```
 */
export let again = (a: Ability, went: Went): boolean =>
  !!effect(a.effects, went == 'kill' ? 'renew' : 'refund')

// All page consumers read the same current Store design index. A watch
// replaces it, so new abilities and changes to existing ones take effect.
export let ABILITIES: Record<string, Ability> = {}
export let GIVES: Record<string, string[]> = {}
export let OFF: Record<string, string> = {}
let installed: Bundle[] | undefined

/** Install the store's current ability designs and their equipment grants.
 * The same rows again keep the index. */
export let useAbilities = (rows: Bundle[]) => {
  if (rows == installed) return
  installed = rows
  let next = Object.fromEntries(rows.flatMap((row) => {
    let design = comp(row, 'ability_design'), kind = str(design.kind)
    let ability = Object.fromEntries(
      Object.entries(design).filter(([, value]) => value != null),
    ) as Ability
    return kind ? [[kind, ability]] : []
  })) as Record<string, Ability>
  ABILITIES = next
  GIVES = {}
  OFF = {}
  for (let [kind, ability] of Object.entries(ABILITIES)) {
    if (ability.weapon && ability.slot) {
      let granted = GIVES[ability.weapon] ??= []
      granted[ability.slot - 1] = kind
    }
    if (ability.offhand) OFF[ability.offhand] = kind
  }
}

/** The family of weapon whose moves a hero wearing `worn` has: their fists',
 * with none in hand. */
export let familyOf = (worn: Worn): string => {
  let family = ITEMS[worn.main?.kind ?? '']?.family ?? ''
  return GIVES[family] ? family : 'fists'
}

/** The abilities what a hero wears gives them, on the bar's three slots,
 * before they choose others (moves.ts `movesOf`): the weapon's two, then the
 * other hand's; empty where nothing gives one.
 *
 * ```ts
 * import { seedItems } from './items_fixture.ts'
 * import { seedAbilities } from './abilities_fixture.ts'
 * seedItems()
 * seedAbilities()
 * import { assertEquals } from '@std/assert'
 * import { ITEMS } from './items.ts'
 * let worn = (...kinds: string[]) =>
 *   abilitiesOf(Object.fromEntries(
 *     kinds.map((kind) => [ITEMS[kind].slot!, { eid: kind, kind, n: 1 }]),
 *   ))
 * assertEquals(worn('sword1', 'shield1'), ['cleave', 'lunge', 'block'])
 * assertEquals(worn('bow2'), ['volley', 'pin', ''])
 * assertEquals(worn('tome1'), ['haymaker', '', 'mend'])
 * // A quest's blade gives what its family gives.
 * assertEquals(worn('blade5'), ['blaze', 'ward', ''])
 * // A dagger in each hand: the second gives its own.
 * assertEquals(
 *   abilitiesOf({
 *     main: { eid: 'a', kind: 'dagger2', n: 1 },
 *     off: { eid: 'b', kind: 'dagger1', n: 1 },
 *   }),
 *   ['flurry', 'shadowstep', 'crosscut'],
 * )
 * ```
 */
export let abilitiesOf = (worn: Worn): string[] => {
  let [a = '', b = ''] = GIVES[familyOf(worn)] ?? []
  return [a, b, OFF[ITEMS[worn.off?.kind ?? '']?.family ?? ''] ?? '']
}
