// The `@yaks/directory/graph` facet. In the stack that keeps the directory, the
// trash: its marks dated and its sweep fired. In a child stack lent its kernel,
// what the child tells it once a write has committed: the bytes it holds and
// that someone's data changed.
import type { Plugin } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Options } from '@yaks/platform/lent'
import { plugins as trash } from './trash-graph.ts'
import { touched, weighing } from './weigh.ts'

/** The trash's plugin or the child's report, whichever this stack has. */
export let plugins = (
  host: Pick<Host, 'vocab' | 'storage'>,
  options: Options,
): Plugin[] => {
  let { kernel } = options.store
  if (!kernel) return host.vocab.comp('trashed') ? trash(host, options) : []
  let weigh = weighing(kernel, () => host.storage.size?.() ?? 0)
  return [{
    name: '@yaks/directory/weigh',
    hooks: {
      effect: (bundles) => {
        weigh()
        if (touched(bundles)) kernel.changed()
        return bundles
      },
    },
  }]
}
