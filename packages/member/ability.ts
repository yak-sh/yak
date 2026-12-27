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

/** An ability selects entities using the same predicates as a graph query. A
 * stored one is read by this: a bare name no component declares (`!retired`)
 * is a component no row wears, so a release that retires a word leaves the
 * rest of the query standing. {@link newAbility} refuses it when written. */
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

/** An ability as it is written: {@link abilityQuery}, refusing a bare name the
 * vocabulary does not declare, which is a slip or a word not yet released.
 * `.entity` names every row. */
export let newAbility = (vocab: Vocab, query: string): Query => {
  let ast = abilityQuery(vocab, query)
  map(ast, (clause) => {
    if (clause.kind == 'pred' && bare(clause)) {
      let [name] = clause.path
      if (name != 'entity' && !vocab.assoc(name)) vocab.aim(name)
    }
    return clause
  })
  return ast
}
