// A piece of an id, as a person copies one: a handle's hex without its `#`
// (`47e9678bdf`), a short commit SHA, the first groups of a uuid. Each is the
// start of the eid it came from, so `.entity.eid~=` of one asks for the eids
// starting that way, as @yaks/id reads a handle (its `starting`, which this
// package sits above). A test of every eid for the hex anywhere inside reads
// the whole store and answers what nobody asked: hex from a random id turns up
// in no other id. The eids starting with it are a range of the eid index, or
// two: one with a uuid's dashes put back where they fall, one as bare hex for
// a content-addressed eid. `g` sorts after every hex digit and the dash, and a
// bound of digits alone starts at a dash, so it is never read as a number.
import { type Clause, eq, or, type Pred, range } from './ast.ts'
import { map } from './map.ts'

let FRAGMENT = /^[0-9a-f]{6,64}$/

let dashed = (hex: string): string =>
  [...hex].map((c, i) => ([8, 12, 16, 20].includes(i) ? '-' : '') + c)
    .join('')

/**
 * The ranges of eids a `.entity.eid~=` of an id fragment asks for, or
 * undefined for any other test, which keeps its substring meaning.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { idFragment, parse, stringify } from '@yaks/query'
 *
 * let ranges = (q: string) => {
 *   let found = idFragment(parse(q).clauses[0] as never)
 *   return found && String(stringify({ kind: 'and', clauses: [found] }))
 * }
 * equal(
 *   ranges('.entity.eid~=47E9678BDF'),
 *   '.entity.eid=47e9678b-df..47e9678b-dfg|.entity.eid=47e9678bdf..47e9678bdfg',
 * )
 * equal(ranges('.entity.eid~=123456'), '.entity.eid=123456-..123456g')
 * equal(ranges('.entity.eid~=browse-query:'), undefined)
 * equal(ranges('.doc.title~=47e9678bdf'), undefined)
 * ```
 */
export let idFragment = (p: Pred): Clause | undefined => {
  if (
    p.op != '~=' || p.not || p.where || p.value?.kind != 'scalar' ||
    p.path.length != 2 || p.path[0] != 'entity' || p.path[1] != 'eid'
  ) return
  let hex = p.value.raw.replaceAll('-', '').toLowerCase()
  if (!FRAGMENT.test(hex)) return
  let arms = [...new Set([dashed(hex), hex])].map((start) =>
    eq(
      'entity.eid',
      range(/^\d+$/.test(start) ? start + '-' : start, start + 'g'),
    )
  )
  return arms.length == 1 ? arms[0] : or(...arms)
}

/** A query with every `.entity.eid~=` of an id fragment read as its ranges
 * ({@link idFragment}); one without any keeps its identity. */
export let idFragments = <C extends Clause>(q: C): C =>
  map(q, (c) => c.kind == 'pred' ? idFragment(c) ?? c : c)
