import { after } from '@yaks/fp'
import { index, live } from '@yaks/match'
import type { Bundle, Eid } from './bundle.ts'
import type { Access } from './graph.ts'
import type { ReadOpts } from './storage.ts'

/** An ordered set of sources and the entities expected for each of them.
 * A missing or deleted entity reaches `value` as undefined. */
export type Expectation<K, G, T> = {
  keys: readonly K[]
  groups: readonly G[]
  source: (key: K) => Eid
  member: (source: Eid, group: G) => Eid
  comps: string[]
  value: (member: Bundle | undefined) => T
  done: (value: T) => boolean
  failed: (value: T) => boolean
}

/** The same projection by source and by group. Each group lists all keys
 * still missing a completed result, including those whose result failed. */
export type Expected<K, G, T> = {
  rows: {
    key: K
    source: Bundle | undefined
    matches: { group: G; value: T }[]
  }[]
  groups: { group: G; missing: K[]; failed: K[] }[]
}

/** Read sources and members once, preserving the requested order in both
 * dimensions even before all the members have been created. For example,
 * every chapter of a book may need a translation in each of several languages.
 * A new language immediately shows every chapter still untranslated. */
export let expected = <K, G, T>(
  g: Pick<Access, 'get'>,
  plan: Expectation<K, G, T>,
  opts?: ReadOpts,
): Expected<K, G, T> | Promise<Expected<K, G, T>> => {
  let { keys, groups, source, member, comps, value, done, failed } = plan
  let ids = new Set<Eid>()
  let requests = keys.map((key) => {
    let eid = source(key)
    ids.add(eid)
    let members = groups.map((group) => {
      let id = member(eid, group)
      ids.add(id)
      return id
    })
    return { key, eid, members }
  })
  return after(ids.size ? g.get([...ids], comps, opts) : [], (bundles) => {
    let { of } = index(bundles.filter(live))
    let totals: Expected<K, G, T>['groups'] = groups.map((group) => ({
      group,
      missing: [],
      failed: [],
    }))
    let rows = requests.map(({ key, eid, members }) => ({
      key,
      source: of(eid),
      matches: members.map((id, i) => {
        let result = value(of(id))
        if (!done(result)) totals[i].missing.push(key)
        if (failed(result)) totals[i].failed.push(key)
        return { group: groups[i], value: result }
      }),
    }))
    return { rows, groups: totals }
  })
}
