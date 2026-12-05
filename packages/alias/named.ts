// A name kept on the entity it names.
//
// A new entity's first name stays on it as `alias{name}`, and its eid is
// derived from the name (`namedEid`), the way a component's declared identity
// derives one. The name then costs the entity one row of its own, where a key
// entity beside it cost a second entity: its spine, its stamps, its key and
// their versions, 22 rows in an app's store against the named entity's 15
// (jeff/youtube-archive, 2026-12-05).
//
// Names a key entity already holds keep working, and keep one name to one
// entity, whichever way each was written:
//
// - a new entity named by a name a key holds lands on the key's holder, as a
//   repeated seed always has;
// - a new entity named by the name of a deleted entity takes a fresh eid and a
//   key, leaving the grave to the deleted entity's restore;
// - a key claiming a name an entity holds on itself is refused, naming it, or
//   lands on it where the key's entity was minted by this write, and is
//   dropped where it names the entity holding it.
//
// It runs at `mint`, after the graph has given each `$alias` its id, so the
// ids it compares are the ones the write will use.

import type { Bundle, Comp, Eid, Hook } from '@yaks/graph'
import { after } from '@yaks/fp'
import { alive, dead } from '@yaks/graph/bundle'
import { mint } from '@yaks/graph/mint'
import { Refused } from '@yaks/graph/errors'
import { substitute } from '@yaks/graph/identity'
import { KEY, keyed, ofOf, valueOf } from '@yaks/key'
import type { Vocab } from '@yaks/vocab'
import { ALIAS, aliasEid, namedEid, nameOf } from './comp.ts'

/** How `alias{name}` derives its entity's id: the eid the name names. */
export let derive = (comp: Comp): Eid =>
  typeof comp.name == 'string' && comp.name ? namedEid(comp.name) : ''

let refuse = (name: string, holder: Eid) =>
  new Refused(
    `alias ${name} is ${holder}'s — say it of that entity, or give this ` +
      'one another name',
  )

/** The `mint` hook keeping a name to one entity across both places a name
 * is kept. */
export let named = (): Hook => (bundles, tx, _err, context) => {
  let keys = bundles.filter((b) =>
    b[ALIAS] != null && !nameOf(b) && valueOf(b) && ofOf(b)
  )
  let direct = bundles.filter((b) => nameOf(b))
  if (!direct.length && !keys.length) return bundles
  let names = [
    ...new Set([...direct.map((b) => nameOf(b)!), ...keys.map(valueOf)]),
  ] as string[]
  let ask = names.flatMap((n) => [aliasEid(n), namedEid(n)])
  return after(tx.get(ask, [KEY, ALIAS]), (rows) => {
    let by = new Map(rows.map((r) => [r.entity.eid, r]))
    let keyHolder = (n: string) => ofOf(by.get(aliasEid(n)))
    let nameHolder = (n: string) => {
      let r = by.get(namedEid(n))
      return alive(r) && nameOf(r) == n ? r.entity.eid : undefined
    }
    let ours = new Set(
      bundles.flatMap((b) => b.$alias == null ? [] : [b.entity.eid]),
    )
    let at = new Map<Eid, Eid>()
    let out: Bundle[] = []
    for (let b of bundles) {
      let eid = b.entity.eid
      let name = nameOf(b)
      if (name) {
        let { [ALIAS]: _, ...rest } = b
        let holder = keyHolder(name)
        if (eid == namedEid(name)) {
          let mine = ours.has(eid)
          if (holder && holder != eid) {
            // Named by a key already: this write patches the key's holder.
            if (!mine) throw refuse(name, holder)
            at.set(eid, holder)
            out.push(rest as Bundle)
            continue
          }
          let own = by.get(eid)
          if (mine && own && dead(own)) {
            // The name's own eid is a deleted entity's, kept for its restore:
            // a new entity takes a fresh eid, and the name is a key.
            let fresh = mint()
            at.set(eid, fresh)
            out.push(rest as Bundle, keyed(ALIAS, fresh, name))
            continue
          }
          out.push(b)
          continue
        }
        // Another component named the entity first: the name is a key.
        let held = nameHolder(name)
        if (held && held != eid) throw refuse(name, held)
        if (holder && holder != eid) throw refuse(name, holder)
        out.push(rest as Bundle)
        if (!holder) out.push(keyed(ALIAS, eid, name))
        continue
      }
      if (keys.includes(b)) {
        let value = valueOf(b)!, of = ofOf(b)!
        let held = nameHolder(value)
        if (held == of) continue
        if (held) {
          if (!ours.has(of)) throw refuse(value, held)
          at.set(of, held)
          continue
        }
      }
      out.push(b)
    }
    if (!at.size) return out
    let vocab = (context?.graph as { vocab?: Vocab } | undefined)?.vocab
    if (!vocab) {
      throw new Error('a name resolved onto its holder needs a vocabulary')
    }
    return substitute(out, vocab, at)
  })
}
