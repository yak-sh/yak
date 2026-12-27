// The implementation behind the tool ./vocab.json declares: the
// `@yaks/workflow/tools` entry point. `workflow_rerun` answers what the step
// writes, which the runner applies as whoever called.

import { argsOf } from '@yaks/graph/call'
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
    let made = await remaking(graph, step, cases, binding)
    if (!made.length) {
      throw refuse(
        'missing',
        'The step matches nothing for those cases now, so nothing was made.',
      )
    }
    return made
  },
})
