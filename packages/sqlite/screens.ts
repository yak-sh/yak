// The ids a screen admits, held in memory by a connection that only reads, so
// a search asked again among the same entities does not read them all again.
// A prompt's recall on the box ranks among 10,110 of a person's words, and
// reading their ids took 225 to 413 ms of the 700 ms it has (bug 672b794e).
//
// Only a screen that tells an entity by its own rows is held: what it admits
// then moves only with a write to that entity, and the file's log names every
// one (./written.ts), whoever wrote it. The next ask tests the entities
// written since and no others. The log's place is read before the screen is
// compiled, because a compiled screen names the archetypes that match at that
// moment: an entity written after it, in a shape it does not know, is tested
// again by the next. A connection that writes could roll back what it had
// tested, so a writing store holds none.
import type { Vocab } from '@yaks/vocab'
import { bare, type Clause, drifts, type Pred } from '@yaks/query'
import {
  col,
  type Derived,
  type Driver,
  each,
  from,
  lit,
  member,
  revision,
  select,
  type Selection,
} from '@yaks/sql'
import { storedOnly, tablesOf } from '@yaks/sql/query'
import { minted } from '@yaks/graph/mint'
import { tableVersion } from './versions.ts'
import { follows, newest, wrote } from './written.ts'

/** How many screens' ids a connection holds, the longest unasked let go. */
export let SCREENS = 16

// The table a content-addressed property's text is read from: no write changes
// a text under its address.
let BLOBS = 'blob_text'

type Held = { schema: number; at: number; ids: Set<number> }
type Compiled = { schema: number; shapes: string; selection: Selection }

/** The component tables a screen tells an entity by, where they hold only the
 * entity's own rows; undefined for one that reads anything else: another
 * entity, a computed value, words, nearness, or the clock. A reference is
 * compared with an eid written whole, since a number or a name can come to
 * mean another entity with no write to the one that refers to it. */
export let owned = (
  vocab: Vocab,
  query: Clause,
  derived: Derived = {},
): string[] | undefined => {
  let out = new Set<string>()
  let hop = (p: Pred) => {
    try {
      let hops = vocab.aim(p.path.join('.'), bare(p))
      return hops.length == 1 ? hops[0] : undefined
    } catch {
      return undefined
    }
  }
  let read = (p: Pred): boolean => {
    let h = hop(p)
    if (p.where || !h || h.comp == 'entity') return false
    if (!vocab.comp(h.comp) || vocab.comp(h.comp)!.computed) return false
    out.add(h.comp)
    if (!h.prop) return true
    let prop = vocab.prop(h.comp, h.prop)
    if (!prop || prop.computed) return false
    let d = derived[`${h.comp}.${h.prop}`]
    if (
      d && !(storedOnly(d, vocab) &&
        tablesOf(d.expr(col('__owner')))?.every((t) =>
          t == BLOBS || t == h.comp
        ))
    ) return false
    return prop.category != 'ref' || !p.value ||
      p.value.kind == 'scalar' && minted(p.value.raw)
  }
  let visit = (c: Clause): boolean =>
    c.kind == 'and' || c.kind == 'or'
      ? c.clauses.every(visit)
      : c.kind == 'pred' && read(c)
  let scalar = (p: Pred) => {
    let h = hop(p)
    return h && vocab.prop(h.comp, h.prop)?.scalar
  }
  return visit(query) && !drifts(query, scalar) ? [...out] : undefined
}

/** Screens over a read-only connection, each lending the ids it admits from
 * memory (@yaks/sql `Selection.held`) where the file's log can keep them. */
export let screens = (driver: Driver, vocab: Vocab, derived?: Derived) => {
  let kept = new Map<string, Held>()
  // Each screen as it was compiled, good while the schema and the archetypes
  // it names stand. Compiling the box's screen of a person's words asks the
  // substring index how many texts hold each needle, 35-72 ms a search.
  let compiled = new Map<string, Compiled>()
  let standing = (
    key: string,
    schema: number,
    compile: () => Selection | null,
  ): Selection | null => {
    let shapes = tableVersion(driver, 'archetype')
    let was = compiled.get(key)
    compiled.delete(key)
    let selection = was && was.schema == schema && was.shapes === shapes
      ? was.selection
      : compile()
    if (selection && shapes !== undefined) {
      compiled.set(key, { schema, shapes, selection })
      if (compiled.size > SCREENS) {
        compiled.delete(compiled.keys().next().value!)
      }
    }
    return selection
  }
  // What `was` admits now, as `selection` tells it.
  let followed = (was: Held, selection: Selection) => {
    let moved = wrote(driver, was.at)
    if (!moved) return
    if (!moved.size) return was.ids
    for (let id of moved) was.ids.delete(id)
    let rows = driver.query(select({
      cols: [col('value', 'j')],
      from: from(each([...moved]), 'j'),
      where: member(selection, col('value', 'j')),
    }))
    for (let r of rows) was.ids.add(Number(r.value))
    return was.ids
  }
  return (
    key: string,
    query: Clause,
    compile: () => Selection | null,
  ): Selection | null => {
    let tables = driver.file ? owned(vocab, query, derived) : undefined
    if (!tables || !follows(driver, tables)) return compile()
    let schema = revision(driver, 'schema')
    let at = newest(driver)
    let selection = standing(key, schema, compile)
    if (!selection) return null
    let held = (most = Infinity): ReadonlySet<number> | null => {
      let was = kept.get(key)
      // Let go first: one that fails halfway is read whole by the next ask.
      kept.delete(key)
      let stands = was?.schema == schema ? was : undefined
      let ids = stands && followed(stands, selection)
      let read = ids && stands ? Math.max(stands.at, at) : at
      if (!ids) {
        let rows = driver.query(select({
          cols: [col('id', 's')],
          from: from(selection, 's'),
          ...Number.isFinite(most) ? { limit: lit(most + 1) } : {},
        }))
        if (rows.length > most) return null
        ids = new Set(rows.map((r) => Number(r.id)))
      }
      kept.set(key, { schema, at: read, ids })
      if (kept.size > SCREENS) kept.delete(kept.keys().next().value!)
      return ids.size > most ? null : ids
    }
    return { ...selection, held }
  }
}
