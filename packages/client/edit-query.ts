import { named, only, projection } from '@yaks/graph'
import { filter, matcher } from '@yaks/match'
import { type Clause, parse } from '@yaks/query/core'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import type { Bundle } from '@yaks/graph'

export type EditQuery = {
  cut: (row: Bundle) => Bundle
  projected: boolean
  test?: (row: Bundle) => boolean
  sort?: (rows: Bundle[]) => Bundle[]
  limit?: number
  own?: Record<string, string[]>
}

export type EditPlanner = (line: string) => EditQuery

// A server-ranked query, a join, or a cursor over unseen data keeps its
// authoritative membership. Direct predicates can be tested on the changed row.
let direct = (c: Clause): boolean => {
  if (c.kind === 'and' || c.kind === 'or') return c.clauses.every(direct)
  if (c.kind === 'pred') return !c.where && c.path.length <= 2
  return ['every', 'fields', 'limit', 'order'].includes(c.kind)
}

export let editQuery = (line: string, vocab: Vocab): EditQuery => {
  let ast = parse(line)
  let projectionPlan = projection(vocab, ast)
  let names = named(vocab, ast)
  let cut = projectionPlan?.cut ?? only(names)
  let compiled = ast.clauses.every(direct) && !projectionPlan?.reaches.length
  let test = compiled ? filter(ast, vocab) : undefined
  let order = ast.clauses.filter((c) => c.kind === 'order')
  let limit = ast.clauses.find((c) => c.kind === 'limit')?.n
  let sort = compiled && order.length
    ? matcher({ kind: 'and', clauses: order }, vocab)
    : undefined
  return {
    cut,
    test,
    sort,
    limit,
    own: projectionPlan?.own,
    projected: !!projectionPlan,
  }
}

export let editPlanner = (docs: VocabDoc[]): EditPlanner => {
  let vocab = loadVocab(docs)
  return (line) => editQuery(line, vocab)
}
