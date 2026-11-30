// The query half: `.near=<entity>` becomes a condition, `.order=similar`
// becomes an ordering, and the similarity comes back as a component.
//
// A query mixes a neighbourhood with ordinary filters — `.near=cake-01
// .book.price<20` — and @yaks/query parses `.near` as a directive that @yaks/sql
// refuses on its own, because the vectors are here and not there. This module
// is the @yaks/sql extension that answers it, registered through
// `compile(ast, vocab, { extend: [semantic(db, embedder)] })`. It takes the
// embedder only for the vector space its model names, which is all a query
// needs of one.
//
// It compiles in three steps. The anchor's stored vector is read; the ranking
// returns the nearest entities; and that list becomes `owner in (?, ?, ?)` for
// the WHERE and a `case … when … then` for the ORDER BY. So the
// nearest-neighbor search itself runs where the vectors are — in this package —
// and what reaches SQL is a handful of integer ids, which is why the rest of
// the query still pages normally.
//
// Nearest among what the rest of the query selects. The ranking is cut down to
// `limit`, so cutting it before the other clauses filter would answer with the
// memories among the eight nearest entities of any kind — almost always none.
// @yaks/sql hands each extension the query's `Screen` (a statement selecting
// the ids of the entities the rest of the query admits) when it begins, and
// only those are candidates: filter, then rank, then cut.
//
// It remembers the neighbourhood the `.near` clause resolved, so the ordering
// can rank by it and the caller can read the scores back afterwards — and
// forgets it when the compiler reports that a new query has begun (@yaks/sql
// `Begin`). That is what lets a server register one of these when the plugin is
// composed and serve every query through it: each compilation answers from its
// own `.near`, and an `.order=similar` with none is refused as loudly as it was
// on the first query.

import type { Bundle } from '@yaks/graph'
import {
  among,
  type Expr,
  type Extension,
  FALSE,
  lit,
  lookup,
  type Screen,
  type Site,
  Unsupported,
  val,
} from '@yaks/sql'
import type { Statements } from '@yaks/sql'
import { type Near, nearest, type Rank, vectorOf } from './near.ts'
import { type Field, fields, searched } from './fields.ts'
import type { ImageIndex } from './image.ts'
import { screened, visibleVectors } from './visibility.ts'

/** The `.order=` value that means "nearest first". */
export let SIMILAR = 'similar'

/** The name of the query-only component that carries the similarity back. */
export let RANK = 'rank'

/** How a `.near` neighbourhood is bounded. */
export type SemanticOpts = {
  /** The configured text sources that fed the stored vectors. */
  fields?: Field[]
  /** how many neighbours the directive selects (default 8) */
  limit?: number
  /** the similarity a neighbour must reach to be selected at all (default 0) */
  floor?: number
  /** the ranking to use; the default is an exact scan over the stored vectors */
  rank?: Rank
  /** The private image index in a read that has authorized its use. */
  image?: () => ImageIndex | undefined
}

/**
 * The @yaks/sql extension, plus the two things a caller wants back from it: the
 * neighbourhood it resolved, and the bundles with their scores attached.
 */
export type Semantic = Extension & {
  /** the neighbourhood the compiled `.near` selected, most similar first */
  neighbours: () => Near[]
  /** those bundles, nearest first, each carrying the query-only `rank` comp */
  rank: (bundles: Bundle[]) => Bundle[]
}

/**
 * A semantic query extension over a database's stored vectors.
 *
 * What it needs is the vector space, not the embedder: a `.near` anchor reads
 * the vector already stored for it and never calls the network, because
 * compiling a query is synchronous. Embedding text that has no entity yet is
 * the sweep's job — which is why a server whose embedder is still waiting for a
 * key ranks perfectly well over the vectors it already has.
 */
export let semantic = (
  db: Statements,
  space: { model: string } | null,
  opts: SemanticOpts = {},
): Semantic => {
  let held: Near[] | null = null
  // What the rest of this query selects — not asked for until a `.near` needs
  // it.
  let asked: Screen | null = null
  let rank: Rank = opts.rank ??
    ((query, limit, within) =>
      space ? nearest(db, query, { model: space.model, limit, within }) : [])

  // The fields over components a table stands for (@yaks/sql `Site.absent`):
  // one nothing has written yet holds no text, and excludes no entity.
  let live = (site: Site): Field[] => {
    let all = opts.fields ?? fields(site.vocab, searched)
    let gone = new Set(site.absent)
    if (!gone.size) return all
    return all.filter((f) => !gone.has(f.comp) && !(f.on && gone.has(f.on)))
      .map((f) =>
        f.not?.some((n) => gone.has(n))
          ? { ...f, not: f.not.filter((n) => !gone.has(n)) }
          : f
      )
  }
  let near = (anchor: string, site: Site): Expr | null => {
    let image = opts.image?.()
    if (!image && !space) return null
    let fields = image ? [] : live(site)
    let visible = visibleVectors(
      site.vocab,
      fields,
      site.visibility,
      site.absent,
    )
    let vec = image
      ? image.get(anchor, visible)
      : space && vectorOf(db, anchor, space.model, visible)
    if (!vec) {
      held = []
      return FALSE
    }
    let limit = opts.limit ?? 8
    let scope = asked?.()
    // The ordinary candidate screen already enforces entity visibility. Only
    // vector-source restrictions add information to that screen; checking the
    // same entity policy twice makes every broad scan pay twice per vector.
    let sources = scope && site.visibility
      ? visibleVectors(
        site.vocab,
        fields,
        { ...site.visibility, entity: undefined },
        site.absent,
      )
      : visible
    let within = screened(scope, sources)
    // An anchor with no vector has no neighbourhood, and compiling that to a
    // constant false selects nothing rather than widening to everything.
    // The ranking is asked for one extra: the anchor scores 1 against itself
    // and would otherwise eat a place, and nothing is its own neighbour.
    held = (image?.nearest ?? rank)(vec, limit + 1, within)
      .filter((n) => n.entity != anchor && n.similarity >= (opts.floor ?? 0))
      .slice(0, limit)
    if (!held.length) return FALSE
    return among(site.owner, held.map((n) => val(n.owner)))
  }

  return {
    name: 'embedding',
    // A neighbourhood is `limit` owners at most, read by key.
    few: () => ['near'],
    begin: (screen) => {
      held = null
      asked = screen
    },
    compile: {
      near: (clause, site) =>
        clause.kind == 'near' ? near(clause.value, site) : null,
    },
    order: (value, site) => {
      if (value != SIMILAR) return null
      if (!held) {
        throw new Unsupported(
          `.order=${SIMILAR}`,
          'nothing to rank by — it orders a .near neighbourhood',
          '@yaks/embedding',
        )
      }
      // An empty neighbourhood selects no rows, so there is nothing to order.
      if (!held.length) return lit(null)
      // The neighbours are already in order, so their position is the sort key.
      // Site.owner is this row's stable integer id, including cursor anchors.
      return lookup(
        site.owner,
        held.map((n, i) => [n.owner, lit(i)]),
        { stable: true },
        lit(held.length),
      )
    },
    neighbours: () => held ?? [],
    rank: (bundles) => {
      let by = new Map((held ?? []).map((n) => [n.entity, n.similarity]))
      let score = (b: Bundle) => by.get(b.entity.eid) ?? -Infinity
      // A bundle the neighbourhood does not name keeps its shape and sorts
      // last: this decorates an answer, it never silently drops one.
      return [...bundles]
        .sort((a, b) => score(b) - score(a))
        .map((b) =>
          by.has(b.entity.eid) ? { ...b, [RANK]: { score: score(b) } } : b
        )
    },
  }
}
