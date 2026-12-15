// A reader over a file no writer has brought to its vocabulary yet. A writer
// adds what a vocabulary needs the first time it opens the file; a reader
// never changes the schema, so until then a component's table may not exist.
// A query about that component answers what it would the moment a writer
// created the table and before anyone wrote a row: nothing. This file is the
// dialect that says so: each absent component reads as an empty relation of
// the columns its table will have, spliced in where the binder names the
// table. A temporary table cannot stand in: it would shadow the real one once
// a writer creates it, and a Durable Object's SQLite refuses temp objects.

import type { Vocab } from '@yaks/vocab'
import {
  as,
  type Expr,
  from,
  lit,
  type Query,
  select,
  sources,
  sub,
} from './ast.ts'
import { alike, type Derived, type DerivedProp } from './derived.ts'
import { inline, q } from './render.ts'
import { setOf } from './listed.ts'
import { type Dialect, field } from './sqlite.ts'

// No row, with the owner column and every stored property's column, or only
// those of `cols`.
let nothing = (v: Vocab, comp: string, cols?: readonly string[]): Query =>
  select({
    cols: [
      as(lit(null), 'entity'),
      ...v.props(comp).map((p) => v.prop(comp, p)!)
        .filter((c) => !c.computed && (!cols || cols.includes(field(c.prop))))
        .map((c) => as(lit(null), field(c.prop))),
    ],
    where: lit(0),
  })
let empties = new WeakMap<Vocab, Map<string, string>>()
let empty = (v: Vocab, comp: string, cols?: readonly string[]): string => {
  let held = empties.get(v) ?? new Map<string, string>()
  empties.set(v, held)
  let key = cols ? `${comp} ${cols.join(' ')}` : comp
  let got = held.get(key)
  if (got == null) held.set(key, got = inline(sub(nothing(v, comp, cols))))
  return got
}

/** The stored components of `v` that `tables` holds no table for: what a
 * reader over a file holding just `tables` names as `absent`. */
export let absentFrom = (v: Vocab, tables: ReadonlySet<string>): string[] =>
  v.all.filter((c) => c != 'entity' && !v.comp(c)?.computed && !tables.has(c))

/** What a lowering asks of the file it reads, a name at a time: whether it
 * holds no table for a component, and whether it lacks an index. Asked rather
 * than handed over whole, so that a caller keeping statements by shape
 * (./kept.ts) learns which answers a statement rests on: a store that has
 * written other components than the one a statement was lowered for reads it
 * too. */
export type Schema = {
  absent: (comp: string) => boolean
  unindexed: (index: string) => boolean
}

/** The schema a lowering under `opts` asks: its own, else the one its lists
 * of absent components and missing indexes name.
 *
 * ```ts
 * import { schemaOf } from '@yaks/sql'
 * import { equal } from '@yaks/testing'
 *
 * let file = schemaOf({ absent: ['ask'], missingIndexes: ['ask_by_at'] })
 * equal([file.absent('ask'), file.absent('doc')], [true, false])
 * equal(file.unindexed('ask_by_at'), true)
 * ```
 */
export let schemaOf = (opts: {
  schema?: Schema
  absent?: readonly string[]
  missingIndexes?: readonly string[]
}): Schema => {
  if (opts.schema) return opts.schema
  let { absent, missingIndexes } = opts
  return {
    absent: (comp) => !!absent?.length && setOf(absent).has(comp),
    unindexed: (index) =>
      !!missingIndexes?.length && setOf(missingIndexes).has(index),
  }
}

/** The dialect `d`, with each component `absent` names read as an empty
 * relation of its table's columns. */
export let absentDialect = (
  d: Dialect,
  v: Vocab,
  absent: Schema['absent'],
): Dialect => {
  let named = (comp: string, cols?: readonly string[]) =>
    `${empty(v, comp, cols)} as ${q(comp)}`
  let { indexed, joined, owned } = d
  return {
    ...d,
    table: (comp, cols) =>
      absent(comp) ? named(comp, cols) : d.table(comp, cols),
    source: (comp) =>
      absent(comp) ? empty(v, comp) : d.source?.(comp) ?? q(comp),
    ...joined && {
      joined: (comp, cols) =>
        absent(comp) ? named(comp, cols) : joined(comp, cols),
    },
    ...indexed && {
      indexed: (comp, index) =>
        absent(comp) ? named(comp) : indexed(comp, index),
    },
    ...owned && {
      owned: (comp) => absent(comp) ? named(comp) : owned(comp),
    },
  }
}

let rewritten = new WeakMap<Derived, Map<string, Derived>>()
// The list each rewritten registry was last asked for.
let madeFor = new WeakMap<Derived, readonly string[]>()

/** The read overrides `derived`, with each component in `absent` read as an
 * empty relation wherever one of their expressions names its table: a
 * property computed from another component's rows reads that component as
 * worn by no entity, as the dialect does (`absentDialect`), rather than
 * naming a table the file does not hold. The same registry comes back for the
 * same `absent`, so what is compiled through it is shared too.
 *
 * ```ts
 * import { absentDerived, col, fn, render, select, sub, table } from '@yaks/sql'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let v = loadVocab({ $defs: {
 *   note: { component: true, properties: { title: { type: 'string' } } },
 * } })
 * let derived = {
 *   'note.loud': {
 *     tag: 'text' as const,
 *     expr: () => sub(select({ cols: [fn('upper', col('title'))], from: table('note') })),
 *   },
 * }
 * let read = absentDerived(v, derived, ['note'])
 * equal(render(read['note.loud'].expr(col('id'))).sql.includes('from "note"'), false)
 * equal(absentDerived(v, derived, ['note']), read)
 * equal(absentDerived(v, derived, []), derived)
 * ```
 */
export let absentDerived = (
  v: Vocab,
  derived: Derived,
  absent?: readonly string[],
): Derived => {
  if (!absent?.length) return original(derived)
  // Every read of a store rewrites its registry again, and the registry its
  // options hold was made for the very list they hold.
  if (madeFor.get(derived) === absent) return derived
  let base = original(derived)
  let key = [...absent].sort().join(' ')
  let held = rewritten.get(base) ?? new Map<string, Derived>()
  rewritten.set(base, held)
  let got = held.get(key)
  if (!got) {
    let gone = new Set(absent)
    held.set(key, got = derivedAsking(v, base, (comp) => gone.has(comp)))
  }
  madeFor.set(got, absent)
  return got
}

// The registry each rewritten one was made from, and each property.
let origins = new WeakMap<Derived, Derived>()
let rewrittenFrom = new WeakMap<DerivedProp, DerivedProp>()

/** The read override `p` was rewritten from for a file's absent components
 * (`absentDerived`), or `p` itself. */
export let declared = (p: DerivedProp): DerivedProp => rewrittenFrom.get(p) ?? p

/** The registry `derived` was rewritten from for a file's absent components
 * (`absentDerived`), or `derived` itself. */
export let original = (derived: Derived): Derived =>
  origins.get(derived) ?? derived

/** `derived` as `absentDerived` rewrites it, asking `absent` of each table an
 * expression names as the expression is read, and of each table a property
 * rests on as that is read: a lowering asks only of the tables it reads
 * (`Schema`). */
export let derivedAsking = (
  v: Vocab,
  derived: Derived,
  absent: Schema['absent'],
): Derived => {
  let base = original(derived)
  let got = derivedThrough(
    base,
    (name, as, node) =>
      absent(name) ? from(nothing(v, name), as ?? name) : node,
  )
  // What a property rests on, which a read joins, less the tables it now
  // reads none of.
  for (let [k, p] of Object.entries(base)) {
    if (!p.deps) continue
    Object.defineProperty(got[k], 'deps', {
      get: () => p.deps!.filter((d) => !absent(d)),
      enumerable: true,
    })
  }
  origins.set(got, base)
  return got
}

/** `derived` with each table its expressions name read from the source
 * `source` puts in its place (./ast.ts `sources`), in every way a property is
 * read: its value, its text, and the select and test a filter on it compiles
 * to. Each property is still the one it was rewritten from (`declared`). */
export let derivedThrough = (
  derived: Derived,
  source: Parameters<typeof sources>[1],
): Derived => {
  let swap = <T>(e: T): T => sources(e as Expr, source) as T
  let got: Derived = Object.fromEntries(
    Object.entries(derived).map(([k, p]): [string, DerivedProp] => {
      let rewrote: DerivedProp = {
        ...p,
        expr: (...args: Parameters<DerivedProp['expr']>) =>
          swap(p.expr(...args)),
        ...p.text ? { text: (stored: Expr) => swap(p.text!(stored)) } : {},
        ...p.select
          ? {
            select: (...args: Parameters<NonNullable<DerivedProp['select']>>) =>
              swap(p.select!(...args)),
          }
          : {},
        ...p.test
          ? {
            test: (...args: Parameters<NonNullable<DerivedProp['test']>>) =>
              swap(p.test!(...args)),
          }
          : {},
      }
      rewrittenFrom.set(rewrote, declared(p))
      return [k, rewrote]
    }),
  )
  return alike(derived, got)
}
