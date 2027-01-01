// The expeditions, as a list the scenery, the chart and the trails read. Each
// is an itinerary over the existing world: growth never reads one. To add a
// circuit, write its own file here and put it in CIRCUITS. Where two pass
// through one land, the earlier in the list says what stands there.
import type { Season } from '../day.ts'
import type { BellsStop } from './drowned-bells.ts'
import { DEEP_COUNTRY } from './deep-country.ts'
import { DROWNED_BELLS } from './drowned-bells.ts'
import { ICE_CAVES } from './ice-caves.ts'
import { ROOT_HALLS } from './root-halls.ts'
import { SAILCLOTH_MARKETS } from './sailcloth-markets.ts'
import { SALT_CLIFFS } from './salt-cliffs.ts'
import { LAVA_TUBES } from './lava-tubes.ts'
import { QUARRY_GALLERIES } from './quarry-galleries.ts'

/** What covers a meeting of roads. */
export type Roof = 'root' | 'sail' | 'ice' | 'cap' | 'stone' | 'lava'

/** A stopping place. One that names its own roof is always roofed. */
export type Stop = BellsStop & { roof?: Roof }

/** A way between two stops of the loop that leaves the loop's own road. */
export type Branch = {
  id: string
  title: string
  from: string
  to: string
  via: readonly Stop[]
}

export type Cue = {
  id: string
  title: string
  from: string
  to: string
  distance: number
  aside: number
}

/** A walk from one stop to another, by id, along the road between them. It may
 * pass other stops of the same way, in either direction. */
export type Leg = { from: string; to: string }

/** A company that sets out and comes back each day. `goes` is where by season;
 * `storm`, the stop they make for instead, from the same start, when it blows
 * hard where they were bound as they set out. Hours are
 * parts of a day: 0 is midnight, 0.5 noon. */
export type Outing = {
  size: number
  leaves: number
  returns: number
  goes: Record<Season, Leg>
  storm?: string
  /** by season, the place in the land they are bound for that gives cover when
   * it blows hard while they are there (cover.ts) */
  cover?: Record<Season, string>
}

/** One way round a fork, and what goes on there. All of it is worked out from
 * the shared clock, the weather and the shared falls (trails.ts). */
export type Way = {
  id: string
  title: string
  /** the branch it follows; without one, the loop */
  branch?: string
  /** the animals whose fall lights the way, until the first is back */
  pack?: { land: string; place: string; den: string }
  /** the stretch of road that is lit while the pack is down */
  lit?: Leg
  /** people with lamps */
  folk?: Outing & { who: string }
  /** animals, by their beast's eid, with tracks behind them */
  animals?: Outing & { beast: string }
  /** what grows here each season, and the stop it grows at (gather.ts LODES) */
  finds?: Record<Season, { at: string; lode: string }>
  /** the weather that makes the finds rich, as a lit way does */
  rich?: 'rain' | 'snow' | 'dust'
}

/** The same walk in every season. */
export let always = (leg: Leg): Record<Season, Leg> => ({
  spring: leg,
  summer: leg,
  autumn: leg,
  winter: leg,
})

export type Circuit = {
  id: string
  title: string
  loop: readonly Stop[]
  branches: readonly Branch[]
  fireReturns: readonly { from: string; to: string }[]
  /** the roof over its meetings of roads; without one, its land's own */
  roof?: Roof
  cues?: readonly Cue[]
  /** the stop it is known by, and whether a bell arch stands there */
  landmark?: { id: string; stop: string; arch?: boolean }
  /** the ways round its fork, and what goes on along each */
  ways?: readonly Way[]
  reward?: {
    id: string
    title: string
    at: string
    redeemAt: string
    note: string
  }
}

export const CIRCUITS: readonly Circuit[] = [
  DROWNED_BELLS,
  DEEP_COUNTRY,
  SALT_CLIFFS,
  SAILCLOTH_MARKETS,
  QUARRY_GALLERIES,
  LAVA_TUBES,
  ROOT_HALLS,
  ICE_CAVES,
]

/** A stop of a circuit's loop, by its id. */
export let stopOf = ({ loop }: Circuit, id: string): Stop | undefined =>
  loop.find((s) => s.id == id)

/** A branch from the stop it leaves to the stop it rejoins. */
export let branchStops = (c: Circuit, b: Branch): Stop[] =>
  [stopOf(c, b.from), ...b.via, stopOf(c, b.to)].filter((s) => s != null)

/** The stops along a way, in order. */
export let wayStops = (c: Circuit, { branch }: Way): readonly Stop[] => {
  let b = branch && c.branches.find((b) => b.id == branch)
  return b ? branchStops(c, b) : c.loop
}
