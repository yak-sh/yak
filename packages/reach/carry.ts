// A row delivered to another graph: an entity wearing `carry{to}` is owed to
// the graph of the person `to` names, and `carry.at` says when that graph took
// it. Writing `carry` is an ordinary local write, such as a step's
// (@yaks/workflow); `carry_send` (./effects.ts) does the sending after it
// commits. The entity keeps its eid there, so a delivery made twice is one row.
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'

/** The `carry` component. */
export type Carry = {
  /** the person whose own graph should hold this entity too */
  to?: Eid
  /** when that graph took it, ISO */
  at?: string
}

/** Where a graph takes in a row carried to it. */
export let CARRIED_PATH = '/carried'

/** The part of an entity another graph can hold: its eid and the components
 * `vocab` declares and a client may write, without the properties only a
 * server says (`created`, `carry.at`) and without its number, which is each
 * store's own. The sender asks it of its own vocabulary and the receiver of
 * its, so a word either lacks is left behind and the rest still lands. */
export let portable = (b: Bundle, vocab: Vocab): Bundle => {
  let out: Bundle = { entity: { eid: b.entity.eid } }
  for (let [name, value] of Object.entries(b)) {
    if (name == 'entity' || name == 'carry' || /^[$_]/.test(name)) continue
    if (!value || typeof value != 'object' || !vocab.comp(name)?.wire) continue
    let held = Object.entries(value as Comp)
    let kept = held.filter(([p, v]) => {
      let prop = vocab.prop(name, p)
      return v != null && prop && !prop.stamped
    })
    if (kept.length || !held.length) out[name] = Object.fromEntries(kept)
  }
  return out
}
