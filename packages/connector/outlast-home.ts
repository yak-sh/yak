// Which Outlast object a run is kept in (./outlasted-call.ts), apart from the door so
// a facet that only routes to the object loads nothing else.

/** The object a run's key is kept in: the key without its last part, the
 * run of those arguments (./connector-roster.ts `runOf`). A caller's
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
export let runKey = (
  person: string,
  tool: string,
  ...parts: string[]
): string => [person, tool, ...parts].join('|')
