// The `@yaks/directory/graph` facet. In the stack that keeps the directory:
// who may write its spaces, seats and transfers, the trash, the paths an app
// publishes files at, the pages a write owes the edge, and the sweeps. In a
// child stack lent its kernel, what the child tells it once a write has
// committed: the bytes it holds and that someone's data changed.
import type { Plugin } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Options } from '@yaks/platform/lent'
import { plugins as deciding } from './directory-graph.ts'
import { plugins as trash } from './trash-graph.ts'
import { plugins as publishing } from './publishing-graph.ts'
import { plugins as pages } from './pages-graph.ts'
import { plugins as sweeps } from './sweeps-graph.ts'
import { touched, weighing } from './weigh.ts'

/** The directory's plugins or the child's report, whichever this stack has. */
export let plugins = (
  host: Pick<Host, 'vocab' | 'storage'>,
  options: Options,
): Plugin[] => {
  let { kernel } = options.store
  if (!kernel) {
    return host.vocab.comp('trashed')
      ? [deciding, trash, publishing, pages, sweeps]
        .flatMap((part) => part(host, options))
      : []
  }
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
