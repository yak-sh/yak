/** Binds a store's graph plugins, for main and for a branch. */
import type { Clock } from '@yaks/fp'
import { type Graph, graph, type Options, type Plugin } from '@yaks/graph'
import { effectsTimed, storeApply, type StoreApplyHost } from './store-apply.ts'

type Binding = {
  clock: Clock
  report: Options['report']
  catalogue: Plugin[]
  vouching: Plugin
  app: () => Plugin[]
}

type Main = Binding & {
  fencing: boolean
  writes: StoreApplyHost
  committed: (revision: number) => void
  teach: Options['teach']
  directory: () => Plugin[]
  posting: () => Plugin[]
  names: Plugin
}

/** Main commits under its serving fence and applies the host's admission plugins. */
export let mainGraph = (options: Options, host: Main): Graph =>
  storeApply(
    graph({
      ...options,
      clock: host.clock,
      observing: (effects) => {
        let revision = host.writes.scope.at()
        if (revision != null) host.committed(revision)
        return effectsTimed(effects)
      },
      report: host.report,
      ...(host.teach === undefined ? {} : { teach: host.teach }),
      plugins: [
        ...host.fencing && host.writes.fence ? [host.writes.fence.plugin] : [],
        ...options.plugins ?? [],
        ...host.catalogue,
        host.vouching,
        ...host.directory(),
        ...host.app(),
        ...host.posting(),
        host.names,
      ],
    }),
    host.writes,
  )

/** A branch uses its own storage and admission plugins, without main's fence. */
export let branchGraph = (options: Options, host: Binding): Graph =>
  graph({
    ...options,
    plugins: [
      ...options.plugins ?? [],
      ...host.catalogue,
      host.vouching,
      ...host.app(),
    ],
    clock: host.clock,
    report: host.report,
  })
