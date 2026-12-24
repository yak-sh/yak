// The vocabulary a graph is served with, described in it as @yaks/vocab's
// `_namespace`, `_comp`, `_kind`, `_effect`, `_extends`, `_prop` and `_before`
// entities (@yaks/vocab `toBundles`), so the graph's own model is read and
// linked like anything else, and a page about a component, a kind or an effect
// resolves. Each row is its word's `$id`, so a rename keeps its row.
//
// The served vocabulary is the one source: every document the host composed,
// each with the package that brought it and that package's description, from
// its package.json (@yaks/cli `compose`), so a package the checkout holds and
// the config does not list is not described. The rows are derived from it when
// a query can match one, and never stored: there is no copy to bring into line
// when the vocabulary changes.

import { type Clause, map, type Pred, type Query } from '@yaks/query'
import { type Bundle, type Comp, type Plugin } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { link } from '@yaks/edge'
import { toBundles, type Vocab, type VocabDoc } from '@yaks/vocab'

let str = (v: unknown) => v == null ? '' : String(v)

// Two bundles of one entity, as one: what the later says over the earlier,
// where it says anything. Two documents of one package each describe it.
let merged = (a: Bundle, b: Bundle): Bundle =>
  Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [
      k,
      k == 'entity' ? a.entity : {
        ...a[k] as Comp,
        ...Object.fromEntries(
          Object.entries(b[k] as Comp ?? {}).filter(([, v]) => v != null),
        ),
      },
    ]),
  ) as Bundle

// Every row `docs` describe, by eid: two documents of one package describe it
// as one.
let rows = (vocab: Vocab, docs: VocabDoc[]): Map<string, Bundle> => {
  let fresh = new Map<string, Bundle>()
  for (let doc of docs) {
    for (let b of toBundles(doc, derivedEid, vocab) as Bundle[]) {
      let e = b.edge as Comp | undefined
      let row = e ? link(str(e.from), '_before', str(e.to), Number(e.ord)) : b
      let was = fresh.get(row.entity.eid)
      fresh.set(row.entity.eid, was ? merged(was, row) : row)
    }
  }
  return fresh
}

// The components a description is made of. Only a vocabulary says what a
// component is, so a stored one of those is what an earlier copy left; a
// namespace can be a graph's own (@yaks/lens names one for its steps to point
// at).
let META = [
  '_namespace',
  '_comp',
  '_kind',
  '_effect',
  '_extends',
  '_prop',
  '_before',
]
let SAID = META.slice(1)

// `!name`: an entity without it.
let absent = (c: Pred) =>
  c.op == '=' && c.value?.kind == 'scalar' && !c.value.raw

// A vocabulary's description, derived once for as long as it is served.
let derivations = new WeakMap<Vocab, Map<string, Bundle>>()
let derive = (vocab: Vocab) => {
  let held = derivations.get(vocab)
  if (!held) {
    held = rows(vocab, vocab.docs)
    // `rows` are write patches: null clears an old property. A derived read
    // has no old properties to clear, and storage reads omit absent columns.
    for (let [id, row] of held) {
      held.set(
        id,
        Object.fromEntries(
          Object.entries(row).map(([name, comp]) => [
            name,
            Object.fromEntries(
              Object.entries(comp as Comp).filter(([, value]) => value != null),
            ),
          ]),
        ) as Bundle,
      )
    }
    derivations.set(vocab, held)
  }
  return held
}

// Every eid a description has is a word's identity or derived from its
// labels (@yaks/vocab `labelled`), so only a UUID can name one.
let UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// The components a description wears: its own, its title, and an edge's.
let WORN = new Set([...META, 'entity', 'doc', 'edge'])

// Whether a query can match a description: a clause names one of its
// components, other than to want it or leave it out, or one of its entities.
// A query that requires a component no description wears (`.person`,
// `._change.comp=<eid>`) matches none, and is left to storage, which seeks and
// windows it. The rows are derived only to ask whether a value that could
// be one of their eids is, so an isolate's first read, the one a store waking
// cold answers, derives nothing unless it can match a description.
let asks = (
  query: Query,
  held: () => Map<string, Bundle>,
  vocab: Vocab,
): boolean => {
  let named = (path: string[]) => path.some((p) => META.includes(p))
  let says = (raw?: string) => raw != null && UUID.test(raw) && held().has(raw)
  let unworn = (c: Clause) =>
    c.kind == 'pred' && !c.not && !c.where && c.op != '?' && c.op != '!=' &&
    !absent(c) && !!vocab.comp(c.path[0]) && !WORN.has(c.path[0])
  if (query.kind == 'and' && query.clauses.some(unworn)) return false
  let hit = false
  map(query, (c) => {
    hit ||= c.kind == 'pred'
      ? named(c.path) && c.op != '?' && !absent(c) ||
        (c.value?.kind == 'scalar' && says(c.value.raw)) ||
        (c.value?.kind == 'list' &&
          c.value.items.some((v) => v.kind == 'scalar' && says(v.raw)))
      : c.kind == 'order'
      ? named(c.value.replace(/^-/, '').split('.'))
      : c.kind == 'fields'
      ? c.fields.some((f) => named(f.path))
      : c.kind == 'tally' || c.kind == 'distinct'
      ? named(c.path)
      : c.kind == 'refs'
      ? says(c.value)
      : false
    return c
  })
  return hit
}

/**
 * The description of the vocabulary a graph is served with, derived when
 * read rather than stored: a plugin that answers every query that can match
 * one of its rows from what storage holds and the rows the vocabulary
 * describes. A stored row on an entity the vocabulary describes, or one saying
 * what a component is, is what an earlier copy left, and is not read. A walk
 * from a stored entity into a description is answered by storage alone.
 */
export let describing: Plugin = {
  name: '@yaks/code describing',
  view: ({ vocab }, original) => {
    if (!vocab?.comp('_comp')) return null
    if (!asks(original, () => derive(vocab), vocab)) return null
    let held = derive(vocab)
    let stale = (b: Bundle) => held.has(b.entity.eid) || SAID.some((r) => b[r])
    return {
      original,
      query: original,
      vocab,
      // The derived rows move only with the vocabulary: a write reaches the
      // answer through what it stores, a component the query names (which a
      // subscription notices) or a description component itself.
      dependencies: META,
      answer: (stored) => [
        ...stored.filter((b) => !stale(b)),
        ...held.values(),
      ],
    }
  },
}
