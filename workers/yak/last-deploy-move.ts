// Every app says when it was last put live, and by whom (`last_deploy`), which
// a release has written since T-151161. An app last released before then says
// it only by its newest release's `created`, so each read of who deployed it
// read every release of every app it listed (directory.ts `provenance`). This
// copies that stamp onto the app, so the app's row says it alone. Only the
// directory holds apps.
import { type Line, line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'

/**
 * The patch that gives one app its newest release's stamp as its
 * `last_deploy`, or none for an app never released.
 *
 * ```ts
 * import { lastDeployMove } from './last-deploy-move.ts'
 * import { assertEquals } from '@std/assert'
 * let app = { entity: { eid: 'a' }, app: { slug: 'recipes' } }
 * let newest = { at: '2026-03-01T00:00:00.000Z', by: 'ada' }
 * assertEquals(
 *   lastDeployMove(app, () => [{ entity: { eid: 'r' }, created: newest }]),
 *   [{
 *     entity: { eid: 'a' },
 *     last_deploy: { ...newest, via: null },
 *     $was: { last_deploy: { at: null } },
 *   }],
 * )
 * assertEquals(lastDeployMove(app, () => []), [])
 * ```
 */
export let lastDeployMove = (
  row: Bundle,
  read?: (line: Line) => Bundle[],
): Bundle[] => {
  if (!read) throw new Error("an app's last deploy needs its releases")
  let [newest] = read(
    line`.deploy.app=${row.entity.eid}&.created.at&.order=-created.at&.limit=1&.fields=created.at,created.by,created.via`,
  )
  let made = newest?.created as Comp | undefined
  if (!made?.at) return []
  return [{
    entity: { eid: row.entity.eid },
    last_deploy: { at: made.at, by: made.by ?? null, via: made.via ?? null },
    $was: { last_deploy: { at: null } },
  }]
}

export let lastDeployRule: Rule = {
  mark: 'yak/store/last-deploy/1',
  stores: [PLATFORM_STORE],
  core: ['last_deploy'],
  live: 'all',
  find: line`.app&!last_deploy&.fields=app.slug`,
  move: lastDeployMove,
}
