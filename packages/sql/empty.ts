// Reference operands already resolved to no target cannot select an owner,
// and nor can a component no entity wears yet (`opts.absent`, a table no
// write has raised), nor a value of one. Prove that before building the
// scoped relations a selector will never read: a new store's rules each ask
// for rows of words it has never written, and find none without a statement.
// Only a query the lowering would read is proven: a word the vocabulary
// refuses is refused by the lowering, whatever arm beside it selects nothing.
import {
  type And,
  bare,
  type Clause,
  directive,
  type Pred,
} from '@yaks/query/core'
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

// Whether the lowering reads the predicate's words rather than refusing them:
// its path is one the vocabulary aims, and a component tested alone is one it
// declares (./bind.ts `single`), tested for presence, not compared.
let reads = (vocab: Vocab, p: Pred): boolean => {
  let hops
  try {
    hops = vocab.aim(p.path.join('.'), bare(p))
  } catch {
    return false
  }
  let leaf = hops.at(-1)!
  return !!leaf.prop || !!vocab.comp(leaf.comp) && (p.op == '!' || bare(p))
}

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
  // Whether `c` selects nothing: true, false where it may select rows, or
  // undefined where the proof cannot say, nor so of any clause around it.
  let visit = (c: Clause): boolean | undefined => {
    if (c.kind == 'and' || c.kind == 'or') {
      let arms = c.clauses.map(visit)
      if (!arms.length || arms.includes(undefined)) return
      return c.kind == 'and' ? arms.some(Boolean) : arms.every(Boolean)
    }
    if (
      c.kind != 'pred' || c.not || c.where || c.path.length > 2 ||
      !reads(vocab, c)
    ) return
    let [comp, prop] = c.path
    let word = prop == null ? vocab.comp(comp) : vocab.prop(comp, prop)
    if (
      word?.computed || vocab.comp(comp)?.computed ||
      opts.derived?.[`${comp}.${prop}`]
    ) return
    if (!word) return false
    if (absent(comp) && wears(c)) return true
    let p = prop != null && c.op == '=' && vocab.prop(comp, prop)
    let ids = literals(c.value)
    if (
      !p || !ids?.length || !opts.references || p.category != 'ref' ||
      vocab.comp(p.ref!)?.computed
    ) return false
    return ids.every((id) => opts.references![id] === null)
  }
  let shaping = query.clauses.filter(directive)
  if (shaping.some((c) => !rowwise.has(c.kind))) return undefined
  let chosen = query.clauses.filter((c) => !directive(c))
  return visit({ ...query, clauses: chosen }) ? vacant : undefined
}
