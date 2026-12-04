// Which Outlast object a run is kept in (outlast.ts), apart from the door so
// a facet that only routes to the object loads nothing else.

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
