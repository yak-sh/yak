import { derivedEid } from '@yaks/graph/identity'

/** What names the words an answered decision gives the Operator, shared by
 * every answer door and any retry of the effect. */
export let decisionWords = (decision: string): string =>
  derivedEid('operator-decision-answer|' + decision)
