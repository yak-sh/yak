// What an app store says when a query names a word its app does not declare:
// the refusal in the app's own words, pointing at the app's components and at
// where the platform keeps what a caller guessed.
import { placeholder, unknownName, unqualified } from '@yaks/vocab'

import {
  commandRef as call,
  type RefusalText,
  refusalWords as words,
} from '@yaks/tools/errors'

let app = '<space>/<app>'
let appErrors = words(
  "an app's errors are no component: ",
  call('app_errors', { app }),
  ' lists the unarchived ones, each with its own id',
)

// Words callers guess for something the platform keeps elsewhere.
export let ELSEWHERE: Record<string, string | RefusalText> = {
  _tx:
    "an app's store keeps no journal component: a row's history is read as " +
    '.created.at, .created.by, .updated.at and .updated.by on the row itself',
  draft_conflict: words(
    "a draft's conflicts are no component: the answer from ",
    call('app_deploy'),
    ' says how many properties wait for a pick, and each is a decision in Updates, read with ',
    call('conversation_inbox'),
  ),
  turn_part: words(
    "an Operator turn's measured parts are kept in the platform tracker, " +
      "never in an app's store: the admin desk shows one turn at " +
      '/admin/operator-timings?turn=<turn eid>, and on the box ',
    call('tracker_turn'),
    ' reads it',
  ),
  timing: words(
    "an app's store keeps no timings: ",
    call('graph_query', { q: '<query>', timing: true }),
    " answers with where the call's time went, and a slow page is timed in the " +
      'browser, with its resource timings and the Server-Timing header every ' +
      'response carries: call guide with page speed',
  ),
  app_error: appErrors,
  app_errors: appErrors,
  release: words(
    "an app's releases are no component: ",
    call('app_versions', { app }),
    ' lists them and says which one is live',
  ),
  file: words(
    "an app's source files are no component: ",
    call('app_files', { app, op: 'list' }),
    ' lists them, and ',
    call('app_files', { app, op: 'read', path: '<path>' }),
    ' reads one',
  ),
}

/** Store advice that has command references. */
export let appWordAdvice = (message: string): RefusalText | undefined => {
  let word = /^unknown prop: \.(\w+)/.exec(message)?.[1]
  let meaning = word && Object.hasOwn(ELSEWHERE, word) && ELSEWHERE[word]
  if (word && meaning) return words(`unknown prop: .${word} — `, meaning)
}

/** An app store's refusal of a word, said in the words the app speaks: a
 * property named alone is pointed at the app's own components that declare
 * it, and a word the platform keeps elsewhere says where. `own` is the app's
 * components and `props` their properties. Any other message is unchanged.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { inAppWords } from '@yaks/platform/app-words'
 * let props = (c: string) => c == 'check' ? ['note', 'done'] : []
 * assertEquals(
 *   inAppWords('.note is a property, not a component — name it .provisional.note or .wake.note', ['check'], props),
 *   '.note is a property, not a component — try `.check.note`',
 * )
 * assertEquals(
 *   inAppWords('.note is a property, not a component — name it .wake.note', ['item'], props),
 *   'unknown prop: .note — no component is named note, and none has a property of that name; the nearest declared: .item',
 * )
 * assertEquals(
 *   inAppWords('unknown prop: ._tx', ['recipe'], props).startsWith('unknown prop: ._tx — an app'),
 *   true,
 * )
 * assertEquals(
 *   inAppWords('unknown prop: .release (closest declared: .lease)', ['lease'], props)
 *     .includes('app_versions('),
 *   true,
 * )
 * assertEquals(
 *   inAppWords('unknown prop: .file (closest declared: .filed)', ['filed'], props)
 *     .includes('app_files('),
 *   true,
 * )
 * assertEquals(
 *   inAppWords('unknown prop: .timing', ['page'], props).endsWith('call guide with page speed'),
 *   true,
 * )
 * assertEquals(
 *   inAppWords('unknown prop: .comp — comp stands for a name', ['check'], props),
 *   'unknown prop: .comp — comp stands for a name: a filter names a component this store declares and one of its properties, as .check.note=value (graph_schema lists them)',
 * )
 * assertEquals(
 *   inAppWords('unknown prop: .entity', ['recipe'], props),
 *   'unknown prop: .entity — every row is an entity, so none is named by it: name the components its rows carry (.recipe), or read one by id with graph_show',
 * )
 * ```
 */
export let inAppWords = (
  message: string,
  own: string[],
  props: (comp: string) => string[],
): string => {
  let word = /^unknown prop: \.(\w+)/.exec(message)?.[1]
  let advice = appWordAdvice(message)
  if (advice) return advice.text
  // A template's placeholder is shown its form on the app's own components.
  if (word && placeholder(word)) {
    return unknownName(word, own, props)
  }
  if (word == 'entity') {
    return 'unknown prop: .entity — every row is an entity, so none is ' +
      `named by it: name the components its rows carry (${
        own.map((c) => `.${c}`).join(', ') || 'none declared yet'
      }), or read one by id with graph_show`
  }
  let alone = /^\.(\w+) is a property, not a component/.exec(message)?.[1]
  let at = alone ? own.filter((c) => props(c).includes(alone)) : []
  if (alone && at.length) return unqualified(alone, at)
  return alone ? unknownName(alone, own, props) : message
}
