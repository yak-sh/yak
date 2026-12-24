import { derivedEid } from '@yaks/graph/identity'

/** What names the words an answered decision gives the Operator, shared by
 * every answer door and any retry of the effect. */
export let decisionWords = (decision: string): string =>
  derivedEid('operator-decision-answer|' + decision)

/** Decisions whose answer an effect of their own carries on: an approval's
 * outcome is told once its act has run, what a stranger's conversation raised
 * starts their conversation, and an app's goes back to its row. */
export let CARRIED: string[] = [
  'operator_approval',
  'approval_ask',
  'escalation',
  'operator_escalation',
  'app_decision',
]
