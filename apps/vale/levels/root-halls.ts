// The Root Halls circuit: east from Frostmoor to the sporewoods, home by
// Frostpine and the Gleam pool. An itinerary over the existing world, as
// drowned-bells.ts is: land IDs and place keys are references only.
import { frontierId } from '../frontier.ts'
import type { Circuit, Stop } from './circuits.ts'

/** The frontier cells of the loop, in order. Growth never reads this. */
export const ROOT_HALLS_CELLS: readonly (readonly [number, number])[] = [
  [4, -1],
  [4, -2],
  [5, -2],
  [6, -2],
  [7, -2],
  [8, -2],
  [9, -2],
  [9, -1],
  [9, 0],
  [8, 0],
  [8, 1],
  [7, 1],
  [6, 1],
  [6, 0],
  [5, 0],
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
    'duskscar',
    'mesa',
    'redrock',
    'Duskscar shelf',
    'The snow stops at the red shelf; the road turns north along it.',
  ],
  [
    'silverbloom',
    'oasis',
    'spring',
    'Silverbloom spring',
    'The last spring before the salt.',
  ],
  [
    'greywatch',
    'crags',
    'bluffs',
    'Greywatch bluffs',
    'Cross the flat with the bluffs for a mark.',
  ],
  [
    'emberbank',
    'pines',
    'stuntpines',
    'Emberbank pines',
    'The roads part among the bent pines: south by the burrows, or east to the sporewoods.',
  ],
  [
    'stormfield',
    'moor',
    'saltflat',
    'Stormfield flat',
    'Open salt, with the first dark caps beyond it.',
  ],
  [
    'ravenmere',
    'toadstools',
    'sporewood',
    'Ravenmere root hall',
    'The first of the sporewoods closes over the road.',
  ],
  [
    'briarfen',
    'toadstools',
    'sporewood',
    'Briarfen root hall',
    'The road turns south under the roots.',
  ],
  [
    'far-wood',
    'toadstools',
    'sporewood',
    'The far sporewood',
    'The furthest wood on the circuit.',
  ],
  [
    'ashenglen',
    'head',
    'bluffs',
    'Ashenglen headland',
    'Out of the wood and into the salt wind.',
  ],
  [
    'silverfen',
    'coast',
    'tideline',
    'Silverfen tideline',
    'Follow the tideline until the woods show again.',
  ],
  [
    'fernfold',
    'pool',
    'lake',
    'Fernfold pool',
    'Still water under the sporewood.',
  ],
  [
    'redstrand',
    'east',
    'sporewood',
    'Redstrand sporewood',
    'The second wood, lower and wetter than the first.',
  ],
  [
    'sunbank',
    'west',
    'buttes',
    'Sunbank buttes',
    'A short crossing of red stone.',
  ],
  [
    'duskfold',
    'toadstools',
    'sporewood',
    'Duskfold sporewood',
    'The two roads meet again among the last caps.',
  ],
  [
    'stormscar',
    'moor',
    'saltflat',
    'Stormscar flat',
    'Frostpine’s dark spruce stands over the far edge.',
  ],
]

// Roots roof the halls; every other stop keeps its own land’s roof.
let HALLS = new Set(['ravenmere', 'briarfen', 'redstrand'])

export const ROOT_HALLS: Circuit = {
  id: 'root-halls',
  title: 'Root Halls',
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
      'Keep east through the grey pines.',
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
      'snow',
      'snowmoor',
      'Frostmoor',
      'Leave the moor by the east road.',
    ),
    ...OUTER.map(([id, place, kind, title, note], i) => ({
      ...stop(id, frontierId(...ROOT_HALLS_CELLS[i]), place, kind, title, note),
      ...HALLS.has(id) && { roof: 'root' as const },
    })),
    stop(
      'frostpine-back',
      'frostpine',
      'east',
      'loggers',
      'Frostpine clearing',
      'Stacked wood and stumps mark the way in from the salt.',
    ),
    stop(
      'rimeholt-back',
      'rimeholt',
      'holt',
      'holt',
      'Rimeholt fire',
      'The first village fire since Fernwood.',
    ),
    stop(
      'gleam-back',
      frontierId(2, 0),
      'pool',
      'lake',
      'Gleam pool',
      'Go west past the sheltered pool rather than back through Wolfden.',
    ),
    stop(
      'reedmarsh-back',
      'reedmarsh',
      'stilts',
      'stilts',
      'Reedmarsh fire',
      'Take the last road west.',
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
    id: 'burrow-road',
    title: 'Burrow road',
    from: 'emberbank',
    to: 'duskfold',
    via: [
      stop(
        'fernbank',
        frontierId(6, -1),
        'oasis',
        'spring',
        'Fernbank spring',
        'Water on the short road. Deathstalkers keep the western buttes beside it.',
      ),
    ],
  }],
  fireReturns: [
    { from: 'rimeholt-back', to: 'mossvale-back' },
    { from: 'reedmarsh-back', to: 'mossvale-back' },
  ],
  ways: [{
    id: 'hall-road',
    title: 'Hall road',
    pack: {
      land: frontierId(8, -2),
      place: 'toadstools',
      den: '52b81bf0-4117-48a5-a8fc-219ac9094ea6',
    },
    lit: { from: 'ravenmere', to: 'far-wood' },
    // Birgit's people, up from Frostpine for what the halls are bearing.
    folk: {
      who: 'Woodcutters',
      size: 3,
      leaves: 0.74,
      returns: 0.92,
      goes: {
        spring: { from: 'briarfen', to: 'ravenmere' },
        summer: { from: 'silverfen', to: 'fernfold' },
        autumn: { from: 'ashenglen', to: 'far-wood' },
        winter: { from: 'fernfold', to: 'redstrand' },
      },
    },
    // Caplings get there first, by day and from the other side.
    animals: {
      beast: '2d7a3f8c-e3ce-88cc-ab76-fae0315444fe',
      size: 5,
      leaves: 0.3,
      returns: 0.52,
      goes: {
        spring: { from: 'stormfield', to: 'ravenmere' },
        summer: { from: 'redstrand', to: 'fernfold' },
        autumn: { from: 'briarfen', to: 'far-wood' },
        winter: { from: 'sunbank', to: 'redstrand' },
      },
    },
    finds: {
      spring: { at: 'ravenmere', lode: 'caps' },
      summer: { at: 'fernfold', lode: 'myrtle' },
      autumn: { at: 'far-wood', lode: 'mossberry' },
      winter: { at: 'redstrand', lode: 'snowbell' },
    },
    rich: 'rain',
  }, {
    id: 'burrow-road',
    title: 'Burrow road',
    branch: 'burrow-road',
    pack: {
      land: frontierId(6, -1),
      place: 'west',
      den: 'c48b4839-c69e-495e-b432-e63ff874414f',
    },
    lit: { from: 'emberbank', to: 'duskfold' },
    folk: {
      who: 'Furriers',
      size: 2,
      leaves: 0.75,
      returns: 0.92,
      goes: {
        spring: { from: 'duskfold', to: 'fernbank' },
        summer: { from: 'fernbank', to: 'emberbank' },
        autumn: { from: 'fernbank', to: 'duskfold' },
        winter: { from: 'emberbank', to: 'fernbank' },
      },
    },
    // Snow hares graze toward the find, and go to ground when dust blows.
    animals: {
      beast: '149cf0f1-ab8e-8f67-acab-7c1d2779d986',
      size: 5,
      leaves: 0.28,
      returns: 0.5,
      goes: {
        spring: { from: 'emberbank', to: 'fernbank' },
        summer: { from: 'fernbank', to: 'emberbank' },
        autumn: { from: 'fernbank', to: 'duskfold' },
        winter: { from: 'duskfold', to: 'fernbank' },
      },
      storm: 'fernbank',
    },
    finds: {
      spring: { at: 'fernbank', lode: 'sage' },
      summer: { at: 'emberbank', lode: 'snowbell' },
      autumn: { at: 'duskfold', lode: 'caps' },
      winter: { at: 'fernbank', lode: 'wolfsbane' },
    },
    rich: 'dust',
  }],
}
