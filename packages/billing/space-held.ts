import {
  declarationsPrefix,
  ownedPrefix,
  releasesPrefix,
} from '@yaks/blob/file-root'
// What a space holds and how it divides across its apps (T-124320): the two
// stored ceilings a plan sets, app data and photos and files, for the space
// whole and for each app. Every reader takes it from here: the hourly sweep
// writes it (usage.ts `sweep`), the doors that refuse a write past a ceiling
// decide by it and say it (usage.ts `full`, `fullFiles`), app_list says it
// (tools.ts), and the admin's directory reads the space's (@yaks/admin/admin-door).
//
// App data is what each app's store last told the directory it weighs (meter.ts
// `weighed`). A trashed app's store keeps its rows until it is erased, so it
// counts. Photos and files are the space's objects in the bucket, everything
// under `<handle>/` (the space's own, directory.ts `spaceHandle`), each counted
// for the app whose prefix holds it (file-root.ts `ownedPrefix`): its files,
// uploads, kept versions and history. An app installed over a visit
// (@yaks/visits/visits) keeps its uploads where the visit put them, outside
// the space (`app.blobs`), and they count for it and its space too
// (`prefixes`). A key under no app's prefix still counts for the space, so the
// apps' files can sum to less than the space's. The shapes, `Held` and
// `Holding`, are @yaks/billing/standing's.
import type { App, Space } from '@yaks/platform/directory-types'
import type { Held, Holding } from './standing.ts'

let sum = (ns: Iterable<number>) => [...ns].reduce((a, b) => a + b, 0)

type Owner = Pick<App, 'eid' | 'slug' | 'files' | 'blobs'>

/** The prefixes an app's bytes live under: its own, and its uploads' where
 * they lie outside it.
 *
 * ```ts
 * import { prefixes } from './space-held.ts'
 * import { assertEquals } from '@std/assert'
 * let jeff = { store: 'jeff' }
 * assertEquals(prefixes(jeff, { slug: 'notes', files: 'jeff/.apps/n', blobs: 'jeff/.apps/n/blobs/' }), ['jeff/.apps/n/'])
 * assertEquals(prefixes(jeff, { slug: 'notes', files: 'jeff/.apps/n', blobs: '.visits/v/blobs/' }), ['jeff/.apps/n/', '.visits/v/blobs/'])
 * ```
 */
export let prefixes = (
  space: Pick<Space, 'store'>,
  app: Pick<App, 'slug' | 'files' | 'blobs'>,
): string[] => {
  let own = ownedPrefix(space, app) + '/'
  return app.blobs && !app.blobs.startsWith(own) ? [own, app.blobs] : [own]
}

/** All app-owned roots, including the release and declaration history. */
export let storagePrefixes = (
  space: Pick<Space, 'store'>,
  app: Owner,
): string[] => [
  ...prefixes(space, app),
  releasesPrefix(space, app),
  declarationsPrefix(space, app),
]

/** Whose a key is: the apps one of whose roots (`storagePrefixes`) holds it.
 * Every root is a folder, ending in `/`, so a key is looked up once by each
 * folder it lies in, never tried against every root of every app: a space's
 * listing can be tens of thousands of keys, and the hourly sweep reads it
 * inside the directory, which answers nobody while it computes.
 *
 * ```ts
 * import { holders } from './space-held.ts'
 * import { assertEquals } from '@std/assert'
 * let whose = holders({ store: 'jeff' }, [
 *   { eid: 'n', slug: 'notes', files: null, blobs: '.visits/v/blobs/' },
 *   { eid: 'c', slug: 'cart', files: null, blobs: null },
 * ])
 * assertEquals([...whose('jeff/notes/a')], ['n'])
 * assertEquals([...whose('.visits/v/blobs/f')], ['n'])
 * assertEquals([...whose('jeff/.releases/c/1')], ['c'])
 * assertEquals([...whose('jeff/notesy/a')], [])
 * ```
 */
export let holders = (
  space: Pick<Space, 'store'>,
  apps: Owner[],
): (key: string) => Set<string> => {
  let by = new Map<string, Set<string>>()
  for (let app of apps) {
    for (let root of storagePrefixes(space, app)) {
      by.set(root, (by.get(root) ?? new Set()).add(app.eid))
    }
  }
  return (key: string) => {
    let eids = new Set<string>()
    let end = key.indexOf('/')
    while (end >= 0) {
      for (let eid of by.get(key.slice(0, end + 1)) ?? []) eids.add(eid)
      end = key.indexOf('/', end + 1)
    }
    return eids
  }
}

/** The prefixes outside the space's own that its apps keep bytes under, which
 * a listing of `<handle>/` does not reach (usage.ts `fileSizes`). */
export let outside = (space: Pick<Space, 'store'>, apps: Owner[]): string[] =>
  apps.flatMap((app) => storagePrefixes(space, app))
    .filter((p) => !p.startsWith(`${space.store}/`))

// The bucket's objects under a space, totalled by the app whose prefix holds
// them.
/// let sizes = new Map([['jeff/notes/a', 2], ['jeff/notes/blobs/f', 3], ['jeff/cart/b', 4], ['jeff/stray', 9]])
/// split({ store: 'jeff' }, sizes) -> new Map([['notes', 5], ['cart', 4]])
export let split = (
  space: Pick<Space, 'store'>,
  sizes: Map<string, number>,
): Map<string, number> => {
  let by = new Map<string, number>()
  let prefix = `${space.store}/`
  for (let [key, n] of sizes) {
    let rest = key.startsWith(prefix) ? key.slice(prefix.length) : ''
    let slug = rest.startsWith('.apps/')
      ? rest.split('/')[1]
      : rest.includes('/')
      ? rest.slice(0, rest.indexOf('/'))
      : ''
    if (slug) by.set(slug, (by.get(slug) ?? 0) + n)
  }
  return by
}

// App totals use identities: a retained app and its replacement can share a
// displayed slug while owning different roots and stores.
/// let jeff = { store: 'jeff', meter: { files: 20 } }
/// let notes = { eid: 'n', slug: 'notes', meter: { bytes: 7, files: 20 } }
/// holding(jeff, [notes]) -> { names: new Map([['n', 'notes']]), bytes: 7, files: 20, apps: new Map([['n', { bytes: 7, files: 20 }]]) }
/// holding(jeff, [notes], new Map([['jeff/cart/a', 4]])) -> { names: new Map([['n', 'notes']]), bytes: 7, files: 4, apps: new Map([['n', { bytes: 7, files: 0 }], ['cart', { bytes: 0, files: 4 }]]) }
export let holding = (
  space: Pick<Space, 'store'> & { meter: Partial<Held> | null },
  apps: (Owner & { meter: Partial<Held> | null })[],
  sizes?: Map<string, number>,
): Holding => {
  let listed = new Map<string, number>()
  let whose = holders(space, apps)
  for (let [key, n] of sizes ?? []) {
    for (let eid of whose(key)) listed.set(eid, (listed.get(eid) ?? 0) + n)
  }
  let held = new Map<string, Held>(apps.map((a) => [a.eid, {
    bytes: a.meter?.bytes ?? 0,
    files: sizes ? listed.get(a.eid) ?? 0 : a.meter?.files ?? 0,
  }]))
  let names = new Map(apps.map((app) => [app.eid, app.slug]))
  for (let [id, files] of sizes ? split(space, sizes) : []) {
    if (
      !held.has(id) &&
      !apps.some((app) => ownedPrefix(space, app) == `${space.store}/${id}`)
    ) held.set(id, { bytes: 0, files })
  }
  return {
    names,
    bytes: sum([...held.values()].map((h) => h.bytes)),
    files: sizes ? sum(sizes.values()) : space.meter?.files ?? 0,
    apps: held,
  }
}
