// What a space's Operator's store serves its kernel, and the workers that run
// its effects (@yaks/host `workers`): its committed rows whole, writes made as
// the store's own, the effects door, its graph, its marks, and what its object
// holds live. Its host answers these paths to requests it trusts and to nobody
// else.
import { applier } from '@yaks/api'
import { doors } from '@yaks/effects'
import { graphDoor } from '@yaks/effects/remote-graph'
import type { Graph } from '@yaks/graph'
import { writer } from '@yaks/member/app-authority'
import { saying } from '@yaks/tools/call-door'
import { whole } from '@yaks/query'
import { stringify } from '@yaks/vocab/wire'
import { LIVE, type Live, liveDoor } from './operator-live-door.ts'
import { AHEAD, aheadDoor } from './operator-ahead-door.ts'
import { MARKS, marksDoor } from './operator-marks-door.ts'
import { MEANING, meaningDoor } from './operator-meaning-door.ts'
import type { OperatorStore } from './operator-store.ts'

/** The path a worker claims runs at. */
export let CLAIM = '/effects/claim'

/** Whether a worker's door answers at `path`. */
/// workerPath('/effects/claim') -> true
/// workerPath('/query') -> true
/// workerPath('/apply') -> true
/// workerPath('/api/query') -> false
export let workerPath = (path: string): boolean =>
  path == '/query' || path == '/apply' || path == MARKS || path == LIVE ||
  path == AHEAD ||
  path == MEANING ||
  path.startsWith('/effects/')

/** Whether `request` asks what a space's workers claim its runs through and
 * read its rows whole by, which is the kernel's alone. */
export let workerAsked = (request: Request): boolean =>
  workerPath(new URL(request.url).pathname) &&
  request.headers.get('x-yak-kernel') == '1'

/** A trusted request, answered over `store`; none where no door is. `/query`
 * and `/apply` are asked as an app's store is (@yaks/store/meta `metaOf`). */
export let workerDoor = async (
  { g, fx, marks, meaningFor }: Pick<
    OperatorStore,
    'g' | 'fx' | 'marks' | 'meaningFor'
  >,
  request: Request,
  live?: Live,
): Promise<Response | undefined> => {
  let url = new URL(request.url)
  if (url.pathname == '/query' && request.method == 'GET') {
    let rows = await g.read(
      whole(url.searchParams.get('q') ?? ''),
      url.searchParams.get('graves') == '1' ? { graves: true } : undefined,
    )
    return new Response(stringify(rows), {
      headers: { 'content-type': 'application/json' },
    })
  }
  if (request.method != 'POST') return
  if (url.pathname == '/apply') {
    let graph: Graph = {
      ...g,
      apply: (bundles, opts) => g.apply(bundles, { ...opts, trusted: true }),
    }
    // Written as whom the kernel's headers name, never as a row says.
    return await applier({
      graph: g,
      trust: (request) => ({ graph, actor: writer(request) }),
    }).apply(request)
  }
  if (url.pathname == MARKS) return await marksDoor({ g, marks }, request)
  if (url.pathname == MEANING) {
    return await meaningDoor({ meaningFor }, request)
  }
  if (url.pathname == AHEAD) return await aheadDoor(g, request)
  if (url.pathname == LIVE) return live && await liveDoor(live, request)
  let served = { ...doors(() => fx, saying), ...graphDoor }
  return await served[url.pathname]?.(request, g)
}
