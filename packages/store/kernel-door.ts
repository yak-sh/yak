// A store's path only the kernel may ask. The door onto a store strips the
// kernel's mark from every visitor's request (./door.ts `storeOf`), so a
// request that carries it is the platform's own.
import { json } from '@yaks/api'
import type { Handler, Route } from '@yaks/api/routed'

/** Whether the kernel sent this request.
 *
 * ```ts
 * import { fromKernel } from '@yaks/store/kernel-door'
 * import { equal } from '@yaks/testing'
 * let ask = (headers = {}) => new Request('http://store/move', { headers })
 * equal(fromKernel(ask()), false)
 * equal(fromKernel(ask({ 'x-yak-kernel': '1' })), true)
 * ```
 */
export let fromKernel = (request: Request): boolean =>
  request.headers.get('x-yak-kernel') == '1'

/** The answer to a path that is not there for this caller. */
export let noRoute = (): Response =>
  json({ error: 'NotFound', message: 'no route' }, 404)

/** A route the kernel alone reaches; anyone else finds no route there.
 *
 * ```ts
 * import { kernelDoor } from '@yaks/store/kernel-door'
 * import { equal } from '@yaks/testing'
 * let { handle } = kernelDoor('POST', '/alarm', () => new Response('armed'))
 * let ask = (headers = {}) => new Request('http://store/alarm', { headers })
 * equal((await handle(ask())).status, 404)
 * equal(await (await handle(ask({ 'x-yak-kernel': '1' }))).text(), 'armed')
 * ```
 */
export let kernelDoor = (
  method: string,
  path: string,
  handle: Handler,
): Route => ({
  method,
  path,
  handle: (request) => fromKernel(request) ? handle(request) : noRoute(),
})

/** Another package's routes, each reached by the kernel alone.
 *
 * ```ts
 * import { answering } from '@yaks/api/routed'
 * import { kernelOnly } from '@yaks/store/kernel-door'
 * import { equal } from '@yaks/testing'
 * let routes = kernelOnly([
 *   { method: 'GET', path: '/feed', handle: () => new Response('feed') },
 * ])
 * let ask = (headers = {}) => new Request('http://store/feed', { headers })
 * equal((await answering(routes, ask()))?.status, 404)
 * equal((await answering(routes, ask({ 'x-yak-kernel': '1' })))?.status, 200)
 * ```
 */
export let kernelOnly = (routes: Route[]): Route[] =>
  routes.map((route) => ({
    ...route,
    ...kernelDoor(route.method, route.path, route.handle),
  }))
