// How a blow finds its foe. What my next blow or ability would take is worked
// out once a frame (`aimOf`): the pale mark shows it, and whatever I do is
// aimed at it while it is in that act's reach (`aimFor`), so the creature
// marked is the one struck. The hero turns toward it as they do it. A blow
// lands a moment into the swing (`LAND`), on what it was aimed at while that
// is in its reach and arc, or else on the nearest that is (gear.ts `Kit`); a
// shot is loosed then at the creature it was aimed at, and lands when it gets
// there (play.ts `FLIGHT`). An ability takes what its shape covers (`takenBy`).
import {
  aimOf as chooseAim,
  takenBy as coverTargets,
  type Zone,
} from '@yaks/game'
import type { Point } from '@yaks/stage/aim'
import type { Ability } from './abilities.ts'
import { effect } from './ability-effects.ts'
import { sizeOf } from './figure.ts'
import type { Kit } from './gear.ts'

/** A creature, as far as a blow cares: where it is, and how near. */
export type Mark = {
  eid: string
  /** the creature it is (beasts.ts) */
  beast: string
  down: boolean
  /** metres, middle to middle */
  near: number
  body: { x: number; z: number }
}

type Point2 = { x: number; z: number }
type Me = { x: number; z: number; yaw: number }

/** How far through a swing it lands, or is loosed. */
export let LAND = 0.33

let size = (m: Mark) => sizeOf(m.beast)
let off = (me: Me, m: Mark) => {
  let a = Math.atan2(m.body.x - me.x, m.body.z - me.z)
  return Math.abs(Math.atan2(Math.sin(a - me.yaw), Math.cos(a - me.yaw)))
}
let nearest = <M extends Mark>(ms: M[]) =>
  ms.reduce<M | null>((b, m) => !b || m.near < b.near ? m : b, null)
// How near a creature must be to be aimed at by an act that goes `far` past
// the weapon's reach: forgivingly, for a blade, as the hero steps into it.
let reach = (kit: Kit, far: number, m: Mark) =>
  far + (kit.shot ? 0 : 0.7) + kit.reach + size(m)

/** Whether an ability goes to one creature, and so needs one to aim at. */
export let aims = (a: Ability): boolean =>
  a.shape == 'one' || a.shape == 'burst'

// Whether an ability runs through what it is aimed at.
let runs = (a: Ability) => a.shape == 'path' && !!effect(a.effects, 'dash')

/** How far past the weapon's reach an ability goes to what it is aimed at:
 * a dash's length, or its own `far` for `one` or an `arc`. A `burst`'s `far`
 * is how wide it bursts, not how far it goes. */
export let farOf = (a: Ability): number =>
  effect(a.effects, 'dash')?.metres ??
    (a.shape == 'one' || a.shape == 'arc' ? a.far ?? 0 : 0)

/** What my next blow or ability would take, or none, worked out once a
 * frame for the mark and every act to share: of the creatures up and before
 * me, those in the shortest reach that has any, of a blow's and of each
 * ability in `acts` that goes to one creature (the ones ready, or under way),
 * and of those the nearest. The one aimed at last (`held`) keeps it until
 * another is a good deal nearer (`HOLD`).
 *
 * ```ts
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * import { assertEquals } from '@std/assert'
 * import { ABILITIES } from './abilities.ts'
 * import { HANDLES } from './arms.ts'
 * import { beastId } from './beasts.ts'
 * let slime = beastId('beast:slime')!
 * let at = (eid: string, x: number, z: number, beast = slime) =>
 *   ({ eid, beast, down: false, near: Math.hypot(x, z), body: { x, z } })
 * let kit = (family: string) => ({ ...HANDLES[family], family } as never)
 * let aim = (
 *   mobs: ReturnType<typeof at>[],
 *   family: string,
 *   held = '',
 *   acts: string[] = [],
 * ) =>
 *   aimOf(
 *     mobs,
 *     { x: 0, z: 0, yaw: 0 },
 *     kit(family),
 *     held,
 *     acts.map((id) => ABILITIES[id]),
 *   )?.eid ?? null
 * let mobs = [at('near', 0, 2), at('far', 0, 9), at('behind', 0, -1.5)]
 * // The nearest before me in reach, never one behind; a bow reaches further.
 * assertEquals(aim(mobs, 'sword'), 'near')
 * assertEquals(aim(mobs.slice(1), 'sword'), null)
 * assertEquals(aim(mobs.slice(1), 'bow'), 'far')
 * // A ready lunge reaches one further off.
 * assertEquals(aim([at('far', 0, 6)], 'sword', '', ['lunge']), 'far')
 * // What a blow reaches comes first: an aurochs at hand, before a hen a
 * // little nearer that only a lunge reaches.
 * let herd = [
 *   at('hen', 0, 3.2, beastId('beast:hen')!),
 *   at('aurochs', 1, 3.7, beastId('beast:aurochs')!),
 * ]
 * assertEquals(aim(herd, 'sword', '', ['lunge']), 'aurochs')
 * // The one aimed at holds until another is a good deal nearer.
 * let two = [at('a', 0, 3), at('b', 1, 2.6)]
 * assertEquals(aim(two, 'bow'), 'b')
 * assertEquals(aim(two, 'bow', 'a'), 'a')
 * assertEquals(aim([at('a', 0, 3), at('b', 0, 1.5)], 'bow', 'a'), 'b')
 * ```
 */
export let aimOf = <M extends Mark>(
  mobs: M[],
  me: Me,
  kit: Kit,
  held = '',
  acts: Ability[] = [],
  point?: Point,
  chosen = '',
): M | null =>
  chooseAim(
    mobs,
    me,
    kit,
    size,
    held,
    acts.filter((a) => aims(a) || runs(a)).map(farOf),
    point,
    chosen,
  )

/** What an act takes of the creature aimed at (`aimOf`): it, while it is in
 * the act's reach, a blow's or ability `a`'s, or else nothing.
 *
 * ```ts
 * import { seedAbilities } from './abilities_fixture.ts'
 * seedAbilities()
 * import { assertEquals } from '@std/assert'
 * import { ABILITIES } from './abilities.ts'
 * import { HANDLES } from './arms.ts'
 * let kit = (family: string) => ({ ...HANDLES[family], family } as never)
 * let m = { eid: 'm', beast: 'slime', down: false, near: 6, body: { x: 0, z: 6 } }
 * assertEquals(aimFor(m, kit('sword')), null)
 * assertEquals(aimFor(m, kit('sword'), ABILITIES.lunge), m)
 * assertEquals(aimFor(m, kit('sword'), ABILITIES.cleave), null)
 * assertEquals(aimFor(null, kit('sword'), ABILITIES.lunge), null)
 * ```
 */
export let aimFor = <M extends Mark>(
  aim: M | null,
  kit: Kit,
  a?: Ability,
): M | null => aim && aim.near <= reach(kit, a ? farOf(a) : 0, aim) ? aim : null

/** The creature a blow lands on, or none: the one it was aimed at while in
 * its reach and arc, or else the nearest that is, or one close enough to
 * touch; a shot flies at the one it was aimed at, while it is still up and
 * about in range.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { HANDLES } from './arms.ts'
 * let at = (eid: string, x: number, z: number) =>
 *   ({ eid, beast: 'slime', down: false, near: Math.hypot(x, z), body: { x, z } })
 * let me = { x: 0, z: 0, yaw: 0 }
 * let sword = { ...HANDLES.sword, family: 'sword' } as never
 * let mobs = [at('ahead', 0, 1.8), at('beside', 0.6, 1.2), at('far', 0, 4)]
 * assertEquals(landOf(mobs, me, sword)?.eid, 'beside')
 * assertEquals(landOf(mobs, me, sword, 'ahead')?.eid, 'ahead')
 * assertEquals(landOf(mobs, me, sword, 'far')?.eid, 'beside')
 * ```
 */
export let landOf = <M extends Mark>(
  mobs: M[],
  me: Me,
  kit: Kit,
  aimed = '',
): M | null => {
  let reach = (m: Mark) =>
    kit.shot ? kit.reach + size(m) : kit.reach + size(m) * 0.5
  let takes = (m: Mark) =>
    !m.down && m.near <= reach(m) && (off(me, m) <= kit.arc || m.near <= 1)
  let m = mobs.find((m) => m.eid == aimed)
  let range = (m: Mark) => m.near <= kit.reach + size(m) + 1
  if (m && !m.down && (kit.shot ? range(m) : takes(m))) return m
  return nearest(mobs.filter(takes))
}

/** What an ability takes as it lands: for `one`, the creature it was aimed
 * at, while it is still in reach; for an `arc`, everything in reach before
 * the hero; for a `ring`, everything about them; for a `burst`, the creature
 * aimed at and everything about it; for `self`, nothing.
 *
 * ```ts
 * import { seedAbilities } from './abilities_fixture.ts'
 * seedAbilities()
 * import { assertEquals } from '@std/assert'
 * import { ABILITIES } from './abilities.ts'
 * import { HANDLES } from './arms.ts'
 * let at = (eid: string, x: number, z: number) =>
 *   ({ eid, beast: 'slime', down: false, near: Math.hypot(x, z), body: { x, z } })
 * let me = { x: 0, z: 0, yaw: 0 }
 * let mobs = [at('ahead', 0, 2), at('left', 2, 0.5), at('behind', 0, -2), at('far', 0, 9)]
 * let kit = (family: string) => ({ ...HANDLES[family], family } as never)
 * let takes = (id: string, family: string, aimed = mobs[0]) =>
 *   takenBy(ABILITIES[id], mobs, me, kit(family), aimed).map((m) => m.eid)
 * assertEquals(takes('cleave', 'sword'), ['ahead', 'left'])
 * assertEquals(takes('whirl', 'axe'), ['ahead', 'left', 'behind'])
 * assertEquals(takes('crush', 'hammer'), ['ahead'])
 * assertEquals(takes('crush', 'hammer', mobs[3]), [])
 * assertEquals(takes('volley', 'bow', mobs[3]), ['far'])
 * assertEquals(takes('ward', 'staff'), [])
 * ```
 */
export let takenBy = <M extends Mark>(
  a: Ability,
  mobs: M[],
  me: Me,
  kit: Kit,
  aimed: M | null,
  point?: Point,
): M[] =>
  a.shape == 'path' || a.shape == 'ally' ? [] : coverTargets(
    { shape: a.shape, far: a.far, arc: a.arc },
    mobs,
    me,
    kit,
    size,
    aimed,
    point,
  )

/** The ground a `path` strikes: along the way the hero really went, and about
 * each anchor it used, or along the line to it when it has no radius and the
 * hero did not run back.
 *
 * ```ts
 * import { seedAbilities } from './abilities_fixture.ts'
 * seedAbilities()
 * import { assertEquals } from '@std/assert'
 * import { ABILITIES } from './abilities.ts'
 * let me = { x: 0, z: 0 }, trap = { x: 5, z: 0 }
 * let spring = {
 *   ...ABILITIES.lunge,
 *   shape: 'path' as const,
 *   far: 1,
 *   effects: [{ kind: 'reclaim' as const, mark: 'trap' as const, radius: 3 }],
 * }
 * assertEquals(zonesOf(spring, me, null, [trap]), [{ from: trap, to: trap, wide: 3 }])
 * // A dash cuts where it went.
 * assertEquals(
 *   zonesOf({ ...spring, effects: [] }, trap, { from: me, to: trap }, []),
 *   [{ from: me, to: trap, wide: 1 }],
 * )
 * ```
 */
export let zonesOf = (
  a: Ability,
  me: { x: number; z: number },
  route: { from: Point2; to: Point2 } | null,
  used: Point2[],
): Zone[] => {
  let e = effect(a.effects, 'reclaim')
  let wide = a.far ?? 1
  return [
    ...(route ? [{ ...route, wide }] : []),
    ...used.flatMap((at) =>
      e?.radius
        ? [{ from: at, to: at, wide: e.radius }]
        : e?.return
        ? []
        : [{ from: me, to: at, wide }]
    ),
  ]
}

/** The ground a wire covers: `wire` metres, centred on its anchor and across
 * the way its planter faced.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let { from, to } = wireOf({ x: 5, z: 2, yaw: 0, wire: 4 })
 * assertEquals([from, to], [{ x: 3, z: 2 }, { x: 7, z: 2 }])
 * ```
 */
export let wireOf = (
  a: { x: number; z: number; yaw: number; wire: number },
): Zone => {
  let x = Math.cos(a.yaw) * a.wire / 2, z = Math.sin(a.yaw) * a.wire / 2
  return {
    from: { x: a.x - x, z: a.z + z },
    to: { x: a.x + x, z: a.z - z },
    wide: 0.3,
  }
}
