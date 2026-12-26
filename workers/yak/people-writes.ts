// An owner's writes to their People page (@yaks/member/people-writes), over this
// Worker's tools, letters and Operators.
import { peopleApplyOf } from '@yaks/member/people-writes'
import { letIn, letOut } from '@yaks/operator/operator-beyond'
import type { Env } from './env.ts'
import { again } from './invite.ts'
import { TOOLS } from './tools.ts'

export let peopleApply = peopleApplyOf<Env>({
  tool: (ctx, name, args) => TOOLS.find((t) => t.name == name)!.run(ctx, args),
  again: (...asked) => again(...asked),
  letIn,
  letOut,
})
