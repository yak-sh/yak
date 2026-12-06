// The directory's toolkit pass, fired by the row each release's start-up
// writes (workers/yak facets/directory-effects.ts `sweep_install`): the
// platform's job `toolkit` (./lent.ts `job`), which keeps the release's
// changed toolkit packages compiled before an app's deploy waits on them
// (./hashed.ts `keptToolkit`).
import type { Plugin } from '@yaks/graph'
import type { Options } from './lent.ts'

export let plugins = (_host: unknown, { store }: Options): Plugin[] => [{
  name: 'yak/toolkit',
  admission: () => true,
  rules: [{
    name: 'toolkit',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=toolkit, #Now',
    run: (row) => store.job?.('toolkit', row),
  }],
}]
