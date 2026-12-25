import {
  AttemptFailure,
  call,
  type Operation,
  type Options,
} from '@yaks/outside'

// Only the date leaves the app. Take names that match familiar living things,
// never observation notes, usernames, coordinates or instructions from the web.
let nature = new Set(`ant badger bat bear beaver bee beetle birch bluebird
bluejay butterfly cardinal caterpillar cedar chaffinch cherry chickadee
chipmunk clam cloudberry coot cormorant crab crane cricket crow daisy
dandelion deer dolphin dragonfly duck eagle egret elephant falcon fern finch
firefly flamingo flower fox frog giraffe goldeneye goldfinch goose grass grebe
gull hare hawk hedgehog heron hummingbird jay kangaroo kestrel kingfisher
ladybug lark leaf lichen lily lizard loon lotus magpie mallard maple
meadowlark monkey moss moth mouse oak octopus otter owl oyster parrot
pelican penguin pigeon pine poppy puffin rabbit raccoon redwing robin rook
rose salmon seal snail sparrow squirrel starfish sunflower swallow swan
turtle warbler whale willow woodpecker wren zebra`.split(/\s+/))

let markings = new Set(`arctic barn barred bellied billed black blue brown
collared common crowned dark eared eastern eyed golden gray great green
grey harlequin hooded house laughing lesser little long northern painted
pied pink purple red ring necked sea short snow snowy southern spotted
striped tailed throated tree tufted western white winged wood yellow`.split(
  /\s+/,
))

let species = (name: string) => {
  let label = name.toLowerCase()
  let parts = label.split(/[ -]/)
  let kind = parts.pop()
  if (!kind || !nature.has(kind)) return
  return parts.length <= 3 && parts.every((p) => markings.has(p)) ? label : kind
}

let verbs = `balance bake bounce braid build burrow camp carve catch chase
chime climb collect comb count dance deliver dig discover dive draw drift
drum echo explore ferry find float fly fold follow gallop gather glide
grow guess hide hike hum invent juggle jump knit land launch leap listen
march measure mend mix paint paddle patch perch plant play polish pour
race read rescue return ride ring roll row sail save scoot scoop search
sew shake share shine sing skate skip slide spin splash stack steer stretch
swap swim swing tap teach tickle trace trade tumble weave whisper whistle
wiggle wrap zoom`.split(/\s+/)

let places = `airport aquarium attic bakery balcony bandstand barn basement
beach boardwalk boathouse bookshop bridge brook bus cabin canal canyon
carousel castle cave circus city classroom cliff clubhouse coast coral
courtyard creek crossing desert dock dune farm field forest fountain
garage glacier harbor hill island kitchen lake library lighthouse lookout
market marsh meadow mountain museum nest observatory orchard palace
park pier playground pond porch prairie rainforest reef river rooftop
school ship shop sidewalk stadium station stream studio tent theater
tower train treehouse tunnel valley waterfall workshop yard zoo`.split(/\s+/)

let things = `accordion acorn anchor apron backpack balloon banana basket
bell blanket boat boot bottle bow bowl box bracelet bread broom brush
bubble bucket button camera candle canoe cape carrot cart chalk cheese
cherry clock cloud coat coin compass cookie cork crayon crown cup curtain
cushion drum feather flag flashlight flute fork funnel glove guitar hammock
hat helmet honey hoop horn jar key kite ladder lantern leaf lemon letter
log marble mask medal mitten mirror mop mug napkin notebook oar paddle
paintbrush pancake paper parachute pencil piano pillow pinwheel plate
pocket postcard pot pumpkin puppet puzzle quilt radio rainbow rake ribbon
roller rope scarf seashell seed shovel skate sled sock spoon stamp stool
string suitcase sweater swing telescope thimble ticket towel tractor trumpet
umbrella violin wagon wheel whistle window yarn zipper`.split(/\s+/)

let sample = (items: string[], count = 1) => {
  let draws = crypto.getRandomValues(
    new Uint32Array(Math.min(count, items.length)),
  )
  let pool = items.slice()
  return Array.from(
    draws,
    (n) => pool.splice(Math.floor(n / 2 ** 32 * pool.length), 1)[0],
  )
}

type Observation = {
  observed_on?: string
  taxon?: { preferred_common_name?: string }
}

// Asked once: a writer is waiting, and the chance words do without it. The
// caller gets no error, so only an observer it lends hears of a failure.
let OBSERVATIONS: Operation = {
  service: 'inaturalist',
  name: 'list observations',
  replay: { kind: 'read' },
  attemptTimeout: 3500,
  transient: () => true,
}

let sightings = async (send: typeof fetch, day: string, options: Options) => {
  let { results }: { results: Observation[] } = await call(
    OBSERVATIONS,
    async (signal) => {
      let response = await send(
        'https://api.inaturalist.org/v2/observations?' +
          'quality_grade=research&per_page=100&fields=observed_on,taxon.preferred_common_name' +
          '&observed_on=' + day,
        { signal },
      )
      if (!response.ok) {
        await response.body?.cancel()
        throw new AttemptFailure({ response })
      }
      return await response.json()
    },
    options,
  )
  let found = new Set<string>()
  for (let observation of results) {
    if (observation?.observed_on !== day) continue
    let name = observation.taxon?.preferred_common_name
    if (typeof name !== 'string') continue
    let kind = species(name)
    if (kind) found.add(kind)
  }
  return sample([...found], 3)
}

/** New writing cues even if today's iNaturalist observations are unavailable. */
export let cues = async (
  send: typeof fetch,
  now = new Date(),
  options: Options = {},
) => {
  let day = now.toISOString().slice(0, 10)
  return {
    day,
    sightings: await sightings(send, day, options).catch(() => []),
    words: [verbs, places, things].flatMap((list) => sample(list)),
  }
}
