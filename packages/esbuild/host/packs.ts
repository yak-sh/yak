// A page's own modules packed after its release goes live (D-499, T-5738):
// what a pack is kept under, its record read, and a host's memory of the
// records it read, so each page asks for its pack once in a while and a page
// with none kept starts one. Making a pack is ./hashed.ts `packFor`, which
// needs a compiler; this needs only the bucket.
import { addressOf, type Kept, PACKER } from '../file.ts'
import { type Assets, IMPORTS, type Packing } from './built.ts'

/** Where a page's packs are kept, each record by its key (`packKey`). */
export let PACKS = 'packs/'

/** Modules a pack would not load as they load alone (@yaks/esbuild/pack
 * `Unpackable`), as a host's packer answers it. */
export class Unpacked extends Error {
  override name = 'Unpacked'
}

/** What a page's pack is kept under: its roots, what its map names, every
 * module of its release by its path and compiled name, and the packer's
 * version. The same page of
 * the same modules is the same pack in any release.
 *
 * ```ts
 * import { assertEquals, assertNotEquals } from '@std/assert'
 * let image = { sha: '', original: '', type: '' }
 * let a = { ...image, module: 'm1' }
 * let assets = { 'main.ts': a, 'x.ts': { ...a, module: 'm2' } }
 * let key = await packKey(['main.ts'], assets)
 * assertEquals(key, await packKey(['main.ts'], { ...assets, 'i.png': image }))
 * assertNotEquals(key, await packKey(['main.ts'], { ...assets, 'x.ts': a }))
 * assertNotEquals(key, await packKey(['x.ts'], assets))
 * ```
 */
export let packKey = (roots: string[], assets: Assets): Promise<string> =>
  addressOf(JSON.stringify([
    PACKER,
    [...roots].sort(),
    Object.entries(assets[IMPORTS]?.imports ?? {}).sort(),
    Object.entries(assets).flatMap(([path, { module }]) =>
      module ? [[path, module]] : []
    ).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
  ]))

/** The pack record kept under `key`, or null where none is yet. */
export let keptPack = async (
  modules: { store: Pick<Kept, 'read'> },
  key: string,
): Promise<Packing | null> => {
  let bytes = await modules.store.read(`${PACKS}${key}.json`)
  return bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null
}

/** A page's pack from `roots` in its release's `assets`: the one kept, or
 * null while `how.start` makes it behind the request (`how.hold`). */
export type PagePacks = (
  roots: string[],
  assets: Assets,
  how: {
    read: (key: string) => Promise<Packing | null>
    start: (roots: string[], assets: Assets) => Promise<Packing | null>
    hold: (work: Promise<unknown>) => void
  },
) => Promise<Packing | null>

/** A host's pages' packs, as one process remembers them: each record read
 * once (a record never changes), and a page whose pack is not kept yet
 * loads its modules while `start` makes one behind it (`hold`), started again
 * no sooner than `again` after. Each page until then still looks for the
 * record, which another process may have kept.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let kept = new Map<string, { refused: string }>(), started: string[][] = []
 * let packs = pagePacks()
 * let how = {
 *   read: async (key: string) => kept.get(key) ?? null,
 *   start: async (roots: string[]) => {
 *     started.push(roots)
 *     return { refused: 'no' }
 *   },
 *   hold: (work: Promise<unknown>) => void work,
 * }
 * let a = { sha: '', original: '', type: '', module: 'm' }
 * // The first page loads its modules; the next, the record made behind it.
 * assertEquals(await packs(['main.ts'], { 'main.ts': a }, how), null)
 * assertEquals(await packs(['main.ts'], { 'main.ts': a }, how), {
 *   refused: 'no',
 * })
 * assertEquals(started, [['main.ts']])
 * // Visitors who arrive together all get a pack that is already kept.
 * let fresh = pagePacks()
 * let held = { ...how, read: async () => ({ refused: 'kept' }) }
 * let ask = () => fresh(['main.ts'], { 'main.ts': a }, held)
 * assertEquals(await Promise.all([ask(), ask()]), [
 *   { refused: 'kept' },
 *   { refused: 'kept' },
 * ])
 * // Arriving together where none is kept starts one, not two.
 * let none = pagePacks(), starts = 0
 * let missing = {
 *   ...how,
 *   read: async () => null,
 *   start: async () => (starts++, null),
 * }
 * let look = () => none(['main.ts'], { 'main.ts': a }, missing)
 * assertEquals(await Promise.all([look(), look()]), [null, null])
 * assertEquals(starts, 1)
 * // One another process keeps meanwhile is the next page's.
 * let found = { ...missing, read: async () => ({ refused: 'elsewhere' }) }
 * assertEquals(await none(['main.ts'], { 'main.ts': a }, found), {
 *   refused: 'elsewhere',
 * })
 * ```
 */
export let pagePacks = (again = 30_000, most = 512): PagePacks => {
  let packs = new Map<string, Packing>()
  let asked = new Map<string, number>()
  let bounded = <V>(map: Map<string, V>) => {
    for (let old of map.keys()) {
      if (map.size <= most) break
      map.delete(old)
    }
  }
  let keep = (key: string, pack: Packing | null) => {
    if (!pack) return
    packs.set(key, pack)
    bounded(packs)
    asked.delete(key)
  }
  return async (
    roots: string[],
    assets: Assets,
    how: {
      read: (key: string) => Promise<Packing | null>
      start: (roots: string[], assets: Assets) => Promise<Packing | null>
      hold: (work: Promise<unknown>) => void
    },
  ): Promise<Packing | null> => {
    let key = await packKey(roots, assets)
    let kept = packs.get(key)
    if (kept) return kept
    // Each request reads for itself: a Worker's request can't wait on another's
    // read, and a pack this process found missing may be kept by now.
    let got = await how.read(key)
    if (got) {
      keep(key, got)
      return got
    }
    // Another request may have started it, or finished it, during the read.
    if (packs.has(key)) return packs.get(key)!
    let began = asked.get(key)
    if (began != null && Date.now() - began < again) return null
    asked.set(key, Date.now())
    bounded(asked)
    how.hold(how.start(roots, assets).then((pack) => keep(key, pack)))
    return null
  }
}
