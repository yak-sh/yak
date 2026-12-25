import { nearest, type Vocab } from '@yaks/vocab'
import { and, type Clause, compares, count, type Pred, present } from './ast.ts'
import { selects } from './kinded.ts'
import { map } from './map.ts'
import { parse } from './parse.ts'
import { stringify } from './stringify.ts'

/** The components that declare a property named alone, nearest the query
 * first: the ones it selects, then the ones a reference away from those, in
 * either direction, then the rest. A `_` component describes the vocabulary
 * itself, so it follows the application's own at each distance.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { parse } from '@yaks/query'
 * import { homes } from '@yaks/query/corrections'
 *
 * let v = loadVocab({ $defs: {
 *   app: { component: true, properties: { slug: { type: 'string' } } },
 *   demo: { component: true, properties: { release: { type: 'string' } } },
 *   report: { component: true, properties: {
 *     release: { type: 'string' }, app: { type: 'string', ref: 'app' },
 *   } },
 *   refusal: { component: true, properties: { release: { type: 'string' } } },
 * } })
 * assertEquals(homes(v, 'release', parse('.refusal .order=release')), ['refusal', 'demo', 'report'])
 * assertEquals(homes(v, 'release', parse('.app .order=release')), ['report', 'demo', 'refusal'])
 * ```
 */
export let homes = (vocab: Vocab, prop: string, query: Clause): string[] => {
  let selected = vocab.all.filter((c) => selects(vocab, query, c))
  let refers = (from: string, to: string) =>
    vocab.props(from).some((p) => vocab.prop(from, p)?.ref == to)
  let distance = (c: string) =>
    selected.includes(c)
      ? 0
      : selected.some((s) => refers(c, s) || refers(s, c))
      ? 1
      : 2
  let rank = (c: string) => distance(c) * 2 + Number(c[0] == '_')
  return vocab.all.filter((c) => vocab.prop(c, prop))
    .toSorted((a, b) => rank(a) - rank(b))
}

/** A refusal of a property named alone, its forms reordered nearest the
 * query in `line` first ({@link homes}). Only the order changes: the forms
 * are the ones the store chose to name, so a store that names only its app's
 * own components keeps it that way. Any other message is unchanged.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { nearestFirst } from '@yaks/query/corrections'
 *
 * let v = loadVocab({ $defs: {
 *   demo: { component: true, properties: { release: { type: 'string' } } },
 *   refusal: { component: true, properties: { release: { type: 'string' } } },
 * } })
 * assertEquals(
 *   nearestFirst(v, '.refusal .order=-release', '.release is a property, not a component — try `.demo.release` (a store) or `.refusal.release` (one refusal)'),
 *   '.release is a property, not a component — try `.refusal.release` (one refusal) or `.demo.release` (a store)',
 * )
 * ```
 */
export let nearestFirst = (
  vocab: Vocab,
  line: string,
  message: string,
): string => {
  let said = /^\.(\w+) is a property, not a component — try (.*)$/s
    .exec(message)
  if (!said) return message
  let [, prop, list] = said
  let forms = [...list.matchAll(/`\.(\w+)\.\w+`(?: \([^)]*\))?/g)]
  let order = homes(vocab, prop, parse(line))
  let rank = (comp: string) => order.indexOf(comp) >>> 0
  let sorted = forms.toSorted((a, b) => rank(a[1]) - rank(b[1]))
    .map((f) => f[0])
  let last = sorted.pop()
  return `.${prop} is a property, not a component — try ${
    sorted.length ? `${sorted.join(', ')} or ` : ''
  }${last}`
}

let alternatives = (vocab: Vocab, path: string, query: Clause): string[][] => {
  let [first, second, ...rest] = path.split('.')
  if (rest.length) return []
  if (second == null) {
    if (vocab.comp(first) || vocab.kind(first) || vocab.assoc(first)) return []
    let near = homes(vocab, first, query)
    let selected = near.filter((c) => selects(vocab, query, c))
    return (selected.length ? selected : near).map((c) => [c, first])
  }
  if (!vocab.comp(first) || vocab.prop(first, second)) {
    return []
  }
  if (!vocab.comp(second)) {
    return nearest(second, vocab.props(first)).map((p) => [first, p])
  }
  // A reference to a different component can put it on a different entity.
  if (first != second) {
    let refs = vocab.props(first).filter((p) =>
      vocab.prop(first, p)?.ref == second
    )
    if (refs.length) {
      return vocab.prop(second, 'name')?.scalar == 'text'
        ? refs.map((ref) => [first, ref, second, 'name'])
        : []
    }
  }
  return [[second]]
}

let valueOf = (vocab: Vocab, comp: string) => {
  let props = vocab.props(comp).filter((p) => {
    let scalar = vocab.prop(comp, p)?.scalar
    return scalar && scalar != 'jsonb' && scalar != 'binary'
  })
  return props.length == 1 ? [comp, props[0]] : undefined
}

export type Correction = { path: string[]; alongside?: string }

/** Rewrite a refused path while keeping its value and the surrounding
 * query. Each possible owner of a bare property gets its own suggestion. */
export let corrections = (
  vocab: Vocab,
  line: string,
  path: string,
  correction?: Correction,
): string[] => {
  let [comp, prop, ...rest] = path.split('.')
  let ast = parse(line)
  let places: Correction[] = correction
    ? [correction]
    : alternatives(vocab, path, ast).map((next) => ({
      path: next,
      alongside: next.length == 1 && next[0] != comp ? comp : undefined,
    }))
  if (
    prop == 'count' && !rest.length && vocab.comp(comp) &&
    !vocab.prop(comp, prop)
  ) {
    let clauses = ast.kind == 'and' ? ast.clauses : [ast]
    let fixed = clauses.map((c): Clause =>
      c.kind == 'pred' && c.path.join('.') == path && c.op == '!' &&
        !c.value && !c.not && !c.where
        ? present(comp)
        : c
    )
    if (fixed.some((c, i) => c !== clauses[i])) {
      return [stringify(and(...fixed, count()))]
    }
  }
  return places.flatMap(({ path: place, alongside }) => {
    let changed = false
    let value = place.length > 1 ? place : valueOf(vocab, place[0])
    let rewrite = (p: string[], target = value): string[] => {
      if (p.join('.') != path || !target) return p
      changed = true
      return target
    }
    let fix = (c: Clause): Clause => {
      if (c.kind == 'fields') {
        return {
          ...c,
          fields: c.fields.map((f) => ({
            ...f,
            path: rewrite(f.path, value ?? place),
          })),
        }
      }
      if (c.kind == 'tally' || c.kind == 'distinct') {
        return { ...c, path: rewrite(c.path) }
      }
      if (c.kind == 'order') {
        let desc = c.value.startsWith('-')
        let value = rewrite((desc ? c.value.slice(1) : c.value).split('.'))
        return { ...c, value: (desc ? '-' : '') + value.join('.') }
      }
      if (
        c.kind != 'pred' || c.where || c.not || c.op == '?' ||
        c.path.join('.') != path
      ) return c
      let target = compares(c) ? value : place
      if (!target) return c
      changed = true
      let next: Pred = { ...c, path: target }
      return alongside ? and(present(alongside), next) : next
    }
    let next = map(ast, fix)
    return changed ? [stringify(next)] : []
  })
}

// A query tree sent where text goes arrives as `[object Object]`, which reads
// as two words that match nothing. The sender's bug, never a question.
let FORMATTED = /\[object [A-Z]\w*\]/

/// formatted('.recipe & [object Object]') -> '[object Object]'
/// formatted('.recipe & .doc') -> null
/** The object a line was sent in place of its text, as JavaScript printed it,
 * or null when it holds none. */
export let formatted = (line: string): string | null =>
  line.match(FORMATTED)?.[0] ?? null
