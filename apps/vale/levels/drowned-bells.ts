// The first Drowned Bells circuit. These notes describe an itinerary over the
// existing world, not a worldgen layer. Land IDs and place keys are references;
// stop IDs are itinerary IDs, never saved locations or new place identities.
import { DROWNED_BELLS_CELLS, frontierId } from '../frontier.ts'

import { destination } from '../fires.ts'
import { levelOf } from '../levels.ts'
import { spotOf } from '../regions.ts'
import { hearthOf } from '../terrain.ts'
import { roadLink } from '../ways.ts'

export type BellsStop = {
  id: string
  land: string
  place: string
  kind: string
  title: string
  note: string
}

let stop = (
  id: string,
  land: string,
  place: string,
  kind: string,
  title: string,
  note: string,
): BellsStop => ({ id, land, place, kind, title, note })
let outer = (
  index: number,
  id: string,
  place: string,
  kind: string,
  title: string,
  note: string,
) =>
  stop(id, frontierId(...DROWNED_BELLS_CELLS[index]), place, kind, title, note)

export const DROWNED_BELLS = {
  id: 'drowned-bells',
  title: 'Drowned Bells',
  loop: [
    stop(
      'mossvale-out',
      'mossvale',
      'plaza',
      'village',
      'Mossvale fire',
      'Leave the square by the east road.',
    ),
    stop(
      'reedmarsh-out',
      'reedmarsh',
      'stilts',
      'stilts',
      'Reedmarsh fire',
      'The stilt village is the last fire before the long circuit.',
    ),
    outer(
      0,
      'gleam-pool',
      'pool',
      'lake',
      'Sheltered spawning pool',
      'Read the water from the bank where the gleamwood shelters the pool.',
    ),
    outer(
      1,
      'whitefen',
      'pines',
      'stuntpines',
      'Bent pines',
      'The road climbs into Whitefen past low pines bent by the wind.',
    ),
    outer(
      2,
      'silverwatch',
      'castle',
      'castle',
      'Silverwatch ruin',
      'A castle site in the snow; the shortcut leaves from the south road, not through the ruin.',
    ),
    outer(
      3,
      'herd-trail',
      'snow',
      'snowmoor',
      'High road herd trail',
      'Follow the exposed snowmoor road where the herd trail meets the pass.',
    ),
    outer(
      4,
      'whitewatch',
      'glacier',
      'icecut',
      'Whitewatch icecut',
      'The icecut marks the last cold reach before the red stone.',
    ),
    outer(
      5,
      'winter-spring',
      'oasis',
      'spring',
      'Winter spring',
      'The first spring on the red-mesa side of the snow crossing.',
    ),
    outer(
      6,
      'emberrun',
      'valley',
      'valley',
      'Emberrun valley',
      'Look for the low ground beneath the red buttes before turning south.',
    ),
    outer(
      7,
      'glimmerwatch',
      'east',
      'buttes',
      'Glimmerwatch buttes',
      'The eastern buttes mark the bend between the long straight stretches.',
    ),
    outer(
      8,
      'fernbrook',
      'mesa',
      'redrock',
      'Fernbrook red shelf',
      'Turn west where the mesa road gives way to the salt country.',
    ),
    outer(
      9,
      'mossreach',
      'coast',
      'tideline',
      'Mossreach tideline',
      'The salt flats open to the tideline below the bluffs.',
    ),
    outer(
      10,
      'stormwood',
      'west',
      'buttes',
      'Stormwood lee',
      'The western buttes break up the open red-mesa ground.',
    ),
    outer(
      11,
      'briarfield',
      'tarn',
      'tarn',
      'Briarfield tarn',
      'Read the tarn from its rim on this short return to the snow.',
    ),
    outer(
      12,
      'mossmoor',
      'castle',
      'castle',
      'Mossmoor ruin',
      'The shortcut rejoins the long road in this red-mesa land.',
    ),
    outer(
      13,
      'rimegrove',
      'head',
      'bluffs',
      'Rimegrove headland',
      'The headland bluffs overlook the last stretch of salt flat.',
    ),
    outer(
      14,
      'eldermoor',
      'toadstools',
      'sporewood',
      'Eldermoor sporewood',
      'The woods thicken again before the road north to Oldwall.',
    ),
    stop(
      'oldwall',
      'oldwall',
      'ruins',
      'oldwall',
      'Oldwall',
      'Broken walls give the return leg its first stone silhouette.',
    ),
    stop(
      'bell-arch',
      'sunkenkirk',
      'kirk',
      'kirk',
      'Drowned kirk arch',
      'The circuit’s last bell ruin stands amid the drowned kirk’s stones.',
    ),
    stop(
      'fenhollow',
      'fenhollow',
      'ruins',
      'dig',
      'Fenhollow dig',
      'Peat gives way to the exposed dig beside the northbound road.',
    ),
    stop(
      'lamp-fishers',
      'mirewood',
      'pool',
      'lake',
      'Lamp fishers',
      'Approach from the bank where the drowned wood meets the lake.',
    ),
    stop(
      'reedmarsh-back',
      'reedmarsh',
      'stilts',
      'stilts',
      'Reedmarsh return fire',
      'Take the last road west, or return to Mossvale from the fire if already discovered.',
    ),
    stop(
      'mossvale-back',
      'mossvale',
      'plaza',
      'village',
      'Back at Mossvale',
      'Close the circuit at the square’s fire.',
    ),
  ],
  branches: [{
    id: 'reed-shortcut',
    title: 'Reed shortcut',
    from: 'silverwatch',
    to: 'mossmoor',
    via: [
      stop(
        'shortcut-pack',
        frontierId(2, 3),
        'moor',
        'saltflat',
        'Pack on the reed shortcut',
        'Keep to the inland road across Silverwood’s salt flat, between the snow and red mesa.',
      ),
    ],
  }],
  fireReturns: [
    { from: 'reedmarsh-out', to: 'mossvale-out' },
    { from: 'reedmarsh-back', to: 'mossvale-back' },
  ],
  cues: [{
    id: 'near-bell-arch',
    title: 'Ruined bell arch',
    from: 'mossvale-out',
    to: 'reedmarsh-out',
    // Mossvale's east road is dry here today. The downstream drawing task can
    // use the far side of its low saddle without inventing a river crossing.
    distance: 96,
    aside: 3,
  }],
  landmark: { id: 'drowned-kirk-arch', stop: 'bell-arch', arch: true },
  reward: {
    id: 'bell-rubbing',
    title: 'Bell rubbing',
    at: 'bell-arch',
    redeemAt: 'mossvale-back',
    note: 'A charcoal impression of the kirk’s salt-worn bell mark.',
  },
} as const

/** Actual region/place and its point in world metres. After theme load, a
 * changed or missing place is an unresolved stop, never a guessed point. */
export const bellsPlace = ({ land, place, kind }: BellsStop) => {
  let level = levelOf(land), site = level?.places[place]
  let at = site?.kind == kind ? spotOf(land, place) : undefined
  return level && site && at ? { level, site, at } : undefined
}

/** A leg uses the existing road, with signs facing the direction of travel. */
export const bellsLeg = (from: BellsStop, to: BellsStop) =>
  roadLink(from.land, to.land)

/** Resolve a roadside cue in world metres. Distance is measured along the
 * sampled road from its departure end, after the village street joins it.
 * Positive aside is right of the direction of travel. */
export const bellsCue = (cue: (typeof DROWNED_BELLS.cues)[number]) => {
  let from = DROWNED_BELLS.loop.find((s) => s.id == cue.from)
  let to = DROWNED_BELLS.loop.find((s) => s.id == cue.to)
  let leg = from && to && bellsLeg(from, to)
  if (!leg) return undefined
  let { road } = leg
  let { xs, zs } = road.c
  let direction = road.from == leg.exit.level ? 1 : -1
  let start = direction == 1 ? 0 : xs.length - 1
  let left = Number(cue.distance)
  for (
    let i = start, j = i + direction;
    j >= 0 && j < xs.length;
    i = j, j += direction
  ) {
    let dx = xs[j] - xs[i], dz = zs[j] - zs[i]
    let length = Math.hypot(dx, dz)
    if (!length) continue
    if (left > length) {
      left -= length
      continue
    }
    let t = left / length
    let at: [number, number] = [
      xs[i] + t * dx - cue.aside * dz / length,
      zs[i] + t * dz + cue.aside * dx / length,
    ]
    return { ...leg, at, heading: Math.atan2(dz, dx) }
  }
}

/** Returns the existing destination only when it is a discovered fire.
 * This is a chart lookup, not a discovery or a move. */
export const bellsFire = (
  from: BellsStop,
  to: BellsStop,
  known: ReadonlySet<string>,
) => {
  let at = hearthOf(from.land)
  return at ? destination(...at, known, to.land) : null
}
