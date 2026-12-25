// The directory's sweeps, each fired by its wake row: the platform's job the
// row's `sweep.kind` names (@yaks/platform/lent `job`).
//
// - `remake`: a release's remake row.
import type { Plugin } from '@yaks/graph'
import type { Options } from '@yaks/platform/lent'

export let plugins = (_host: unknown, { store }: Options): Plugin[] => [{
  name: '@yaks/directory/sweeps',
  admission: () => true,
  rules: [{
    name: 'remake',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=remake, .release_remake, #Now',
    run: (row) => store.job?.('remake', row),
  }],
}]
