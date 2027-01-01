// The Ice Caves circuit: north from Frostmoor round the far salt, home by
// Greyfold and Greypine. An itinerary over the existing world, as
// drowned-bells.ts is: land IDs and place keys are references only.
import { frontierId } from '../frontier.ts'
import type { Circuit, Stop } from './circuits.ts'

/** The frontier cells of the loop, in order. Growth never reads this. */
export const ICE_CAVES_CELLS: readonly (readonly [number, number])[] = [
  [3, -2],
  [3, -3],
  [3, -4],
  [4, -4],
  [5, -4],
  [5, -5],
  [5, -6],
  [4, -6],
  [3, -6],
  [2, -6],
  [2, -5],
  [1, -5],
  [1, -4],
  [1, -3],
  [1, -2],
]

let stop = (
  id: string,
  land: string,
  place: string,
  kind: string,
  title: string,
  note: string,
): Stop => ({ id, land, place, kind, title, note })

let OUTER: [string, string, string, string, string][] = [
  [
    'ravenmere-spring',
    'oasis',
    'spring',
    'Ravenmere spring',
    'Open water on red stone, a day’s walk from the snow.',
  ],
  [
    'foxfold',
    'glacier',
    'icecut',
    'Foxfold ice',
    'The roads part here: west over the pass, or north to the high ice.',
  ],
  [
    'whitebank',
    'glacier',
    'icecut',
    'Whitebank ice',
    'The coldest ground on the circuit.',
  ],
  [
    'briarbank',
    'oasis',
    'spring',
    'Briarbank spring',
    'Open water between the red buttes.',
  ],
  [
    'copperrun',
    'moor',
    'saltflat',
    'Copperrun flat',
    'Keep the bluffs on your right over the salt.',
  ],
  [
    'silvershade',
    'head',
    'bluffs',
    'Silvershade headland',
    'The road runs on north below the headland.',
  ],
  [
    'mossbloom',
    'oasis',
    'spring',
    'Mossbloom spring',
    'The furthest corner; turn west for home.',
  ],
  [
    'starvale',
    'mesa',
    'redrock',
    'Starvale shelf',
    'Red shelves on both sides of the road.',
  ],
  [
    'whitecliff',
    'crags',
    'bluffs',
    'Whitecliff',
    'Pale bluffs over pale ground.',
  ],
  [
    'ravenfell',
    'toadstools',
    'sporewood',
    'Ravenfell sporewood',
    'The one wood on the circuit, and the one place it rains.',
  ],
  [
    'alderbrook',
    'coast',
    'tideline',
    'Alderbrook tideline',
    'South again along the tideline.',
  ],
  ['whitevale', 'moor', 'saltflat', 'Whitevale flat', 'The last of the salt.'],
  [
    'thornmere',
    'oasis',
    'spring',
    'Thornmere spring',
    'Water again, and tracks around it.',
  ],
  [
    'thornwood',
    'mesa',
    'redrock',
    'Thornwood shelf',
    'The pass road comes in here from the east.',
  ],
  [
    'greyfold',
    'tarn',
    'tarn',
    'Greyfold tarn',
    'Meltwater below the snow: the thawing pass.',
  ],
]

// The snow stops are all roofed with ice; the rest keep their own land’s roof.
let CAVES = new Set(['foxfold', 'whitebank', 'greyfold'])

export const ICE_CAVES: Circuit = {
  id: 'ice-caves',
  title: 'Ice Caves',
  loop: [
    stop(
      'mossvale-out',
      'mossvale',
      'plaza',
      'village',
      'Mossvale fire',
      'Leave the square by the north road.',
    ),
    stop(
      'fernwood-out',
      'fernwood',
      'glade',
      'fernhamlet',
      'Fernwood fire',
      'Take the east road out of the glade.',
    ),
    stop(
      'greypine-out',
      'greypine',
      'pines',
      'greypines',
      'Greypine',
      'Keep east; you come home by the north road.',
    ),
    stop(
      'wolfden-out',
      'wolfden',
      'pines',
      'hollow',
      'Wolfden hollow',
      'The road climbs out of the hollow toward the snow.',
    ),
    stop(
      'frostmoor-out',
      'frostmoor',
      'glacier',
      'icecut',
      'Frostmoor icecut',
      'Leave by the north road, past the stacked ice.',
    ),
    ...OUTER.map(([id, place, kind, title, note], i) => ({
      ...stop(id, frontierId(...ICE_CAVES_CELLS[i]), place, kind, title, note),
      ...CAVES.has(id) && { roof: 'ice' as const },
    })),
    stop(
      'greypine-back',
      'greypine',
      'high',
      'greypines',
      'High Greypine',
      'Down out of the snow and into the pines.',
    ),
    stop(
      'fernwood-back',
      'fernwood',
      'glade',
      'fernhamlet',
      'Fernwood return fire',
      'Walk south, or return to Mossvale from the fire.',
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
    id: 'deer-pass',
    title: 'Deer pass',
    from: 'foxfold',
    to: 'thornwood',
    via: [
      stop(
        'redrun',
        frontierId(2, -3),
        'oasis',
        'spring',
        'Redrun spring',
        'The short road west. Frost wolves watch its Foxfold end.',
      ),
    ],
  }],
  fireReturns: [
    { from: 'fernwood-back', to: 'mossvale-back' },
  ],
  ways: [{
    id: 'high-ice',
    title: 'High ice',
    pack: {
      land: frontierId(3, -4),
      place: 'pines',
      den: 'a9671432-52d5-4380-b36e-b56f13bbee39',
    },
    lit: { from: 'foxfold', to: 'briarbank' },
    // Gudrun's people, cutting in the cold and gathering where it thaws.
    folk: {
      who: 'Ice-cutters',
      size: 3,
      leaves: 0.74,
      returns: 0.92,
      goes: {
        spring: { from: 'greypine-back', to: 'greyfold' },
        summer: { from: 'briarbank', to: 'whitebank' },
        autumn: { from: 'whitevale', to: 'thornmere' },
        winter: { from: 'copperrun', to: 'briarbank' },
      },
    },
    // Deer: to the thawing pass in spring, the high ice in summer, open water
    // in autumn, and the spring between the buttes in winter.
    animals: {
      beast: '53480471-4954-8c8a-bedc-f42625f7506c',
      size: 5,
      leaves: 0.28,
      returns: 0.5,
      goes: {
        spring: { from: 'thornwood', to: 'greyfold' },
        summer: { from: 'foxfold', to: 'whitebank' },
        autumn: { from: 'thornwood', to: 'thornmere' },
        winter: { from: 'whitebank', to: 'briarbank' },
      },
    },
    finds: {
      spring: { at: 'greyfold', lode: 'marigold' },
      summer: { at: 'whitebank', lode: 'snowbell' },
      autumn: { at: 'thornmere', lode: 'sage' },
      winter: { at: 'briarbank', lode: 'wolfsbane' },
    },
    rich: 'snow',
  }, {
    id: 'deer-pass',
    title: 'Deer pass',
    branch: 'deer-pass',
    pack: {
      land: frontierId(3, -3),
      place: 'snow',
      den: '3ea70ca1-278c-4277-bd60-004ad07ff7d2',
    },
    lit: { from: 'foxfold', to: 'thornwood' },
    folk: {
      who: 'Trappers',
      size: 2,
      leaves: 0.75,
      returns: 0.92,
      goes: {
        spring: { from: 'redrun', to: 'thornwood' },
        summer: { from: 'foxfold', to: 'redrun' },
        autumn: { from: 'redrun', to: 'foxfold' },
        winter: { from: 'thornwood', to: 'redrun' },
      },
    },
    // The herd crosses ahead of the thaw, and waits out dust at the spring.
    animals: {
      beast: '53480471-4954-8c8a-bedc-f42625f7506c',
      size: 5,
      leaves: 0.3,
      returns: 0.52,
      goes: {
        spring: { from: 'redrun', to: 'thornwood' },
        summer: { from: 'thornwood', to: 'redrun' },
        autumn: { from: 'redrun', to: 'foxfold' },
        winter: { from: 'foxfold', to: 'redrun' },
      },
      storm: 'redrun',
    },
    finds: {
      spring: { at: 'thornwood', lode: 'marigold' },
      summer: { at: 'redrun', lode: 'sage' },
      autumn: { at: 'foxfold', lode: 'mossberry' },
      winter: { at: 'redrun', lode: 'wolfsbane' },
    },
    rich: 'dust',
  }],
}
