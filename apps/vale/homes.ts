// Where each creature of a level lives: for every den (beasts.ts) of a
// creature that suits the level's danger, and every place of the den's kind,
// or the share of them its odds pick (`dens`), homes picked around the place
// from the level's own numbers, where a creature can stand: in the level's
// region, dry, level, clear of trunks and rocks, and nearer that place than
// any place of another kind. A home on a traveled path moves into nearby open
// country. Picked on the smooth ground (terrain.ts `rise`), the homes are the
// same at every voxel size. The same list on every page, and each creature's
// eid is named by its den and its generated slot, so no page has to be told
// what another grew.
import { RADIUS } from '@yaks/voxel/walker'
import { type Beast, BEASTS, type Den } from './beasts.ts'
import { PLANS } from './buildings.ts'
import { isA } from './features.ts'
import { hopsOf, type Level, levelOf, type Place } from './levels.ts'
import { hashOf, rand, uuidOf } from '@yaks/game'
import { memos } from './memos.ts'
import { levelsNear, originOf, regionOf } from './regions.ts'
import { denCanReach, HOME_SHIFT } from './den-reach.ts'
import { sheltered } from './sim.ts'
import { onFoot } from './solid.ts'
import { rise, SHORE, type Spot, steep, vale, wallsNear } from './terrain.ts'

/** A den at one place of a level: the place, by its name. */
export type DenAt = Den & { name: string; place: Place }

/** Whether a creature belongs in a land `hops` roads from home. A creature's
 * native level selects a habitat here; danger.ts gives each encounter its
 * level. A creature that can't be fought suits every land.
 *
 * ```ts
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * import { assertEquals } from '@std/assert'
 * import { beastOf } from './beasts.ts'
 * let at = (name: string, hops: number) => suits(beastOf(name)!, hops)
 * assertEquals(
 *   [at('beast:slime', 0), at('beast:slime', 6), at('beast:thornback', 0)],
 *   [true, false, true],
 * )
 * ```
 */
export let suits = (b: Beast, hops: number): boolean =>
  !b.combat || b.combat.lvl >= 2 * hops - 1 &&
    b.combat.lvl <= 2 * hops + 5 + (b.combat.boss ? 4 : 0)

/**
 * Every place of a level each creature lives around: for each den of a
 * creature that suits the level, each place of its kind, or the share of
 * them its odds pick, each by its own name. Only the level's rows are read,
 * so asking is cheap.
 *
 * ```ts
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * import { assertEquals } from '@std/assert'
 * import { beastId } from './beasts.ts'
 * import { LEVELS } from './levels.ts'
 * let where = (name: string) =>
 *   dens(LEVELS.mossvale).filter((d) => d.beast == beastId(name))
 *     .map((d) => d.name)
 * assertEquals(where('beast:thornback'), ['ridge'])
 * assertEquals(dens(LEVELS.mossvale), dens(LEVELS.mossvale))
 * ```
 */
export let dens = (lv: Level): DenAt[] =>
  Object.values(BEASTS).flatMap((beast) =>
    !suits(beast, lv.habitat ?? hopsOf(lv.id))
      ? []
      : beast.dens.flatMap((den) =>
        Object.entries(lv.places).flatMap(([name, place]) =>
          isA(place.kind, den.near) &&
            rand(hashOf(`${lv.id}/${den.eid}/${name}`), 7) < (den.odds ?? 1)
            ? [{ ...den, name, place }]
            : []
        )
      )
  )

export type Home = {
  eid: string
  /** the creature it is (beasts.ts) */
  beast: string
  /** the named den and landmark for generated wildlife */
  den?: string
  atPlace?: string
  /** the level it belongs to */
  level: string
  /** where it wanders from, in world metres */
  home: Spot
  /** how far it wanders, in metres */
  roam: number
  /** what its wandering is salted with */
  seed: number
  /** seconds from a fall until it is up again; never, without */
  respawn?: number
  /** the level it fights at, where its land does not decide it: a spawned
   * creature fights at its spawner's (spawn.ts) */
  lvl?: number
  /** placed explicitly, even inside village shelter (spawn.ts) */
  spawned?: boolean
  /** one of a roaming herd (herd.ts), whose home moves along its way */
  herd?: boolean
  /** where a herd animal's home was a quarter of a second ago */
  was?: Spot
  /** where a herd animal's owner is looked for, when not at its home */
  by?: { x: number; z: number }
}

/** A level's homes, with the dens they grew from. */
export type Wildlife = { dens: string; homes: Home[] }

// The levels whose homes were checked against the creature index since it
// last changed. New buildings grow every level's homes again, and new
// creatures those of the levels whose dens they change.
let checked = new Set<string>()
let from = BEASTS
let buildings = PLANS
let refresh = () => {
  if (from == BEASTS && buildings == PLANS) return
  if (buildings != PLANS) memos.wildlife.drop()
  checked.clear()
  from = BEASTS
  buildings = PLANS
}
let held = (id: string): Home[] | undefined =>
  checked.has(id) ? memos.wildlife.get(id)?.homes : undefined

/** Every creature a level grows, and where. */
export let homesOf = (id: string): Home[] => {
  refresh()
  let known = held(id)
  if (known) return known
  let got = memos.wildlife.get(id)
  let lv = levelOf(id)!, found = dens(lv), key = JSON.stringify(found)
  if (got?.dens == key) {
    checked.add(id)
    return got.homes
  }
  let v = vale(), [ox, oz] = originOf(id)
  let blocked = (x: number, z: number) =>
    wallsNear(v, x, z).some((w) => Math.hypot(w.x - x, w.z - z) < w.r + 1.5)
  let places = Object.values(lv.places).map((p) => ({
    kind: p.kind,
    at: [ox + p.at[0], oz + p.at[1]],
  }))
  let belongs = (den: DenAt, x: number, z: number, extra = 0) => {
    let [px, pz] = [ox + den.place.at[0], oz + den.place.at[1]]
    let d = Math.hypot(x - px, z - pz)
    return d <= den.within + extra && d >= (den.beyond ?? 0) &&
      places.every((p) =>
        p.kind == den.place.kind || Math.hypot(x - p.at[0], z - p.at[1]) > d
      )
  }
  let out: Home[] = []
  let origin = new Map<string, DenAt>()
  let taken = new Map<string, Spot[]>()
  for (let den of found) {
    let { beast, name, place } = den
    let mine = taken.get(beast) ?? []
    taken.set(beast, mine)
    let key = `${id}/${den.eid}/${name}`
    let salt = hashOf(key)
    let [px, pz] = [ox + place.at[0], oz + place.at[1]]
    let n = 0
    let r = den.within
    for (let tries = 0; n < den.count && tries < 4000; tries++) {
      let x = px + (rand(tries, salt, 1) * 2 - 1) * r
      let z = pz + (rand(tries, salt, 2) * 2 - 1) * r
      if (!belongs(den, x, z) || regionOf(x, z) != id) continue
      if (rise(x, z) <= SHORE || steep(rise, x, z) > 1) continue
      if (blocked(x, z)) continue
      if (mine.some(([a, b]) => Math.hypot(a - x, b - z) < den.apart)) {
        continue
      }
      mine.push([x, z])
      let eid = uuidOf(`${key}/${n++}`)
      origin.set(eid, den)
      out.push({
        eid,
        beast,
        level: id,
        home: [x, z],
        den: den.eid,
        atPlace: name,
        roam: den.roam,
        seed: hashOf(eid),
        respawn: den.respawn,
      })
    }
  }
  // Generate every slot before clearance, so moving one never changes
  // another creature's eid or its falls. A building still removes a home;
  // a traveled path moves it into nearby open country.
  let standing = out.filter((h) => !onFoot(v, ...h.home, RADIUS * 2))
  let clear = standing.filter((h) => !sheltered(v, ...h.home))
  let byEid = new Map(clear.map((h) => [h.eid, h]))
  for (let h of standing) {
    if (!sheltered(v, ...h.home)) continue
    let den = origin.get(h.eid)!, found: Spot | null = null
    let [px, pz] = [ox + den.place.at[0], oz + den.place.at[1]]
    for (let r = 4; r <= HOME_SHIFT && !found; r += 4) {
      for (let j = 0; j < 16; j++) {
        let a = (j + rand(h.seed, 9)) * Math.PI / 8
        let x = h.home[0] + Math.cos(a) * r
        let z = h.home[1] + Math.sin(a) * r
        let d = Math.hypot(x - px, z - pz)
        if (
          d > den.within + HOME_SHIFT || d < (den.beyond ?? 0) ||
          regionOf(x, z) != id
        ) continue
        if (sheltered(v, x, z) || rise(x, z) <= SHORE) continue
        if (steep(rise, x, z) > 1 || blocked(x, z)) continue
        if (onFoot(v, x, z, RADIUS * 2)) continue
        if (
          clear.some((c) =>
            c.beast == h.beast &&
            Math.hypot(c.home[0] - x, c.home[1] - z) < den.apart
          )
        ) continue
        found = [x, z]
        break
      }
    }
    if (found) {
      let moved = { ...h, home: found }
      clear.push(moved)
      byEid.set(h.eid, moved)
    }
  }
  let homes = standing.flatMap((h) => {
    let at = byEid.get(h.eid)
    return at ? [at] : []
  })
  checked.add(id)
  return memos.wildlife.put(id, { dens: key, homes }).homes
}

// How far past its level's cell a creature may live, in metres: as far as a
// region reaches past its cell.
let PAST = 48

/** Homes within sight, warming at most one level that could contribute a home.
 * A level's border can be close even when every den is out of sight. */
export let homesNear = (x: number, z: number, r: number): Home[] => {
  refresh()
  let fresh = false
  return levelsNear(x, z, r + PAST).flatMap((id) => {
    let got = held(id)
    if (!got && !fresh) {
      let lv = levelOf(id)!, [ox, oz] = originOf(id)
      if (
        dens(lv).some((d) =>
          denCanReach(x, z, r, ox + d.place.at[0], oz + d.place.at[1], d.within)
        )
      ) {
        fresh = true
        got = homesOf(id)
      }
    }
    return (got ?? []).filter((h) =>
      Math.hypot(h.home[0] - x, h.home[1] - z) < r
    )
  })
}
