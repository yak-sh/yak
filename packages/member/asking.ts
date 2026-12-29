// What a `readers` declaration asks of a reader, for the entity wearing it.
// A floor asks it of every such entity; an object maps floors to queries, and
// an entity asks the highest floor whose query its own bundle matches, or
// nothing when it matches none: `{"editor": ".individual.status!=member"}`.
import { filter } from '@yaks/match'
import { absent, and, or, parse, present } from '@yaks/query'
import type { And, Clause, Op, Pred } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { type Floor, floor, FLOORS, isFloor } from './words.ts'

/** What a component asks of its readers: a floor, or a query for each floor
 * an entity wearing it asks when its bundle matches. */
export type Asked = Floor | Partial<Record<Floor, string>>

/** The floor an entity wearing the component asks, or none. */
export type Ask = (b: Bundle) => Floor | null

let conditional = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v == 'object' && !Array.isArray(v)

/** A declared `readers` as {@link Asked}: a floor this package does not know
 * asks the most. */
export let askedOf = (said: unknown): Asked =>
  conditional(said)
    ? Object.fromEntries(
      Object.entries(said).map(([f, q]) => [floor(f), String(q)]),
    )
    : floor(said)

/** The conditions of an {@link Asked}, lowest floor first: `[floor, query]`.
 * A floor alone is one without a query. */
export let conditions = (asked: Asked): [Floor, string | null][] =>
  typeof asked == 'string'
    ? [[asked, null]]
    : FLOORS.flatMap((f) => asked[f] === undefined ? [] : [[f, asked[f]!]])

/** The highest floor `asked` can ask of a reader. */
export let top = (asked: Asked): Floor =>
  conditions(asked).at(-1)?.[0] ?? 'owner'

/** What `asked` asks of the entity whose bundle is given, its queries run in
 * memory against it. */
export let asking = (asked: Asked, vocab: Vocab | undefined): Ask => {
  if (typeof asked == 'string') return () => asked
  if (!vocab) throw new Error('a readers condition is matched against a vocab')
  let tests = conditions(asked).map(([f, q]) => [f, filter(q!, vocab)] as const)
  return (b) => tests.findLast(([, test]) => test(b))?.[0] ?? null
}

// What each comparison is false of: its opposite, and for an ordering a row
// with no value, which holds neither way. `!=` already holds of one.
let OPPOSITE: Partial<Record<Op, Op>> = {
  '=': '!=',
  '!=': '=',
  '<': '>=',
  '<=': '>',
  '>': '<=',
  '>=': '<',
}
let blank = ({ value: v }: Pred) => !v || v.kind == 'scalar' && v.raw == ''

// The clause true of exactly the rows `c` is false of.
let opposite = (c: Clause): Clause => {
  if (c.kind == 'and') return or(...c.clauses.map(opposite))
  if (c.kind == 'or') return and(...c.clauses.map(opposite))
  let op = c.kind == 'pred' && OPPOSITE[c.op]
  if (c.kind != 'pred' || !op && c.op != '!') {
    throw new Error('a shown condition has no opposite')
  }
  let path = c.path.join('.')
  if (!op) return absent(path)
  if (c.op == '=' && blank(c)) return present(path)
  let flipped: Pred = { ...c, op }
  return c.op == '=' || c.op == '!=' ? flipped : or(absent(path), flipped)
}

/** The query of the entities whose component a reader reads, given what its
 * `shown` asks and the floors the reader stands on; null for all of them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { readable } from './asking.ts'
 * let asked = { editor: '.email.private=true' }
 * equal(readable(asked, () => false)?.clauses.length, 1)
 * equal(readable(asked, () => true), null)
 * ```
 */
export let readable = (
  asked: Asked,
  on: (floor: Floor) => boolean,
): And | null => {
  let over = conditions(asked).filter(([f]) => !on(f))
  if (!over.length) return null
  // Every entity has an `entity`, so no row shows a floor's own component.
  return and(
    ...over.map(([, q]) => q == null ? absent('entity') : opposite(parse(q))),
  )
}

// Whether a clause tests only `name`'s own properties.
let within = (name: string, c: Clause): boolean =>
  c.kind == 'and' || c.kind == 'or'
    ? c.clauses.every((k) => within(name, k))
    : c.kind == 'pred' && c.path[0] == name && !c.where

/** The reasons a component's `readers` is no declaration: a key that is not a
 * floor, a query that does not parse, or one that tests anything but the
 * component's own properties (an entity's bundle is all that is matched). */
export let askedErrors = (
  name: string,
  said: unknown,
  keyword: 'readers' | 'shown' = 'readers',
): string[] => {
  let is = `${name} is ${keyword == 'shown' ? 'shown to' : 'read by'}`
  let floors = `${keyword} is person, viewer, editor or owner`
  if (!conditional(said)) {
    return isFloor(said) ? [] : [`${is} "${said}" — ${floors}`]
  }
  return Object.entries(said).flatMap(([f, q]) => {
    if (!isFloor(f)) return [`${is} "${f}" — ${floors}`]
    try {
      if (typeof q == 'string' && within(name, parse(q))) {
        if (keyword == 'shown') opposite(parse(q))
        return []
      }
    } catch (e) {
      return [`${is} ${f}s where "${q}" — it cannot be asked: ${e}`]
    }
    return [
      `${is} ${f}s where "${q}" — it may test only ${name}'s own properties`,
    ]
  })
}
