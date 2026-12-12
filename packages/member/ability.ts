// What an app role's ability and a pass select: entities, by the same
// predicates as a graph query, and nothing that shapes the answer.
import { bare, kinded, map, parse, type Query } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'

/** An ability selects entities using the same predicates as a graph query. */
export let abilityQuery = (vocab: Vocab, query: string): Query => {
  let ast = kinded(vocab, parse(query)) as Query
  map(ast, (clause) => {
    if (clause.kind == 'pred') {
      vocab.aim(clause.path.join('.'), bare(clause))
    } else if (!['and', 'or', 'refs', 'walk'].includes(clause.kind)) {
      throw new Error(
        'An ability query must select entities without shaping the answer',
      )
    }
    return clause
  })
  return ast
}
