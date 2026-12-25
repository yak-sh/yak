// What a space's Operator's store serves the workers that run its effects
// (@yaks/host `workers`): the effects door, its graph, its marks, what its
// object holds live, and its committed rows whole. Its host answers these paths to requests it trusts and
// to nobody else.
import { doors } from '@yaks/effects'
import { graphDoor } from '@yaks/effects/remote-graph'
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
/// workerPath('/api/query') -> false
export let workerPath = (path: string): boolean =>
  path == '/query' || path == MARKS || path == LIVE || path == AHEAD ||
  path == MEANING ||
  path.startsWith('/effects/')

/** A worker's request, answered over `store`; none where no door is. */
/** Whether `request` asks what a space's workers claim its runs through and
 * read its rows whole by, which is the kernel's alone. */
export let workerAsked = (request: Request): boolean =>
  workerPath(new URL(request.url).pathname) &&
  request.headers.get('x-yak-kernel') == '1'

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
    let rows = await g.read(whole(url.searchParams.get('q') ?? ''))
    return new Response(stringify(rows), {
      headers: { 'content-type': 'application/json' },
    })
  }
  if (request.method != 'POST') return
  if (url.pathname == MARKS) return await marksDoor({ g, marks }, request)
  if (url.pathname == MEANING) {
    return await meaningDoor({ meaningFor }, request)
  }
  if (url.pathname == AHEAD) return await aheadDoor(g, request)
  if (url.pathname == LIVE) return live && await liveDoor(live, request)
  let served = { ...doors(() => fx, saying), ...graphDoor }
  return await served[url.pathname]?.(request, g)
}
