// The village fires a hero has reached. Each discovery is one identity-keyed
// row, so two visits to the same fire agree on one fact.
import { writer } from './chat.ts'
import { comp } from './bundle.ts'
import type { Bundle, Me } from './net.ts'
import { stored } from './stored.ts'
import { type Village, villageOf, villagesNear } from './terrain.ts'

// Close enough to tend a fire, in metres.
let REACH = 8

type Store = {
  readonly hero: string | null
  client: { ent: (eid: string) => Bundle | undefined }
  mine: (name: string) => Bundle[]
  keep: (...bundles: Bundle[]) => void
}

export let fireNear = (x: number, z: number): Village | null =>
  villagesNear(x, z, REACH)[0] ?? null

const otherFire = (from: Village, to: string) =>
  from.level != to ? villageOf(to) : null

export const fireChoices = (from: Village, known: ReadonlySet<string>) =>
  [...known].filter((to) => !!otherFire(from, to))

/** A fire one may travel to from another village fire. */
export let destination = (
  x: number,
  z: number,
  known: ReadonlySet<string>,
  to: string,
): Village | null => {
  let from = fireNear(x, z)
  return from && known.has(to) ? otherFire(from, to) : null
}

let key = (hero: string) => `mossvale.fires.${hero}`
let browser = {
  get: (hero: string): string[] => {
    try {
      let rows: unknown = JSON.parse(stored.get(key(hero)) ?? '[]')
      return Array.isArray(rows)
        ? rows.filter((id): id is string =>
          typeof id == 'string' && !!villageOf(id)
        )
        : []
    } catch {
      return []
    }
  },
  set: (hero: string, ids: ReadonlySet<string>) =>
    stored.set(key(hero), JSON.stringify([...ids])),
}

/** Discover fires as the hero reaches them; keep signed-in discoveries in
 * the store and a browser copy for the hero made while signed out. */
export let fires = (net: Store) => {
  let me: Me | null = null
  let sent = new Set<string>()
  let heroWas = ''
  let reached = new Set<string>()
  let known = (): Set<string> => {
    let hero = net.hero
    if (!hero) return new Set()
    if (heroWas != hero) {
      heroWas = hero
      reached = new Set(browser.get(hero))
      sent.clear()
    }
    let before = reached.size
    for (let b of net.mine('fire')) {
      let row = comp(b, 'fire')
      if (
        row.player == hero && typeof row.village == 'string' &&
        villageOf(row.village)
      ) reached.add(row.village)
    }
    if (reached.size != before) browser.set(hero, reached)
    return new Set(reached)
  }
  return {
    me: (who: Me) => {
      me = who
    },
    known,
    tick: (
      f: { body: { x: number; z: number }; down: boolean },
    ): Village | null => {
      let hero = net.hero
      if (!hero || f.down) return null
      let visited = known()
      let near = fireNear(f.body.x, f.body.z)
      let found = near && !visited.has(near.level) ? near : null
      if (found) {
        visited.add(found.level)
        reached.add(found.level)
        browser.set(hero, visited)
      }
      // A newly made hero may not have its created stamp yet. Once it does,
      // the same discoveries can be written on its behalf.
      if (writer(net.client.ent(hero)) == me?.person && me?.writes) {
        for (let id of visited) {
          if (
            sent.has(id) || net.mine('fire').some((b) => {
              let row = comp(b, 'fire')
              return row.player == hero && row.village == id
            })
          ) continue
          sent.add(id)
          net.keep({
            entity: { eid: `$fire-${hero}-${id}` },
            fire: { player: hero, village: id },
          })
        }
      }
      return found
    },
  }
}
