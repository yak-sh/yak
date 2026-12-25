// Which text is embedded. Semantic search here is not tied to one "document"
// component: a vocabulary declares components, some of their properties hold
// prose, and a vector can be made from any of them. This module is that choice
// — a `Field` is one `comp.prop` pair, `fields()` reads them off a vocabulary,
// and a `Pick` narrows that default when an application wants only some of
// them.
//
// The difference from a search index: an entity gets one vector, not one per
// component. A vector is a point in a space of meanings, and an entity is one
// thing — so all of its text fields are read and joined into a single string,
// in vocabulary order, before being embedded. That is also why this rule lives
// here rather than in a package shared with the full-text one: the two read the
// vocabulary the same way and then do different things with it, and neither
// should have to depend on the other in order to search.

import {
  and,
  ARMS,
  as,
  col,
  cut,
  type Derived,
  eq,
  exists,
  type Expr,
  fn,
  from,
  join,
  lit,
  ne,
  not,
  oneOf,
  type Query,
  select,
  type Statements,
  table,
  union,
  unionAll,
  val,
} from '@yaks/sql'
import type { Prop, Vocab } from '@yaks/vocab'

/** A `comp.prop` pair naming one embedded text property; for text an entity
 * is found by through another of its components, that component (`on`: an
 * `entry` is found by `content.body`); and — for a property that does not hold
 * its own text, like a @yaks/blob body holding an address — the expression that
 * reads the text a stored value stands for. */
export type Field = {
  comp: string
  prop: string
  on?: string
  /** components whose wearers are never embedded (vocabulary `embed: false`,
   * or `found: false`, which no search finds) */
  not?: string[]
  text?: (stored: Expr) => Expr
}

/** Fields read through a host's derived columns (@yaks/sql `Derived`), so a
 * content-addressed body is embedded as its prose, never as its hash. */
export let resolved = (fields: Field[], derived: Derived = {}): Field[] =>
  fields.map((f) => {
    let text = derived[`${f.comp}.${f.prop}`]?.text
    return text ? { ...f, text } : f
  })

/**
 * Decides whether a property is embedded. An application passes its own to
 * embed less than everything textual — say, the blurb but not the title.
 */
export type Pick = (prop: Prop) => boolean

/**
 * The default choice: every stored text property. A computed property has no
 * row to read, and a number, a stamp or a reference is not prose.
 */
export let textual: Pick = (c) =>
  !c.computed && c.category == 'scalar' && c.scalar == 'text'

/**
 * The text a bare word searches: the stored text properties the vocabulary
 * marks `search: true`. What a plugin embeds when its config names no `text`,
 * beside the text a component's `search` list says its entities are found by
 * (a transcript entry's `content.body`), so a vector is made of what people
 * and agents said, never of tool arguments or command lines, which are text
 * too.
 */
export let searched: Pick = (c) => textual(c) && c.search

/** The embedded fields of a vocabulary, by component then declaration order,
 * then the text each component's `search` list names — the same text a bare
 * word finds (@yaks/fts), so what is found by its words is found by its
 * meaning too. `pick` narrows the properties; a list is the vocabulary's own
 * statement about its component and is always taken. */
export let fields = (vocab: Vocab, pick: Pick = textual): Field[] => {
  let exclusions = unembedded(vocab)
  let excluded = () => exclusions.not ? { not: [...exclusions.not] } : {}
  return [
    ...vocab.all.flatMap((comp) =>
      vocab.props(comp)
        .map((prop) => vocab.prop(comp, prop)!)
        .filter(pick)
        .map((c) => ({ comp, prop: c.prop, ...excluded() }))
    ),
    ...vocab.all.flatMap((on) =>
      (vocab.comp(on)?.search ?? []).map((name) => {
        let [comp, prop] = name.split('.')
        return { comp, prop, on, ...excluded() }
      })
    ),
  ]
}

/** The text a store embeds: every property its vocabulary marks searched,
 * read through its derived columns, so a body kept by address is its prose. */
export let texts = (vocab: Vocab, derived: Derived): Field[] =>
  resolved(fields(vocab, searched), derived)

/** What keeps an entity from being embedded: the components the vocabulary
 * marks `embed: false`, or `found: false` (found by no search, so no vector
 * is made of it either), as the `not` of a field (none, no key). */
export let unembedded = (vocab: Vocab): { not?: string[] } => {
  let not = vocab.all.filter((comp) => {
    let c = vocab.comp(comp)
    return c?.embed === false || c?.found === false
  })
  return not.length ? { not } : {}
}

// The tables a store holds, per schema revision.
let held = new WeakMap<Statements, { at: number; names: Set<string> }>()

/** The tables a store holds: a store makes a component's table the first
 * time a write names it (@yaks/sqlite), and until then no entity wears it. */
export let tablesIn = (db: Statements): Set<string> => {
  let at = db.revision('schema')
  let k = held.get(db)
  if (k?.at !== at) {
    let names = new Set(
      db.query({ t: 'pragma', name: 'table_list' })
        .filter((r) => r.type == 'table').map((r) =>
          db.tableName?.(String(r.name)) ?? String(r.name)
        ),
    )
    held.set(db, k = { at, names })
  }
  return k.names
}

/** `f`, excluding only the components among `names`: one no table stands
 * for excludes no entity. */
export let trimmed = (f: Field, names: Set<string>): Field =>
  (f.not ?? []).every((n) => names.has(n))
    ? f
    : { ...f, not: f.not!.filter((n) => names.has(n)) }

/** The fields whose text a store holds a table for, each excluding only the
 * components it holds a table for (`trim`, by default): there is no text to
 * read or watch in a table nothing has written, and nothing to be excluded
 * by. */
export let present = (
  db: Statements,
  fields: Field[],
  trim = true,
): Field[] => {
  let names = tablesIn(db)
  let stands = (f: Field) => names.has(f.comp) && (!f.on || names.has(f.on))
  let kept = fields.every(stands) ? fields : fields.filter(stands)
  if (!trim || kept.every((f) => trimmed(f, names) == f)) return kept
  return kept.map((f) => trimmed(f, names))
}

// SQLite's trim() strips spaces only, so the whitespace that makes a text
// "empty" has to be listed. One rule, written once: a field's text counts when
// it holds something other than these characters.
let WS = ' \t\n\r\v\f'

// The condition that leaves out entities wearing a component marked
// `embed: false` or `found: false`.
export let allowed = (f: Field, owner: Expr = col('entity', 'c')): Expr[] =>
  (f.not ?? []).map((comp) =>
    not(exists(select({
      cols: [lit(1)],
      from: table(comp, 'x'),
      where: eq(col('entity', 'x'), owner),
    })))
  )

// The join that scopes a field to the entities wearing `on`.
let scope = (f: Field) =>
  f.on
    ? [join(table(f.on, 'o'), eq(col('entity', 'o'), col('entity', 'c')))]
    : []

/**
 * Every embeddable piece of text in the graph, as one row per (entity, field):
 * the owner's integer id, the field's position in the join order, and the text.
 * Blank fields are dropped here, so an entity appears in these results exactly
 * when it has something to embed. `owners` narrows them to those entities,
 * which is how the sweep reads only what it owes. One compound statement per
 * `arms` fields, since an engine bounds the terms one may carry (@yaks/sql
 * `ARMS`: a Durable Object's SQLite takes five); none for a vocabulary with no
 * text properties at all. A caller that checks the owner after joining it can
 * supply `eligible` to replace the component-table checks in each piece.
 */
export let pieces = (
  fields: Field[],
  owners?: number[],
  arms = ARMS,
  eligible: (field: Field) => Expr[] = allowed,
): Query[] =>
  cut(fields.map((f, i) => [f, i] as const), arms)
    .filter((group) => group.length)
    .map((group) =>
      unionAll(...group.map(([f, i]) => {
        let stored = col(f.prop, 'c')
        let text = f.text ? f.text(stored) : stored
        let some = ne(
          fn('trim', fn('coalesce', text, lit('')), val(WS)),
          lit(''),
        )
        return select({
          cols: [
            as(col('entity', 'c'), 'owner'),
            as(lit(i), 'ord'),
            as(text, 't'),
          ],
          from: table(f.comp, 'c'),
          joins: scope(f),
          where: and(
            some,
            ...eligible(f),
            ...owners ? [oneOf(col('entity', 'c'), owners)] : [],
          ),
        })
      }))
    )

/**
 * Every entity that wears an embedded field, text or no text: what is owed a
 * look when the fields themselves change. It reads no text, so it costs an
 * index scan per field rather than the corpus. `owners` drives those seeks
 * from a smaller set of candidates. One statement per `arms` fields, as
 * {@link pieces}.
 */
export let wearers = (fields: Field[], arms = ARMS, owners?: Query): Query[] =>
  cut(fields, arms).filter((group) => group.length).map((group) =>
    union(...group.map((f) =>
      select({
        cols: [as(col('entity', 'c'), 'owner')],
        from: owners ? from(owners, 'o') : table(f.comp, 'c'),
        joins: [
          ...owners
            ? [{
              how: 'cross' as const,
              src: table(f.comp, 'c'),
              on: eq(col('entity', 'c'), col('owner', 'o')),
            }]
            : [],
          ...scope(f),
        ],
        where: and(...allowed(f)),
      })
    ))
  )
