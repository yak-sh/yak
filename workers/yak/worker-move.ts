// Every app row says whether its release built a worker (app.worker), which a
// deploy has written since T-124006 and app_new writes as none. A row last
// deployed before then, or born before app_new said it, says nothing, so each
// of its page views asks the dispatch namespace for a script, and the edge
// never keeps its pages (apps.ts `served`). Its release's deploy row has
// always said it, and an app never released (version 0) has none: this copies
// that word onto the app.
import { type Line, line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'

/**
 * The patch that gives one app its release's worker, an empty one where it
 * was never released, or none where no deploy row says it.
 *
 * ```ts
 * import { workerMove } from './worker-move.ts'
 * import { assertEquals } from '@std/assert'
 * let app = { entity: { eid: 'a' }, app: { slug: 'recipes', version: 2 } }
 * let deploys = (worker?: string) => () =>
 *   worker == null ? [] : [{ entity: { eid: 'd' }, deploy: { worker } }]
 * assertEquals(workerMove(app, deploys(''))[0].app, { worker: '' })
 * assertEquals(workerMove(app, deploys('app-a-r-1'))[0].app, {
 *   worker: 'app-a-r-1',
 * })
 * assertEquals(workerMove(app, deploys()), [])
 * let born = { entity: { eid: 'b' }, app: { slug: 'notes', version: 0 } }
 * assertEquals(workerMove(born)[0].app, { worker: '' })
 * ```
 */
export let workerMove = (
  row: Bundle,
  read?: (line: Line) => Bundle[],
): Bundle[] => {
  let app = row.app as Comp
  if (app.version == null || app.worker != null) return []
  let worker = app.version === 0 ? '' : released(row.entity.eid, app, read)
  if (typeof worker != 'string') return []
  return [{
    entity: { eid: row.entity.eid },
    app: { worker },
    $was: { app: { version: token(app.version), worker: token(app.worker) } },
  }]
}

// The worker its release's deploy row names.
let released = (
  eid: string,
  app: Comp,
  read?: (line: Line) => Bundle[],
): unknown => {
  if (!read) throw new Error('an app worker needs its deploy row')
  let [made] = read(
    line`.deploy.app=${eid}&.deploy.version=${String(app.version)}&*`,
  )
  return (made?.deploy as Comp | undefined)?.worker
}

export let workerRule: Rule = {
  mark: 'yak/store/app-worker/2',
  stores: [PLATFORM_STORE],
  live: 'all',
  find: line`.app !app.worker&*`,
  move: workerMove,
}
