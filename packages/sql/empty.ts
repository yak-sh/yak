// Reference operands already resolved to no target cannot select an owner,
// and nor can a component no entity wears yet (`opts.absent`, a table no
// write has raised), nor a value of one. Prove that before building the
// scoped relations a selector will never read: a new store's rules each ask
// for rows of words it has never written, and find none without a statement.
import { type And, type Clause, directive, type Pred } from '@yaks/query/core'
import type { Vocab } from '@yaks/vocab'
import type { BindOpts } from './bind.ts'
import { literals } from './ident.ts'
import { schemaOf } from './absent.ts'
import { as, lit, type Select, select, table } from './ast.ts'

// The directives that take a page of a selection's rows, and so leave no rows
// none, and that no file refuses. An aggregate's answer is a row even of
// nothing, and an order or a projection the vocabulary cannot read is refused
// by its lowering, whatever the file holds.
let rowwise = new Set(['every', 'limit', 'after'])

// Whether only an entity wearing the predicate's component can pass it, as a
// statement reads it (./bind.ts `needs`): it is there, or compares a value.
let wears = (p: Pred): boolean =>
  p.op == '!' ||
  p.path.length == 2 && (['<', '<=', '>', '>='].includes(p.op) ||
      (p.op == '=' || p.op == '~=') && !blank(p.value))
let blank = (v: Pred['value']) =>
  !v || (v.kind == 'scalar' || v.kind == 'time') && v.raw == ''

let vacant = select({
  cols: [as(lit(null), 'eid')],
  from: table('entity'),
  where: lit(false),
})

export let empty = (
  query: And,
  vocab: Vocab,
  opts: BindOpts,
): Select | undefined => {
  // An extension may replace the built-in predicate (./extend.ts).
  if (opts.extend?.some((e) => e.compile.pred)) return undefined
  let { absent } = schemaOf(opts)
  // Whether `c` selects nothing: true, or undefined where it may not.
  let visit = (c: Clause): true | undefined => {
    if (c.kind == 'and') return c.clauses.map(visit).some(Boolean) || undefined
    if (c.kind == 'or') {
      return c.clauses.length && c.clauses.every(visit) || undefined
    }
    if (c.kind != 'pred' || c.not || c.where || c.path.length > 2) return
    let [comp, prop] = c.path
    let word = prop == null ? vocab.comp(comp) : vocab.prop(comp, prop)
    if (
      !word || word.computed || vocab.comp(comp)?.computed ||
      opts.derived?.[`${comp}.${prop}`]
    ) return
    if (absent(comp) && wears(c)) return true
    let p = prop != null && c.op == '=' && vocab.prop(comp, prop)
    let ids = literals(c.value)
    if (
      !p || !ids?.length || !opts.references || p.category != 'ref' ||
      vocab.comp(p.ref!)?.computed
    ) return
    return ids.every((id) => opts.references![id] === null) || undefined
  }
  let shaping = query.clauses.filter(directive)
  if (shaping.some((c) => !rowwise.has(c.kind))) return undefined
  let chosen = query.clauses.filter((c) => !directive(c))
  return visit({ ...query, clauses: chosen }) && vacant
}
