// The store's names: each readable name, such as beast:boar or sfx:wolf,
// to the eid it names, and back. A store keeps a name on the entity it
// names, alias{name}, or as a key entity, key{of, value} (@yaks/alias), so
// code and data may name an entity by a name a person reads while every
// stored reference holds its eid. Each lookup asks the graph that holds the
// rows; none are kept here.
import { type Built, line } from '@yaks/query'
import { comp } from './bundle.ts'
import type { Bundle } from './net.ts'

/** A graph over memory holding the store's alias rows: the page's
 * (net.ts `names`), or one a request fills (name-rows.ts). */
export type Names = {
  read: (query: Built) => Bundle[] | Promise<Bundle[]>
}

let held: Names | undefined
let first = (query: Built) => (held?.read(query) as Bundle[] | undefined)?.[0]

/** A row's name and the eid it names: an alias key, `key{of, value}`, or a
 * name kept on the entity it names, `alias{name}` (@yaks/alias). */
export let nameIn = (row: Bundle): [string, string] | undefined => {
  let own = comp(row, 'alias').name
  if (typeof own == 'string' && own) return [own, row.entity.eid]
  let k = comp(row, 'key')
  return typeof k.value == 'string' && typeof k.of == 'string'
    ? [k.value, k.of]
    : undefined
}

/** Look names up in this graph from now on. */
export let useNames = (from: Names) => {
  held = from
}

/** The eid an alias names. */
export let named = (name: string): string | undefined => {
  let row = first(line`.alias.name=${name}`) ??
    first(line`.alias&.key.value=${name}`)
  return row && nameIn(row)?.[1]
}

/** An entity's alias, by its eid: the name kept on it, or else a key's. */
export let aliasOf = (eid: string): string | undefined => {
  let row = first(line`.entity.eid=${eid}&.alias.name`) ??
    first(line`.alias&.key.of=${eid}`)
  return row && nameIn(row)?.[0]
}
