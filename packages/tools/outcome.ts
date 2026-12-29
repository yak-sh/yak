// A call's outcome read from its bundle and its answers. ./state.ts says the
// same facts in SQL; a page that names a tool (./result.ts) loads only this.
import type { Bundle, Comp } from '@yaks/graph'

let component = (b: Bundle, name: string): Comp | undefined =>
  typeof b[name] == 'object' && b[name] != null ? b[name] as Comp : undefined

export let executionState = (
  call: Bundle,
  answers: readonly Bundle[] = [],
): 'interrupted' | 'failed' | 'done' | 'running' | null => {
  if (!call.execution) return null
  if (call.interrupted) return 'interrupted'
  let own = answers.filter((b) =>
    component(b, 'output')?.source == call.entity.eid ||
    component(b, 'result')?.call == call.entity.eid
  )
  return own.some((b) => b.refusal || b.exception)
    ? 'failed'
    : own.some((b) => b.result)
    ? 'done'
    : component(call, 'execution')?.by != null
    ? 'running'
    : null
}
