// The other direction: a name used where an eid is expected.
//
// Once an entity has the name `lemon-cake`, that name is accepted anywhere its
// id is — in a reference property (`comment: {target: 'lemon-cake'}`), as a
// bundle's own `entity.eid`, and by any caller that reads entities by id. The
// fleet's own store has resolved bare names alongside eids for as long as it
// has had them (src/db.ts `resolveId`); this is the same lookup without the
// ambiguity, since a name is unique in the store, so exactly one entity has it
// or none does.
//
// Live eids are checked first. An id with components and no tombstone means
// that entity, even
// if some other entity has the same string as a name. A caller who wrote an id
// down must never find their write land on a different row because a name was
// later created over it.
//
// A name's key entity has an id derived from the name (@yaks/key). Read
// that key alone first, then check for a live eid only where a key exists.
// Ordinary references do not gather the entity's computed properties just to
// resolve its name. A migration can preserve a former UUID or content address
// as a key, so those addresses are checked too.

import type { Eid, ReadTx } from '@yaks/graph'
import { after } from '@yaks/fp'
import { alive } from '@yaks/graph/bundle'
import { KEY, ofOf } from '@yaks/key'
import { ALIAS, aliasEid, namedEid, nameOf } from './comp.ts'

/** A batch-local `$alias` is not a stored address. All other addresses may
 * have a key, including a former identity preserved by a migration. */
export let wordish = (id: string): boolean => !!id && !id.startsWith('$')

/**
 * Resolves these ids to the eids they name. The returned map holds only the ids
 * that changed, so a caller reads it as `at.get(id) ?? id`, and an empty map
 * means every id was already an eid.
 *
 * This is the shared entry point: a graph built with this plugin asks it
 * through `graph.address(ids)` for an MCP tool that takes ids, a query that
 * names one, and every id a write names.
 */
export let addressed = (
  tx: Pick<ReadTx, 'get'>,
  ids: string[],
): Map<string, Eid> | Promise<Map<string, Eid>> => {
  let ask = [...new Set(ids.filter(wordish))]
  if (!ask.length) return new Map()
  // Most references have no alias. Read only the key first: gathering the
  // referenced entity here would evaluate its computed properties just to
  // discover that its identity did not need resolving.
  // A name lives at one of two eids: on the entity it names, whose eid it
  // derived (./named.ts), or on a key entity pointing at it. One read asks
  // both.
  let names = ask.map((id) => [id, aliasEid(id), namedEid(id)] as const)
  return after(
    tx.get(names.flatMap(([, key, own]) => [key, own]), [KEY, ALIAS]),
    (keys) => {
      let by = new Map(keys.map((b) => [b.entity.eid, b]))
      let named = new Map(names.flatMap(([id, key, own]) => {
        let mine = by.get(own)
        if (alive(mine) && nameOf(mine) == id) return [[id, own] as const]
        let of = ofOf(by.get(key))
        return of ? [[id, of] as const] : []
      }))
      if (!named.size) return new Map<string, Eid>()
      return after(tx.get([...named.keys()]), (rows) => {
        let live = new Map(rows.map((b) => [b.entity.eid, b]))
        let at = new Map<string, Eid>()
        for (let [id, of] of named) {
          // A live eid wins. An empty identity or tombstone is only a name.
          if (alive(live.get(id))) continue
          at.set(id, of)
        }
        return at
      })
    },
  )
}
