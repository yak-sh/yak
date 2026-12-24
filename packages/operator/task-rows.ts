import { derivedEid } from '@yaks/graph/identity'

export let breakTask = (app: string): string =>
  derivedEid('operator-task|error|' + app)

/** The task used as the anchor of a standalone Operator conversation. */
export let conversationTask = (session: string): string =>
  derivedEid('operator-chat|' + session)
