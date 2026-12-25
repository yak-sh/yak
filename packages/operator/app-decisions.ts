// A person's step in an app's workflow (D-467): a decision row in the app's
// store, written by a step (a builder's output) or by the app's own code, is
// asked in its person's Updates, and their answer is written back on that
// row as `decided{choice}`, which the next step's query matches.
//
// Updates are read in the space's Operator store, so the question is asked
// there: the app store's `decision_ask` effect posts it to the Operator
// (build.ts `/operator/app-decision`), which keeps it as a decision of its
// own, assigned to the person and carrying `app_decision{app, row}`. Their
// answer runs the Operator store's `app_decision_answer` effect, which
// writes it on the app's row as theirs. An answer on the app row closes
// that same copy. The person asked is the row's `filed.assignee`, or else
// whoever wrote the builder whose output it is: the person who set the
// workflow up, or, when their Operator wrote it, the person it worked for.
// A question the app's own code asks with nobody named is the space owner's,
// a person's before the fleet's (directory.ts `asked`).
// A changed `filed.assignee` asks the question of its new person.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import {
  type AppAnswer,
  type AppAsking,
  keepAppAnswer,
} from './app-decision.ts'
import type { Updates } from './app-decision-ask.ts'
import { KERNEL, type Meta } from '@yaks/store/meta'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** Post an app decision or answer to the Operator store. */
export let telling = (
  builder: (request: () => Request) => Promise<Response>,
  space: string,
): Updates['tell'] =>
async (message: AppAsking | AppAnswer) => {
  let answer = 'decided' in message
  let path = answer ? '/operator/app-decision/answer' : '/operator/app-decision'
  let res = await builder(() =>
    new Request('https://builder' + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...KERNEL,
        'x-space-eid': space,
      },
      body: JSON.stringify(message),
    })
  )
  await res.body?.cancel()
  if (res.ok) return
  let error = new Error(`the Operator could not take ${path} (${res.status})`)
  // A Builder still on the previous deploy may have no answer route yet.
  throw answer && res.status == 404
    ? Object.assign(error, { retry: { after: 300_000 } })
    : error
}

/** The Operator store's `app_decision_answer` effect: the person answered
 * question `eid`, so their answer is written on the app's row as theirs. */
export let answered = async (
  storeAt: (app: string) => Promise<Pick<Meta, 'apply'> | null>,
  g: Graph,
  eid: string,
): Promise<void> => {
  let [row] = await g.get([eid])
  let link = comp(row, 'app_decision')
  let person = comp(row, 'filed')?.assignee
  let answer = comp(row, 'decided')
  if (!link || !person || answer?.by != person || !answer.choice) return
  let app = String(link.app), eidInApp = String(link.row)
  let store = await storeAt(app)
  if (!store) return
  try {
    await store.apply([{
      entity: { eid: eidInApp },
      decided: answer,
      $was: { decided: { '': null } },
    }], { ...KERNEL, 'x-yak-person': String(person) })
  } catch (e) {
    // A copied answer or a concurrent reply in the app keeps the app's mark.
    if (!(e instanceof Stale) || e.comp != 'decided') throw e
    await keepAppAnswer(g, { app, row: eidInApp, decided: e.current as Comp })
  }
}
