// Resolving the ids written in a query to the eids they refer to, and a kind
// named where a component goes to the components it is (@yaks/query `kinded`).
//
// A person types the id they can remember — `T-37584`, `jeff` — while the
// store keys rows by eid, and every entry point owes them that translation:
// `addressed()` (tool.ts) does it for a tool's arguments, and @yaks/alias's
// normalize hook does it for a batch's reference properties. Reads did not, so
// `.decided.by=jeff` matched nothing while `.decided.by=<eid>` matched.
//
// A query names an entity in exactly five places: the entity's own eid
// (`.entity.eid=#47e9678bdf`, or the handle alone, `#47e9678bdf *`), a
// reference property's value (`.decided.by=jeff`),
// the reverse-reference filter `.refs=`, a walk's target (`.requires->T-42`)
// and the neighbour filter `.near=`. Nowhere else —
// `.task.status=done` is an enum, and a value that happens to be somebody's name
// must not be turned into their eid just because it sat on a scalar property.
//
// Which properties are references is the vocabulary's to say, so this takes
// one; which entity a name belongs to is a plugin's, so `addressing` takes an
// `address` function between its two halves.

import {
  bare,
  type Clause,
  kinded,
  map,
  parse,
  type Query as Ast,
  type Value,
} from '@yaks/query/core'
import type { Vocab } from '@yaks/vocab'
import { after, frozen } from '@yaks/fp'
import type { Eid } from './bundle.ts'
import type { Query } from './storage.ts'

/** What one id maps to. Collecting the ids and rewriting them are the same
 * traversal with two different functions of this type. */
type Says = (id: string) => string

/** Whether a predicate's leaf is a reference property — the only kind of
 * predicate whose value is an entity. A path's earlier segments dereference
 * through properties; its leaf is what the value is compared against. */
let refs = (vocab: Vocab, c: Clause & { kind: 'pred' }): boolean => {
  // Only the two equality forms compare a whole id. `~=` is a substring of
  // whatever is stored, and a range of eids means nothing.
  if (c.op != '=' && c.op != '!=') return false
  // The entity's own eid names the entity it is.
  if (c.path.join('.') == 'entity.eid') return true
  let hops
  try {
    hops = vocab.aim(c.path.join('.'), bare(c))
  } catch {
    return false
  }
  let leaf = hops[hops.length - 1]
  return !!leaf?.prop && vocab.prop(leaf.comp, leaf.prop)?.category == 'ref'
}

/** A value's id-shaped leaves, mapped. A list means any-of, so each item names
 * an entity; a range and a relative time expression name none. An empty scalar
 * is the "property is absent" form (`!decided.by`) and names nothing either.
 */
let value = (v: Value, f: Says): Value => {
  if (v.kind == 'scalar' && v.raw) {
    let raw = f(v.raw)
    return raw == v.raw ? v : { ...v, raw }
  }
  if (v.kind == 'list') {
    let items = v.items.map((i) => value(i, f))
    return items.every((item, i) => item === v.items[i]) ? v : { ...v, items }
  }
  return v
}

/** One clause with every id that names an entity mapped through `f`. */
let mapped = (vocab: Vocab, c: Clause, f: Says): Clause =>
  map(c, (c) => {
    if ((c.kind == 'refs' && c.op == '=' || c.kind == 'near') && c.value) {
      let next = f(c.value)
      return next == c.value ? c : { ...c, value: next }
    }
    if (c.kind == 'walk') {
      let target = f(c.target)
      return target == c.target ? c : { ...c, target }
    }
    if (c.kind == 'pred' && c.value && refs(vocab, c)) {
      let next = value(c.value, f)
      return next === c.value ? c : { ...c, value: next }
    }
    return c
  })

/** Bind the current person wherever a query names an entity. */
export let withPerson = (vocab: Vocab, ast: Ast, person: Eid | null): Ast =>
  mapped(vocab, ast, (id) => id == 'me' ? person ?? '\x00me' : id) as Ast

/** Looks up the eids that ids refer to; an id it leaves out stays as written. */
type Address = (
  ids: string[],
) => Map<string, Eid> | Promise<Map<string, Eid>>

/**
 * The read side of name resolution: a query in, the same query with every id
 * it names replaced by the eid it refers to, resolved through `address` in one
 * round trip.
 *
 * The query comes back unchanged when it names no entity, and when nothing it
 * names resolved to something else — a query written with plain eids costs one
 * traversal and no lookup, and the exact text the caller passed is what
 * storage still sees.
 *
 * ```ts
 * // let aim = addressing(vocab)
 * // await aim('.decided.by=jeff', graph.address)  // → the AST, by eid
 * ```
 */
export let addressing = (
  vocab: Vocab,
): (query: Query, address: Address) => Query | Promise<Query> => {
  // What a query says before any id is looked up: its tree with kinds read as
  // components, and the ids it names. Kept for a parsed tree, which is frozen,
  // so a query asked again is not walked again.
  type Said = { ast: Ast; ids: string[] }
  let kept = new WeakMap<Ast, Said>()
  let read = (parsed: Ast): Said => {
    // A kind named where a component goes reads as what the kind is, before
    // anything reads which components the query names.
    let ast = kinded(vocab, parsed) as Ast
    let ids = new Set<string>()
    mapped(vocab, ast, (id) => (ids.add(id), id))
    return { ast, ids: [...ids] }
  }
  return (query, address) => {
    let parsed: Ast = typeof query == 'string' ? parse(query) : query
    let said = kept.get(parsed)
    if (!said) {
      said = read(parsed)
      if (Object.isFrozen(parsed)) {
        // Every later caller is handed this same tree.
        frozen(said.ast)
        kept.set(parsed, said)
      }
    }
    let { ast, ids } = said
    let held = ast === parsed ? query : ast
    if (!ids.length) return held
    return after(
      address([...ids]),
      (at) =>
        at.size ? mapped(vocab, ast, (id) => at.get(id) ?? id) as Ast : held,
    )
  }
}
