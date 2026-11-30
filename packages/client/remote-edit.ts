import type { Bundle, Comp, Eid } from '@yaks/graph'
import { named, only, projection } from '@yaks/graph'
import { comps, dead, gives } from '@yaks/graph/bundle'
import { isAlias, mint, substitute } from '@yaks/graph/identity'
import { filter, matcher } from '@yaks/match'
import { type Clause, parse } from '@yaks/query/core'
import type { Vocab } from '@yaks/vocab'
import type { Patch } from './remote-relay.ts'

/** Stable for the life of a queued edit, including when its page is reopened. */
export let imageOf = (
  patches: Patch[],
  vocab: Pick<Vocab, 'def'>,
): Bundle[] => {
  let aliases = new Map<Eid, Eid>()
  let rows = patches.map((patch): Bundle => {
    let eid = patch.entity?.eid ?? mint()
    if (isAlias(eid) && !aliases.has(eid)) aliases.set(eid, mint())
    return { ...patch, entity: { eid } }
  })
  return substitute(rows, vocab, aliases)
}

export let amended = (before: Bundle | undefined, patch: Bundle): Bundle => {
  let row: Bundle = {
    ...before,
    entity: { ...before?.entity, ...patch.entity },
  }
  if (dead(patch)) return { entity: row.entity, tombstone: {} }
  for (let [name, comp] of comps(patch)) {
    if (comp == null) {
      delete row[name]
      continue
    }
    let next = { ...(row[name] as Comp), ...comp }
    for (let prop in next) if (next[prop] == null) delete next[prop]
    row[name] = next
  }
  return row
}

// A server-ranked query, a join, or a cursor over unseen data keeps its
// authoritative membership. Direct predicates can be tested on the changed row.
let direct = (c: Clause): boolean => {
  if (c.kind === 'and' || c.kind === 'or') return c.clauses.every(direct)
  if (c.kind === 'pred') return !c.where && c.path.length <= 2
  return ['every', 'fields', 'limit', 'order'].includes(c.kind)
}

export let editQuery = (line: string, vocab: Vocab) => {
  let ast = parse(line)
  let projectionPlan = projection(vocab, ast)
  let names = named(vocab, ast)
  let cut = projectionPlan?.cut ?? only(names)
  let compiled = ast.clauses.every(direct) && !projectionPlan?.reaches.length
  let test = compiled ? filter(ast, vocab) : undefined
  let order = ast.clauses.filter((c) => c.kind === 'order')
  let limit = ast.clauses.find((c) => c.kind === 'limit')?.n
  let sort = compiled && order.length
    ? matcher({ kind: 'and', clauses: order }, vocab)
    : undefined
  return { cut, test, sort, limit, own: projectionPlan?.own }
}

export type EditQuery = ReturnType<typeof editQuery>

let same = (a: Bundle, b: Bundle) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([k, value]) =>
    value === b[k] || JSON.stringify(value) === JSON.stringify(b[k])
  )

// Fold only touched rows over the server result. Keep unchanged bundle
// identities and the server's order so unrelated watches don't redraw.
export let edited = (
  rows: Bundle[],
  patches: ReadonlyMap<Eid, Bundle[]>,
  query?: EditQuery,
): Bundle[] => {
  if (!patches.size) return rows
  let existing = new Set<Eid>()
  let touched = false
  let cut = query?.cut ?? ((b: Bundle) => b)
  let changed = rows.flatMap((row) => {
    let eid = row.entity.eid
    existing.add(eid)
    let edits = patches.get(eid)
    if (!edits) return [row]
    let next = edits.reduce<Bundle>(amended, row)
    if (dead(next) || (query?.test && !query.own && !query.test(next))) {
      touched = true
      return []
    }
    let picked = { ...cut(next), entity: next.entity }
    if (same(row, picked)) return [row]
    touched = true
    return [picked]
  })
  let added: Bundle[] = []
  if (query?.test) {
    for (let [eid, edits] of patches) {
      if (existing.has(eid)) continue
      let row = edits.reduce<Bundle>(amended, { entity: { eid } })
      if (gives(row) && query.test(row)) added.push(cut(row))
    }
  }
  if (!touched && !added.length) return rows
  let next = query?.limit
    ? [...added.reverse(), ...changed]
    : [...changed, ...added]
  if (query?.sort) next = query.sort(next)
  return query?.limit == null ? next : next.slice(0, query.limit)
}
