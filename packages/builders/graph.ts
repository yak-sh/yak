// Every host importing builders installs the same transaction invariants. An
// input write reconciles immediate builders in its own transaction, answering
// in place the code tools the options hold (./code.ts). A host calls it as
// every graph facet, `plugins(host, options)`; what it cannot do in place it
// reports to the host's reporter, unless the options name their own.
import { choices } from './choice.ts'
import type { Here } from './change.ts'
import type { Plugin } from '@yaks/graph'
import type { Host } from '@yaks/host'
export let plugins = (
  host?: Pick<Host, 'report'> | null,
  here: Here = {},
): Plugin[] => [
  choices({
    ...here,
    report: here.report ?? (host?.report && ((err) => void host.report?.(err))),
  }),
]
