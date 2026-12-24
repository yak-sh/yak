// The code behind `stack_look` (./vocab.json): a child stack whose wake fired is
// looked at, by whichever process works the effects pool.
import type { Entity } from '@yaks/graph'
import { children, type Options, type Parent } from './children.ts'

/** A host composes this facet beside the graph facet that lends the children. */
export let effects = (
  host: Parent,
  options: Options = {},
): Record<string, (event: { entity: Entity }) => Promise<void>> => {
  let kept: ReturnType<typeof children> | undefined
  return {
    stack_look: async ({ entity }) => {
      kept ??= children(host, options)
      await kept.look(entity.eid)
    },
  }
}
