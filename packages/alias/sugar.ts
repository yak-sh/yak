// The shorthand: a name written on the entity it names.
//
// A key is its own entity — `{key: {of, value}, alias: {}}` — which is the
// right shape to store and the wrong shape to write by hand. What people
// actually write is the name beside the entity:
//
//   { entity: { eid: '$r' }, alias: { name: 'recipe:lemon-cakes' },
//     doc: { title: 'Lemon cakes' } }
//
// A new entity's first name stays on it, and its eid is derived from the
// name (./named.ts). Any other name is rewritten by the `normalize` phase: the
// `alias` component comes off the bundle and a key entity is added beside it,
// pointing back. Everything after
// that belongs to @yaks/key — the derived id, the deduplication that lands a
// repeat on one row, the rejection when another entity already has the name —
// because a name is simply a kind of key.
//
// It runs before `admit`, which is why `name` may be a property the vocabulary
// has never heard of: the shorthand is consumed before the vocabulary is
// consulted.

import type { Bundle, Hook } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { isAlias } from '@yaks/graph'
import { KEY, keyed } from '@yaks/key'
import { ALIAS, namedEid, nameOf } from './comp.ts'

/**
 * The `normalize` hook that turns `alias{name}` on an entity into what it
 * stands for. A new entity's first name stays on it: its eid is derived from
 * the name (./named.ts), so the name costs one row of the entity's own rather
 * than a second entity. A further name, or one given to an entity that
 * already has an eid, becomes a key entity pointing back. A bundle carrying
 * the component with no `name` (`alias: {}`) is a key entity itself and is
 * left exactly alone.
 */
export let split = (): Hook => (bundles) => {
  let out: Bundle[] = []
  let kept = new Map<string, string>()
  for (let b of bundles) {
    let name = nameOf(b)
    if (!name) {
      out.push(b)
      continue
    }
    if (b[KEY] != null) {
      throw new Refused(
        `${b.entity.eid} states a key and a name at once — a key's value is ` +
          'key.value, and alias{name} is how an entity says its name',
      )
    }
    let eid = b.entity.eid
    let first = kept.get(eid)
    // A new entity's eid, or the one its name derives: a composition that
    // gives aliases their ids before a store sees them (@yaks/reach `minted`)
    // derives this one from the name, as the store's mint phase would.
    let own = isAlias(eid) || eid == namedEid(name)
    if (own && (first == null || first == name)) {
      kept.set(eid, name)
      out.push(b)
      continue
    }
    let { [ALIAS]: _, ...rest } = b
    out.push(rest as Bundle)
    out.push(keyed(ALIAS, eid, name))
  }
  return out
}
