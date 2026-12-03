import { nearest, type Vocab } from '@yaks/vocab'
import { and, type Clause, compares, count, type Pred, present } from './ast.ts'
import { selects } from './kinded.ts'
import { map } from './map.ts'
import { parse } from './parse.ts'
import { stringify } from './stringify.ts'

let alternatives = (vocab: Vocab, path: string, query: Clause): string[][] => {
  let [first, second, ...rest] = path.split('.')
  if (rest.length) return []
  if (second == null) {
    if (vocab.comp(first) || vocab.kind(first) || vocab.assoc(first)) return []
    let homes = vocab.all.filter((c) => vocab.prop(c, first))
    let selected = homes.filter((c) => selects(vocab, query, c))
    return (selected.length ? selected : homes).map((c) => [c, first])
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
    let rewrite = (p: string[]): string[] => {
      if (p.join('.') != path || !value) return p
      changed = true
      return value
    }
    let fix = (c: Clause): Clause => {
      if (c.kind == 'fields') {
        return {
          ...c,
          fields: c.fields.map((f) => ({ ...f, path: rewrite(f.path) })),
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
