// The implementation behind the tool ./vocab.json declares: the
// `@yaks/workflow/tools` entry point. `workflow_rerun` answers what the step
// writes, which the runner applies as whoever called.

import { argsOf, who } from '@yaks/graph/call'
import { signed } from '@yaks/graph/provenance'
import type { Runs } from '@yaks/graph/tools'
import { refuse } from '@yaks/tools/arguments'
import { remaking } from './run.ts'

/** The tools this package serves. */
export let runs = (): Runs => ({
  workflow_rerun: async (call, graph) => {
    let { step, cases, binding } = argsOf(call) as {
      step: string
      cases: string[]
      binding?: string
    }
    let by = who(call)?.by
    let made = await remaking(
      graph,
      step,
      cases,
      binding,
      // What it copies, whoever asked will hold.
      by ? (q) => graph.read(q, { person: by }) : undefined,
    )
    if (!made.length) {
      throw refuse(
        'missing',
        'The step matches nothing for those cases now, so nothing was made.',
      )
    }
    // The runner lands an answer as the host, so it is written here first, as
    // whoever asked and held to what they may write. Landing it again changes
    // nothing.
    let asked = signed(made, who(call))
    await graph.apply(asked)
    return asked
  },
})
