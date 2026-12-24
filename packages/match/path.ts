// What a clause and a directive both read a source with: a dotted path as the
// value it names, on the bundle or on one its references reach, and the
// smallest set of bundles a query's matches lie inside.

import { type Hop, jsonValued, type Vocab, wholeProps } from '@yaks/vocab'
import { type Tag, Unsupported, whole } from '@yaks/sql/operands'
import type { Ctx, Need } from './clause.ts'
import { type Bundle, type Eid, follow, type Index, reader } from './read.ts'

/** The package name an `Unsupported` error carries, so a refusal reports which
 * of the two evaluators refused. */
export let BY = '@yaks/match'

export let isRef = (v: Vocab, hop: Hop) =>
  v.prop(hop.comp, hop.prop)?.category == 'ref'

/** Refuses a path that has a hop before its leaf that is not a reference
 * property, the one thing a path can follow. */
export let chained = (v: Vocab, hops: Hop[]): void => {
  for (let h of hops.slice(0, -1)) {
    if (!isRef(v, h)) {
      throw new Unsupported(
        'a path',
        `.${h.comp}.${h.prop} is not a reference`,
        BY,
      )
    }
  }
}

// A directive's path (order, fields, distinct, tally) resolved to the one
// property it names: on this entity, or on the one a chain of references from
// it reaches (`.fields=review.book.doc.title`), found among the rest the way a
// path predicate finds it.
export type Field = { read: (b: Bundle, among: Index) => unknown; tag: Tag }
export let field = (ctx: Ctx, path: string, projection = false): Field => {
  let hops = ctx.v.aim(path)
  let leaf = hops[hops.length - 1]
  if (!leaf.prop) {
    if (
      !projection || wholeProps(ctx.v, leaf.comp).length ||
      ctx.v.comp(leaf.comp)?.computed
    ) {
      throw whole(ctx.v, leaf.comp, BY, path)
    }
    if (hops.length == 1) {
      return { read: (b) => b[leaf.comp] ? 1 : 0, tag: 'number' }
    }
    // A marker an entity reached through references wears
    // (`.fields=member.space.featured`).
    chained(ctx.v, hops)
    let reach = follow(hops)
    return {
      read: (b, among) => reach(b, among)?.[leaf.comp] ? 1 : 0,
      tag: 'number',
    }
  }
  chained(ctx.v, hops)
  let read = reader(ctx.v, leaf.comp, leaf.prop, ctx.computed)
  if (!read) throw new Unsupported('a computed property here', path, BY)
  if (read.tag == 'jsonb' && !projection) {
    let at = `${leaf.comp}.${leaf.prop}`
    throw new Unsupported(
      'ordering by it',
      jsonValued(at),
      BY,
    )
  }
  if (hops.length == 1) return { read: read.read, tag: read.tag }
  let reach = follow(hops)
  return {
    read: (b, among) => {
      let t = reach(b, among)
      return t ? read.read(t, among) : null
    },
    tag: read.tag,
  }
}

// The bundles a run tests: the smallest of the sets the query's matches lie
// inside that the source can hand over, or all of them. An array hands over
// only what it holds, so it is scanned; an id list is looked up one by one.
export let candidates = (needs: Need[], among: Index): Iterable<Bundle> => {
  let best: Iterable<Bundle> | undefined
  let size = Infinity
  // Several groups read as one, when together they are the smallest yet.
  let groups = (sets: ReadonlyMap<Eid, Bundle>[]) => {
    let total = sets.reduce((sum, s) => sum + s.size, 0)
    if (total >= size) return
    size = total
    if (sets.length == 1) {
      best = sets[0].values()
      return
    }
    let all: Bundle[] = []
    for (let s of sets) for (let b of s.values()) all.push(b)
    best = all
  }
  for (let n of needs) {
    if ('eids' in n) {
      if (n.eids.length >= size) continue
      size = n.eids.length
      best = n.eids.flatMap((eid) => among.of(eid) ?? [])
    } else if ('keys' in n) {
      if (among.keyed) {
        groups(n.keys.map((k) => among.keyed!(n.comp, n.prop, k)))
      }
    } else if ('range' in n) {
      if (among.ranged) groups(among.ranged(n.comp, n.prop, ...n.range))
    } else if (among.wearing) {
      let set = among.wearing(n.comp)
      if (set.size >= size) continue
      size = set.size
      best = set.values()
    }
  }
  return best ?? among.list
}
