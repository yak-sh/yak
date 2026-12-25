// One creature an owner puts at a spot with /spawn: which creature a word
// names, the row the worker writes for it, and the home a page grows from
// that row. A spawned creature is one stored row, `spawned{beast, lvl, x, z,
// roam}` with its `place`, because nothing else could derive it; a den's
// creatures are derived on every page instead (homes.ts). The row's eid is
// the creature's, so the slain row that names it keeps it down for good.
import { placeOf } from './area.ts'
import { type Beast, BEASTS } from './beasts.ts'
import { comp, str } from './bundle.ts'
import { FIGURES, lend, lenderOf } from './figure.ts'
import type { Home } from './homes.ts'
import type { Bundle } from './net.ts'
import { nameIn } from './names.ts'
import { QUESTS } from './quests.ts'
import { hashOf } from '@yaks/game'
import { entriesOf, killsOf, levelOf, xpOf } from './rules.ts'
import { nameOf } from './target.ts'

/** Three metres ahead, in the same yaw convention as play.ts. */
export let frontOf = (at: { x: number; z: number }, yaw: number) => ({
  x: at.x + Math.sin(yaw) * 3,
  z: at.z + Math.cos(yaw) * 3,
})

/** How far a spawned creature wanders from where it was put, in metres. */
export let ROAM = 6

/**
 * The creature a word names, by eid: its eid, its alias (beast:boar), the
 * alias's last word (boar), or its name (Bristleboar). `beasts` are the
 * store's `beast_design` rows and `keys` its alias keys, `key{of, value}`.
 * Nothing when no creature answers.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let beasts = [
 *   { entity: { eid: 'b1' }, beast_design: { name: 'Bristleboar' } },
 *   { entity: { eid: 'b2' }, beast_design: { name: 'Bog slime' } },
 *   { entity: { eid: 'b3' }, beast_design: { name: 'Bog slime' } },
 * ]
 * let keys = [
 *   { entity: { eid: 'k1' }, key: { of: 'b1', value: 'beast:boar' } },
 *   { entity: { eid: 'k2' }, key: { of: 'b2', value: 'beast:bogslime' } },
 * ]
 * let named = (word: string) => creatureNamed(word, beasts, keys)
 * assertEquals(
 *   ['beast:boar', 'boar', 'Bristleboar', 'b1'].map(named),
 *   ['b1', 'b1', 'b1', 'b1'],
 * )
 * assertEquals([named('beast:bogslime'), named('wyrm')], ['b2', null])
 * ```
 *
 * A word two creatures answer to throws, since the alias tells them apart.
 *
 * ```ts
 * import { assertThrows } from '@std/assert'
 * let slime = (eid: string) => ({
 *   entity: { eid },
 *   beast_design: { name: 'Bog slime' },
 * })
 * assertThrows(
 *   () => creatureNamed('bog slime', [slime('b2'), slime('b3')], []),
 *   Error,
 *   'use its alias',
 * )
 * ```
 */
export let creatureNamed = (
  word: string,
  beasts: Bundle[],
  keys: Bundle[],
): string | null => {
  let eids = new Set(beasts.map((b) => b.entity.eid))
  let w = word.trim()
  if (eids.has(w)) return w
  let want = nameOf(w)
  if (!want) return null
  let aliased = keys.flatMap((k) => {
    let [value, of] = nameIn(k) ?? []
    return of && value && eids.has(of) &&
        [value, value.split(':').at(-1)!].some((v) => nameOf(v) == want)
      ? [of]
      : []
  })
  let titled = beasts
    .filter((b) => nameOf(String(comp(b, 'beast_design').name ?? '')) == want)
    .map((b) => b.entity.eid)
  let found = [...new Set([...aliased, ...titled])]
  if (found.length > 1) {
    throw new Error(`Several creatures are called ${w}; use its alias.`)
  }
  return found[0] ?? null
}

/**
 * A hero's level, from their slain and journal rows, as their page counts it
 * (play.ts): the level a creature they spawn fights at.
 *
 * ```ts
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * import { assert, assertEquals } from '@std/assert'
 * import { beastId } from './beasts.ts'
 * let slime = beastId('beast:slime')!
 * let kills = Array.from({ length: 10 }, (_, i) => ({
 *   entity: { eid: `s${i}` },
 *   slain: { creature: `c${i}`, by: 'p', beast: slime, at: i, xp: 14 },
 * }))
 * assertEquals(heroLevel([], []), 1)
 * assert(heroLevel(kills, []) > 1)
 * ```
 */
export let heroLevel = (slain: Bundle[], journal: Bundle[]): number =>
  levelOf(xpOf(killsOf(slain), QUESTS, entriesOf(journal)))

/** The row /spawn writes: creature `beast` standing at (x, z), fighting at
 * `lvl`, in the region and chunk that spot belongs to. */
export let spawnedAt = (
  beast: string | null,
  x: number,
  z: number,
  lvl: number,
  eid: string = crypto.randomUUID(),
): Bundle => ({
  entity: { eid },
  spawned: { ...(beast ? { beast } : {}), lvl, x, z, roam: ROAM },
  place: placeOf(x, z),
})

/**
 * The home a page grows a spawned creature from: it wanders from where it
 * was put, fights at its own level whatever land it stands in, and has no
 * respawn, so its first fall is its last. Nothing for a row whose creature is
 * not decided yet.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { fallOf } from './rules.ts'
 * let home = homeOf(spawnedAt('b1', 10, 20, 7, 'e1'))!
 * assertEquals([home.eid, home.beast, home.lvl, home.home], [
 *   'e1',
 *   'b1',
 *   7,
 *   [10, 20],
 * ])
 * let year = 365 * 24 * 3600e3
 * assertEquals(fallOf([{ at: 1 }], home.respawn ?? Infinity, year).down, true)
 * assertEquals(homeOf({ entity: { eid: 'e2' }, spawned: { x: 1, z: 1 } }), null)
 * ```
 */
export let homeOf = (row: Bundle): Home | null => {
  let { lvl, x, z, roam } = comp(row, 'spawned')
  let beast = kindOf(row)
  let { level } = comp(row, 'place')
  if (
    typeof beast != 'string' || typeof level != 'string' ||
    typeof x != 'number' || typeof z != 'number'
  ) return null
  let eid = row.entity.eid
  return {
    eid,
    beast,
    level,
    home: [x, z],
    roam: typeof roam == 'number' ? roam : ROAM,
    seed: hashOf(eid),
    spawned: true,
    lvl: typeof lvl == 'number' ? lvl : 1,
  }
}

/** The spawned creatures within `r` metres of (x, z), of `rows`. */
export let spawnedNear = (
  rows: Bundle[],
  x: number,
  z: number,
  r: number,
): Home[] =>
  rows.flatMap((row) => {
    let h = homeOf(row)
    return h && Math.hypot(h.home[0] - x, h.home[1] - z) < r ? [h] : []
  })

/** Current main kind outputs, joined through build.for, never derived ids. */
export let SPAWN_KINDS = '.built.current=true&.built.slot=kind' +
  '&.built.build.build.variant=main&.built.build.build.for.spawned.lvl' +
  '&.fields=built.current,built.slot,built.build.build.variant,' +
  'built.build.build.for.spawned.lvl'

/** Failed main builds and the spawn's description and owner, held in the page graph. */
export let SPAWN_FAILURES = '.failed&.build.variant=main&.build.for.spawned.x' +
  '&.fields=failed.reason,failed.at,build.variant,build.for.spawned.x,' +
  'build.for.created.by,build.for.doc.body&.order=-failed.at&.limit=40'

/** A failed spawn is reported only to the person who asked for it. */
export let spawnNotices = (rows: Bundle[], person: string) => {
  let at = new Map(rows.map((row) => [row.entity.eid, row]))
  return rows.flatMap((row) => {
    let build = comp(row, 'build'), failed = comp(row, 'failed')
    let spawn = at.get(str(build.for))
    if (
      !row.failed || build.variant != 'main' || !spawn?.spawned ||
      comp(spawn, 'created').by != person
    ) return []
    let description = str(comp(spawn, 'doc').body)
    return [{
      eid: row.entity.eid,
      text: `Could not spawn${description ? ` ${description}` : ''}: ${
        str(failed.reason, 'The creature build failed.')
      }`,
      at: Date.parse(str(failed.at)) || 0,
    }]
  })
}

let kinds = new Map<string, string>()

/** Resolve only the current main kind; shadow builds stay review-only. */
export let useSpawnKinds = (rows: Bundle[]) => {
  let at = new Map(rows.map((row) => [row.entity.eid, row]))
  kinds = new Map(rows.flatMap((row) => {
    let built = comp(row, 'built')
    let build = typeof built.build == 'string'
      ? comp(at.get(built.build) ?? { entity: { eid: '' } }, 'build')
      : {}
    return built.current === true && built.slot == 'kind' &&
        build.variant == 'main' && typeof build.for == 'string'
      ? [[build.for, row.entity.eid] as [string, string]]
      : []
  }))
}

/** A named spawn's species, or the main build of a description spawn. */
export let kindOf = (row: Bundle): string | undefined => {
  let beast = comp(row, 'spawned').beast
  return typeof beast == 'string' ? beast : kinds.get(row.entity.eid)
}

let wordsOf = (text: string) =>
  text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w)

/**
 * The creature whose figure a new one wears while its own is made: one of the
 * kind its description asks for, or else any that is no boss. `seed` picks
 * among equals, so every page picks the same.
 *
 * ```ts
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * import { assert, assertEquals } from '@std/assert'
 * import { BEASTS } from './beasts.ts'
 * let worn = (text: string) => BEASTS[standIn(text, 'e1')!].name
 * assertEquals(worn('a large polar bear'), 'Brown bear')
 * assertEquals(worn('boar'), 'Bristleboar')
 * assert(worn('a teapot with legs'))
 * ```
 */
export let standIn = (text: string, seed: string): string | undefined => {
  let asked = wordsOf(text)
  let kin = (b: Beast) => {
    let last = wordsOf(b.name).at(-1) ?? ''
    return asked.some((w) => w == last || w.length > 3 && last.endsWith(w))
  }
  let drawn = Object.values(BEASTS).filter((b) =>
    FIGURES[b.eid] && !b.combat?.boss
  )
  let alike = drawn.filter(kin)
  return (alike.length ? alike : drawn)
    .map((b): [number, string] => [hashOf(seed + b.eid), b.eid])
    .sort(([a], [b]) => b - a)[0]?.[1]
}

// The kind of a spawn, once this page has its design as well.
let designed = (row: Bundle) => BEASTS[kindOf(row) ?? '']

/** Lend a figure to every spawned creature whose own is not made yet: to the
 * spawn itself while its kind is being invented, then to that kind. */
export let lendFigures = (rows: Bundle[]) => {
  for (let row of rows) {
    let eid = row.entity.eid, beast = designed(row)
    lend(
      beast?.eid ?? eid,
      () =>
        lenderOf(eid) ??
          standIn(str(comp(row, 'doc').body) || beast?.name || '', eid),
    )
  }
}

/** A described creature whose kind is still being invented: it wanders as it
 * will once it has one, but can't be fought. */
export type Forming = {
  eid: string
  /** the words it was asked for in */
  name: string
  home: [number, number]
  roam: number
  seed: number
}

/** The creatures still being invented within `r` metres of (x, z), of `rows`,
 * leaving out those whose build failed. */
export let formingNear = (
  rows: Bundle[],
  failures: Bundle[],
  x: number,
  z: number,
  r: number,
): Forming[] =>
  pendingSpawns(rows.filter((row) => !designed(row)), () => false, failures)
    .filter((p) => Math.hypot(p.x - x, p.z - z) < r)
    .map((p) => {
      let row = rows.find((row) => row.entity.eid == p.eid)!
      let { roam } = comp(row, 'spawned')
      return {
        eid: p.eid,
        name: str(comp(row, 'doc').body),
        home: [p.x, p.z],
        roam: typeof roam == 'number' ? roam : ROAM,
        seed: hashOf(p.eid),
      }
    })

/** A pending spot keeps shimmering until its species has a figure or its build fails. */
export let pendingSpawns = (
  rows: Bundle[],
  ready: (beast: string) => boolean,
  failures: Bundle[] = [],
): { eid: string; x: number; z: number }[] =>
  rows.flatMap((row) => {
    let { x, z } = comp(row, 'spawned')
    let beast = kindOf(row)
    let failed = failures.some((build) =>
      build.failed && comp(build, 'build').for == row.entity.eid &&
      comp(build, 'build').variant == 'main'
    )
    return !failed && typeof x == 'number' && typeof z == 'number' &&
        (!beast || !ready(beast))
      ? [{ eid: row.entity.eid, x, z }]
      : []
  })
