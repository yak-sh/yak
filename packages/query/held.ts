// A query's names turned one by one: each path read where it stands, a
// component, then one of its properties, then past a reference another
// component, or past a reverse association a property of the component it
// reaches. ./stored.ts turns them to identities and back; `asHeld` turns them
// to the names a vocabulary holds its words under.

import type { Vocab } from '@yaks/vocab'
import type { And, Clause, Slot, Value } from './ast.ts'

// A path turned name by name, from the component whose property may come
// first (a reverse test's child, past its association): the names, and the
// component the path ends on.
export type Turn = {
  path: (path: string[], from?: string) => [string[], string?]
  kind: (name: string) => string
}
let kindValue = (value: Value, kind: Turn['kind']): Value => {
  if (value.kind == 'scalar') return { ...value, raw: kind(value.raw) }
  if (value.kind == 'list') {
    return {
      ...value,
      items: value.items.map((v) =>
        v.kind == 'scalar' ? { ...v, raw: kind(v.raw) } : v
      ),
    }
  }
  return value
}

// The clauses with every path turned. Unturned, a clause is itself.
export let turned = (c: Clause, turn: Turn, from?: string): Clause => {
  let one = (path: string[]) => kept(path, turn.path(path, from)[0])
  switch (c.kind) {
    case 'and':
    case 'or': {
      let clauses = c.clauses.map((x) => turned(x, turn, from))
      return clauses.every((x, i) => x === c.clauses[i]) ? c : { ...c, clauses }
    }
    case 'pred': {
      let [out, at] = turn.path(c.path, from)
      let path = kept(c.path, out)
      let kinds = c.path.length == 1 && c.path[0] == 'kind' && c.op == '=' &&
        c.value
      let value = kinds ? kindValue(c.value!, turn.kind) : c.value
      let where = c.where && turned(c.where, turn, at)
      return path === c.path && where === c.where &&
          (!kinds || JSON.stringify(value) == JSON.stringify(c.value))
        ? c
        : { ...c, path, ...value ? { value } : {}, ...where ? { where } : {} }
    }
    case 'walk':
    case 'distinct':
    case 'tally': {
      let path = one(c.path)
      return path === c.path ? c : { ...c, path }
    }
    case 'fields': {
      let fields = c.fields.map((f) => {
        let path = one(f.path)
        return path === f.path ? f : { ...f, path }
      })
      return fields.every((f, i) => f === c.fields[i]) ? c : { ...c, fields }
    }
    case 'order': {
      let down = c.value.startsWith('-') ? '-' : ''
      let value = down + one(c.value.slice(down.length).split('.')).join('.')
      return value == c.value ? c : { ...c, value }
    }
    case 'ensure':
    case 'mutable': {
      let was = c.prop ? [c.comp, c.prop] : [c.comp]
      let now = one(was)
      if (now === was) return c
      let [comp, prop] = now
      return { ...c, comp, ...prop ? { prop } : {} }
    }
    case 'gate':
    case 'resource':
    case 'gone': {
      let comp = one([c.comp])[0]
      return comp == c.comp ? c : { ...c, comp }
    }
    case 'join': {
      let slots = (was: Slot[]) => {
        let now = was.map((s) => {
          let path = one(s.path)
          return path === s.path ? s : { ...s, path }
        })
        return now.every((s, i) => s === was[i]) ? was : now
      }
      let mine = slots(c.slots)
      let others = c.with.map((w) => {
        let query = turned(w.query, turn) as And
        let theirs = slots(w.slots)
        return query === w.query && theirs === w.slots
          ? w
          : { query, slots: theirs }
      })
      return mine === c.slots && others.every((w, i) => w === c.with[i])
        ? c
        : { ...c, slots: mine, with: others }
    }
    default:
      return c
  }
}

// A path turned, or the same path where it named each word as it was.
let kept = (was: string[], now: string[]): string[] =>
  now.length == was.length && now.every((name, i) => name === was[i])
    ? was
    : now

export let pathBy = (
  v: Vocab,
  word: (name: string, id?: string) => string,
): Turn => {
  let kindOf = (name: string) => {
    let kind = v.kind(name)
    return word(kind?.name ?? name, kind?.id)
  }
  let path: Turn['path'] = (path, from) => {
    let at = from
    let out = path.map((name) => {
      let p = at ? v.prop(at, name) : undefined
      let assoc = !p && v.assoc(name)
      let comp = !p && !assoc ? v.held(name) : undefined
      at = assoc ? assoc.comp : comp
      if (p) return word(p.prop, p.id)
      if (comp) return word(comp, v.comp(comp)?.id)
      if (assoc) return name
      return kindOf(name)
    })
    return [out, at]
  }
  return { path, kind: kindOf }
}

/**
 * The same query naming each word as `v` holds it (`Vocab.held`): a
 * component, property or kind written by its identity or its full label reads
 * as the name `v` keeps it under, which a store's tables and columns are
 * named for. A query already written so is returned as it is.
 *
 * ```ts
 * import { asHeld, parse } from '@yaks/query'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let [TRIP, EUROS] = [1, 2].map(() => crypto.randomUUID())
 * let v = loadVocab({
 *   $defs: {
 *     cost: {
 *       $id: `urn:uuid:${TRIP}`,
 *       component: true,
 *       properties: { euros: { $id: `urn:uuid:${EUROS}`, type: 'number' } },
 *     },
 *   },
 * })
 * equal(asHeld(parse(`.${TRIP}.${EUROS}>10`), v), parse('.cost.euros>10'))
 * let q = parse('.cost.euros>10')
 * equal(asHeld(q, v) === q, true)
 * ```
 */
export let asHeld = <C extends Clause>(q: C, v: Vocab): C =>
  turned(q, pathBy(v, (name) => name)) as C
