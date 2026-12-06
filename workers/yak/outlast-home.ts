// Which Outlast object a run is kept in (outlast.ts), apart from the door so
// a facet that only routes to the object loads nothing else.
import type { PreviewWork } from '@yaks/platform/preview'

/** The object a run's key is kept in: the key without its last part, the
 * run of those arguments (agent.ts `running`, tool.ts `runOf`). A caller's
 * calls to one tool and target share an object, so each new set of arguments
 * finds it made, where an object of a name never asked before is made first,
 * which keeps its caller waiting before the run begins.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(homeOf('ada|app_preview|f00d'), 'ada|app_preview|')
 * assertEquals(homeOf('k'), 'k')
 * ```
 */
export let homeOf = (object: string): string =>
  object.slice(0, object.lastIndexOf('|') + 1) || object

/** A run's key: its caller, its tool, the target it works on and the run of
 * those arguments, so {@link homeOf} keeps each caller's calls to one tool
 * and target in an object of their own. A key without its caller put every
 * caller's runs in one object, which never sat idle long enough to take up a
 * deferred deploy, and so kept running old code.
 *
 * ```ts
 * import { assertNotEquals } from '@std/assert'
 * assertNotEquals(
 *   homeOf(runKey('ada', 'code_mode', 'c1')),
 *   homeOf(runKey('bo', 'code_mode', 'c2')),
 * )
 * ```
 */
export let runKey = (person: string, tool: string, ...parts: string[]) =>
  [person, tool, ...parts].join('|')

/** The object an app's preview jobs are kept in (preview.ts `prepare`), and
 * the job's name in it: the state it builds, and the branch it sets up or
 * the files. Every preview of an app finds its object made but the first,
 * where an object per job was made for each new state, before the job began.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let work = { space: 's', app: 'a', person: 'p', link: 'l', source: 'f00d' }
 * assertEquals(previewHome(work), 'preview:a')
 * assertEquals(previewJob({ ...work, draft: 'd', revision: '3:e' }), 'f00d:files:3:e')
 * assertEquals(previewJob({ ...work, draft: 'd', branch: 2 }), 'f00d:2')
 * assertEquals(previewJob({ ...work, version: 4 }), 'f00d:files')
 * ```
 */
export let previewHome = (work: Pick<PreviewWork, 'app'>): string =>
  `preview:${work.app}`

export let previewJob = (work: PreviewWork): string =>
  `${work.source}:${'branch' in work ? work.branch : 'files'}${
    'draft' in work && work.revision ? `:${work.revision}` : ''
  }`
