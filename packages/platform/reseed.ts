// A release whose seed changed brings the rows it seeded up to date
// (T-6780). Each fixed-eid row is merged three ways: what the previous seed
// said, what this seed says, and what the store holds now. A value the seed
// changed moves where the store still holds the previous seed's value; a
// value a person changed since stays theirs, and is named so whoever released
// can see what the seed did not carry. Sowing reads named references and live
// rows for the merge. The release transaction applies its patches.
import {
  type Bundle,
  canonicalQueries,
  type Graph,
  isAlias,
  minted,
  substitute,
} from '@yaks/graph'
import { same } from '@yaks/fp'

/** A seed row the release left as a person changed it: its eid and each
 * `component.property` (or `component`, for a whole one) it did not carry. */
export type Left = { eid: string; properties: string[] }

/** What a release's seed writes into a store already seeded: the patches,
 * and the rows it left. */
export type Reseeded = { bundles: Bundle[]; left: Left[] }

type Comps = Record<string, Record<string, unknown> | null>

// The components a bundle holds as data: not its identity, not a `$` directive.
let comps = (b: Bundle | undefined): Comps =>
  Object.fromEntries(
    Object.entries(b ?? {}).filter(([c]) =>
      c != 'entity' && !c.startsWith('$')
    ),
  ) as Comps

// A row that holds nothing is nobody's: absent, or the bare spine a draft
// branch leaves behind (app-declarations.ts `unseeded`).
let empty = (row: Comps) => !Object.keys(row).length

let fixed = (b: Bundle) => {
  let eid = b.entity?.eid
  return typeof eid == 'string' && !eid.startsWith('$') ? eid : null
}

/**
 * The patches that bring `live` to `next` where it still holds `previous`.
 * `live` maps an eid to the row the store holds (absent where it holds none).
 * Rows named by a `$alias` are never written again: nothing says which row a
 * previous release minted for them. A row the seed dropped stays.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let was = [{ entity: { eid: 'b' }, builder: { query: '.old', title: 'B' } }]
 * let now = [{ entity: { eid: 'b' }, builder: { query: '.new', title: 'C' } }]
 * let live = new Map([['b', { entity: { eid: 'b' }, builder: { query: '.old', title: 'Mine' } }]])
 * equal(reseeded(was, now, live), {
 *   bundles: [{ entity: { eid: 'b' }, builder: { query: '.new' } }],
 *   left: [{ eid: 'b', properties: ['builder.title'] }],
 * })
 * ```
 */
export let reseeded = (
  previous: Bundle[],
  next: Bundle[],
  live: Map<string, Bundle>,
): Reseeded => {
  let before = new Map(
    previous.flatMap((b) => fixed(b) ? [[fixed(b)!, comps(b)] as const] : []),
  )
  let bundles: Bundle[] = [], left: Left[] = []
  for (let b of next) {
    let eid = fixed(b)
    if (!eid) continue
    let now = comps(b), was = before.get(eid) ?? {}, held = comps(live.get(eid))
    if (held.tombstone !== undefined) continue
    if (empty(held)) {
      bundles.push(b)
      continue
    }
    let patch: Comps = {}, kept: string[] = []
    // One value three ways: unchanged by the seed, already there, still the
    // previous seed's (so it moves), or a person's (so it stays and is named).
    let merge = (
      name: string,
      p: unknown,
      n: unknown,
      l: unknown,
      put: () => void,
    ) => {
      if (same(p, n) || same(l, n)) return
      if (same(l, p)) put()
      else kept.push(name)
    }
    for (let c of new Set([...Object.keys(was), ...Object.keys(now)])) {
      let p = was[c], n = now[c], l = held[c]
      if (n == null || l == null) {
        // The component came or went as a whole, read for the properties the
        // seed names, so a default the store filled in is not a person's edit.
        let shape = (n ?? p)!
        let seen = (v: Record<string, unknown> | null | undefined) =>
          v == null ? undefined : pick(v, shape)
        merge(c, seen(p), n ?? undefined, seen(l), () => patch[c] = n ?? null)
        continue
      }
      let props = new Set([...Object.keys(p ?? {}), ...Object.keys(n)])
      for (let k of props) {
        merge(
          `${c}.${k}`,
          p?.[k],
          n[k],
          l[k],
          () => (patch[c] ??= {})![k] = n[k] === undefined ? null : n[k],
        )
      }
    }
    if (!empty(patch)) bundles.push({ entity: { eid }, ...patch } as Bundle)
    if (kept.length) left.push({ eid, properties: kept })
  }
  return { bundles, left }
}

let pick = (v: Record<string, unknown>, keys: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(keys).map((k) => [k, v[k]]))

type SeedGraph = Pick<Graph, 'get' | 'named' | 'vocab'>

// Compare both seeds as the graph reads them back. It resolves names to
// references and may reformat queries when storing their word identities.
let addressed = (graph: SeedGraph, ...seeds: Bundle[][]) => {
  let names = new Set<string>()
  for (let row of seeds.flat()) {
    for (let [component, values] of Object.entries(comps(row))) {
      for (let [property, value] of Object.entries(values ?? {})) {
        if (
          typeof value == 'string' && !isAlias(value) && !minted(value) &&
          graph.vocab.prop(component, property)?.category == 'ref'
        ) names.add(value)
      }
    }
  }
  let at = graph.named([...names])
  if (at instanceof Promise) {
    throw new Error('a staged seed must read synchronously')
  }
  let canonical = canonicalQueries(graph.vocab)
  return seeds.map((seed) => canonical(substitute(seed, graph.vocab, at)))
}

/** What a seed writes in its release transaction. On a first seeding,
 * existing fixed rows stay theirs, including tombstones. A bare spine from
 * a draft preview's branch still takes the release's seed. */
export let sowing = (
  graph: SeedGraph,
  bundles: Bundle[],
  previous?: Bundle[],
): Reseeded => {
  let ids = bundles.flatMap((row) => fixed(row) ?? [])
  let held = graph.get(ids)
  if (held instanceof Promise) {
    throw new Error('a staged seed must read synchronously')
  }
  let live = new Map(held.map((row) => [row.entity.eid, row]))
  if (!previous) {
    return {
      bundles: bundles.filter((row) => empty(comps(live.get(row.entity?.eid)))),
      left: [],
    }
  }
  let [was, next] = addressed(graph, previous, bundles)
  return reseeded(was, next, live)
}
