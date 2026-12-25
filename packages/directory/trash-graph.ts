// The trash: a fresh trash or restore mark stamped with the write's own clock
// and vouched actor.
import type { Plugin } from '@yaks/graph'

export let plugins = (): Plugin[] => [{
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
  ],
}]
