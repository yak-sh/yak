// The directory's sweeps, each fired by its wake row: the platform's job the
// row's `sweep.kind` names (@yaks/platform/lent `job`).
//
// - `wrap`: the pass that puts a release's wrapper on app workers.
// - `remake`: a release's remake row.
// - `toolkit`: the row each release's start-up writes, which keeps its changed
//   toolkit packages compiled before an app's deploy waits on them
//   (@yaks/platform/hashed `keptToolkit`).
// - `kills`: each run reads on from where the last one finished, which the row
//   keeps as `sweep.through`.
import type { Plugin } from '@yaks/graph'
import type { Options } from '@yaks/platform/lent'

export let plugins = (_host: unknown, { store }: Options): Plugin[] => [{
  name: '@yaks/directory/sweeps',
  admission: () => true,
  rules: [{
    name: 'wrap',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=wrap, #Now',
    run: (row) => store.job?.('wrap', row),
  }, {
    name: 'remake',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=remake, .release_remake, #Now',
    run: (row) => store.job?.('remake', row),
  }, {
    name: 'toolkit',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=toolkit, #Now',
    run: (row) => store.job?.('toolkit', row),
  }, {
    name: 'kills',
    phase: 'effect',
    match: '.wake, *fired, .sweep, sweep.kind=kills, #Now',
    run: (row) => store.job?.('kills', row),
  }],
}]
