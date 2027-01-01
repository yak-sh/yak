// A row delivered to another graph: `carry{row, wanted}` owes `row` to the
// graph of the person whose subscription `wanted` is, and `carry.at` says when
// that graph took it. ./wanted.ts writes one in the commit that makes the row;
// `carry_send` (./effects.ts) does the sending after it commits. The entity
// keeps its eid there, so a delivery made twice is one row.
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'

/** The `carry` component. */
export type Carry = {
  /** the entity to deliver */
  row?: Eid
  /** the subscription that wants it */
  wanted?: Eid
  /** superseded: the person whose graph should hold the entity wearing this */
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
