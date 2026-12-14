// The person's drafts in a space's Operator store, the same ones its chat
// page's box types (@yaks/platform/operator-drafts), through the phone's page
// graph (graph.ts) as a browser tab's go through its own: each keystroke kept
// on the phone at once (`localStorage`, globals.ts) and written to the store
// at most twice a second, so what is typed here is there in a browser, and
// what was typed there is here.
import type { Client } from '@yaks/client'
import { browserDrafts } from '@yaks/draft/browser'
import { draftStore, operatorDrafts } from '@yaks/platform/operator-drafts'

/** `person`'s drafts with the Operator of the space `space`. */
export let draftsIn = (
  graph: Pick<Client, 'mutate' | 'watch'>,
  space: string,
  person: string,
  report: (e: unknown) => void,
) =>
  browserDrafts(draftStore(graph, space, person), `${space}:operator`, {
    by: person,
    report,
    line: () => operatorDrafts(space),
    writer: crypto.randomUUID(),
  })
