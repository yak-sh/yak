// What an app role's ability and a pass select: entities, by the same
// predicates as a graph query, and nothing that shapes the answer.
import { bare, kinded, map, parse, type Query } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'

// Every name a path reads is one the vocabulary has, a reverse association's
// (`.papers.paper.team`) read on from the component pointing back. A store
// screens each row by an ability, and cannot follow a second one there.
let known = (
  vocab: Vocab,
  path: readonly string[],
  facet: boolean,
  turned = false,
): void => {
  let back = vocab.assoc(path[0]) ? 0 : vocab.turn(path)
  if (back < 0) return void vocab.aim(path.join('.'), facet)
  if (turned) {
    throw new Error(
      `An ability query follows one reverse association, and .${
        path[back]
      } is a second. Reference the row directly from the one naming it`,
    )
  }
  if (back) vocab.aim(path.slice(0, back).join('.'))
  let rest = path.slice(back + 1)
  if (rest.length) known(vocab, rest, facet, true)
}

/** An ability selects entities using the same predicates as a graph query. */
export let abilityQuery = (vocab: Vocab, query: string): Query => {
  let ast = kinded(vocab, parse(query)) as Query
  map(ast, (clause) => {
    if (clause.kind == 'pred') {
      known(vocab, clause.path, bare(clause))
    } else if (!['and', 'or', 'refs', 'walk'].includes(clause.kind)) {
      throw new Error(
        'An ability query must select entities without shaping the answer',
      )
    }
    return clause
  })
  return ast
}
