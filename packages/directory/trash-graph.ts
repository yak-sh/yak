// The trash: a fresh trash or restore mark stamped with the write's own clock
// and vouched actor, and the directory's trash sweep, fired by its wake row:
// the platform's job `trash` (@yaks/platform/lent `job`).
import type { Bound, Plugin } from '@yaks/graph'
import type { Options } from '@yaks/platform/lent'

export let plugins = (_host: unknown, { store }: Options): Plugin[] => [{
  name: '@yaks/directory/trash',
  admission: () => true,
  // An already dated mark is left intact, including a migration's byline.
  rules: [
    {
      name: 'trashed',
      phase: 'stamp',
      match: '*trashed, !trashed.at, #Actor, #Now',
      run: ({ Actor, Now }) => ({ trashed: { at: Now, by: Actor } }),
    },
    {
      name: 'untrashed',
      phase: 'stamp',
      match: '*untrashed, !untrashed.at, #Actor, #Now',
      run: ({ Actor, Now }) => ({ untrashed: { at: Now, by: Actor } }),
    },
    {
      name: 'trash',
      phase: 'effect',
      match: '.wake, *fired, .sweep, sweep.kind=trash, #Now',
      run: (row) => store.job?.('trash', row),
    },
    ...['git_collect', 'git_rehearse'].map((kind) => ({
      // Removing the Git objects erased apps and spaces leave, and the count of
      // what that would remove (@yaks/git/app-collect).
      name: kind,
      phase: 'effect' as const,
      match: `.wake, *fired, .sweep, sweep.kind=${kind}, #Now`,
      run: (row: Bound) => store.job?.(kind, row),
    })),
  ],
}]
