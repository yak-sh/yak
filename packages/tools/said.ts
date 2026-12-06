// The answer of a tool that has only words to give: one bundle, aimed at the
// call it answers.

import type { Bundle } from '@yaks/graph'

/** What a tool says as its answer: `body`, lines joined by newlines, in a
 * bundle whose `output.source` is the call. */
export let said = (call: Bundle, body: string | string[]): Bundle => ({
  entity: { eid: '$said' },
  content: { body: typeof body == 'string' ? body : body.join('\n') },
  output: { source: call.entity.eid },
})

/** The eid of words {@link told} to the caller alone. */
export let TOLD = '$told'

/** Words for the caller alone, such as a credential a tool just minted: the
 * runner hands them back with the answer and never writes them, neither as a
 * row nor on the call's result, so a later read of the call does not find
 * them. Said beside {@link said}, the rest of the answer is kept as usual. */
export let told = (call: Bundle, body: string | string[]): Bundle => ({
  ...said(call, body),
  entity: { eid: TOLD },
})
