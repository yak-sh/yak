// What a request to a store is called in its row profile and its reports.
// Paths become labels only for the doors a store is known to have: an
// arbitrary caller path or method must not create a new one.
import { APP_REWIND } from '@yaks/durable-object/bookmarks'
import { mending } from '@yaks/durable-object/directory-protocol'
import { PATHS as EFFECT_PATHS } from '@yaks/effects'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { TRASH_DOORS } from '@yaks/store/graph-trash'
import { MOURN } from './deaths.ts'
import { READS } from './directory-copy.ts'
import { CHECK_ALARM } from './store-alarm.ts'
import { USED } from './used.ts'

let routes = new Set([
  '/',
  '/vocab',
  '/vocab.json',
  '/uses',
  '/storage',
  '/tools',
  '/graph',
  '/restore',
  APP_REWIND,
  '/writes',
  '/effects',
  MOURN,
  '/alarm',
  CHECK_ALARM,
  '/expires',
  '/move',
  '/call',
  '/recover',
  ...TRASH_DOORS,
  '/book',
  '/ws',
  '/person/ws',
  '/apply',
  '/query',
  READS,
  USED,
  '/eids',
  '/embeddings/owed',
  ...Object.values(EFFECT_PATHS),
])
let methods = ['GET', 'POST', 'PUT', 'DELETE']

/** The label of a request to a store.
 *
 * ```ts
 * import { routeKind } from '@yaks/directory/store-routes'
 * import { equal } from '@yaks/testing'
 * let kind = (path: string, method = 'GET') =>
 *   routeKind(new Request(`http://store${path}`, { method }))
 * equal(kind('/query?q=.doc'), 'GET /query')
 * equal(kind('/made-up'), 'http other')
 * equal(kind('/query', 'PATCH'), 'http other')
 * ```
 */
export let routeKind = (request: Request): string => {
  let url = new URL(request.url), path = url.pathname
  if (
    request.headers.get('x-store') == PLATFORM_STORE && mending(request, url)
  ) {
    return 'serving copy mend'
  }
  return routes.has(path) && methods.includes(request.method)
    ? `${request.method} ${path}`
    : 'http other'
}
