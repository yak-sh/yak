// What the gallery reads of the directory to draw itself (gallery.ts
// `listed`): each listed app's offer, its copies' (a private app opens as its
// copy in the demo space), and its uptake, asked together so the page waits on
// one trip to the directory, however far away it is.
import { type Row } from '@yaks/platform/directory-row'
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { directoryDerived } from '@yaks/directory/directory-derived'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows } from './directory.ts'

let vocab = platformVocab()
let { driver } = stepping()
let store = storage(driver, vocab, { derived: directoryDerived })
store.install()
let g = graph({ storage: store, vocab })
// Each read that starts while none is in flight is a trip of its own: reads
// asked together share one (directory-copy.ts `gathered`).
let trips = 0, flying = 0
let dir = directoryRows({
  query: async (q) => {
    if (!flying++) trips++
    try {
      return (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      }))
    } finally {
      flying--
    }
  },
  apply: () => Promise.resolve([]),
})

let space = (eid: string) => ({
  entity: { eid },
  space: { slug: eid, store: eid },
})
let app = (eid: string, space: string, access = 'public') => ({
  entity: { eid },
  app: { space, slug: eid, access, version: 1, store: eid },
  published: { name: eid, version: 1, at: '2026-11-01' },
})
let listed = (at: string) => ({ gallery: { listed_at: at } })
let copy = (eid: string, space: string, of: string, trashed = false) => ({
  ...app(eid, space),
  installed: { of },
  ...trashed ? { trashed: { at: '2026-11-02' } } : {},
})
let rating = (of: string, space: string, stars: number) => ({
  entity: { eid: `${of}-${space}` },
  rating: { of, space, stars },
})

// Two listed apps of a maker and one it left out; copies in a space that
// counts, in the maker's own, in our checks' test space, and one thrown away;
// and the ratings of two of those spaces.
await g.apply([
  ...['maker', 'yourname', 'ada', 'bo', 'checks'].map(space),
  {
    entity: { eid: 'bot' },
    person: {},
    email: { address: 'checks@bot.yak.sh' },
  },
  {
    entity: { eid: 'checks-bot' },
    member: { space: 'checks', person: 'bot', role: 'owner' },
  },
  { ...app('soup', 'maker'), ...listed('2026-11-03') },
  { ...app('pie', 'maker', 'private'), ...listed('2026-11-04') },
  app('stew', 'maker'),
  copy('pie-demo', 'yourname', 'pie'),
  copy('soup-ada', 'ada', 'soup'),
  copy('soup-bo', 'bo', 'soup', true),
  copy('soup-own', 'maker', 'soup'),
  copy('soup-checks', 'checks', 'soup'),
  copy('stew-ada', 'ada', 'stew'),
  rating('soup', 'ada', 4),
  rating('soup', 'bo', 1),
] as Row[], { trusted: true })

let before = trips
let { offers, uptakes } = await dir.galleryListings()
let read = trips - before
let all = await dir.offers()
let made = all.filter(({ app }) => app.gallery?.listedAt)
  .map(({ space, app }) => ({ of: app.eid, maker: space.eid }))

test('the listings are read in one trip', () => equal(read, 1))

test('the listings are the listed apps and their copies among the offers', () => {
  equal(
    offers.map(({ app }) => app.eid).sort(),
    all.filter(({ app }) =>
      app.gallery?.listedAt || ['pie', 'soup'].includes(app.installed?.of!)
    ).map(({ app }) => app.eid).sort(),
  )
})

test("each listed app's uptake is what uptakes says of it", async () => {
  equal(uptakes, await dir.uptakes(made))
  equal(uptakes.get('soup'), { installs: 1, rated: { stars: 4, count: 1 } })
  equal(uptakes.get('pie'), { installs: 1, rated: null })
})
