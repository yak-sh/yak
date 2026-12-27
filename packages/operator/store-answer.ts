// A space's Operator store asked over HTTP by a page: its doors and sockets,
// carried to the space's object with the kernel's vouch.
import type { Space } from '@yaks/platform/directory-types'
import { carried } from './operator-kernel-marks.ts'
import { type Who } from '@yaks/platform/caller'
import { PROTOCOL } from '@yaks/identity/socket-bearer'
import { protocolled } from '@yaks/identity/socket-door'
import { type StoreDoor, upgrading } from '@yaks/platform/routes'
import { type OperatorDoor, seated } from './operator-seat.ts'

/** What the host lends the store's doors. */
export type StoreAnswerHost<E> = {
  /** the object the space's Operator runs in */
  builder: (env: E, space: string) => OperatorDoor
}

/** A space's Operator store, answered to its pages. */
export type StoreAnswers<E> = {
  socketTo: (
    env: E,
    space: Space,
    req: Request,
    who: Who,
    path: string,
    marks?: Record<string, string>,
  ) => Promise<Response>
  storeAnswer: (
    req: Request,
    env: E,
    space: Space,
    who: Who,
    door: StoreDoor | 'vocab',
    marks?: Record<string, string>,
  ) => Promise<Response>
}

/** A space's Operator store over the object `host` reaches. */
export let storeAnswers = <E>(host: StoreAnswerHost<E>): StoreAnswers<E> => {
  // A socket, carried to the Builder object with the kernel's vouch on it and
  // nothing of the client's (build.ts `joining`, the same way): no header of
  // ours, and of its subprotocols only the platform's, never the token it bore.
  let socketTo = (
    env: E,
    space: Space,
    req: globalThis.Request,
    who: Who,
    path: string,
    marks: Record<string, string> = {},
  ) =>
    host.builder(env, space.eid)(() => {
      let out = carried(`https://builder${path}`, req)
      out.headers.delete('authorization')
      if (protocolled(req)) out.headers.set('sec-websocket-protocol', PROTOCOL)
      else out.headers.delete('sec-websocket-protocol')
      for (let [h, v] of Object.entries({ ...seated(space, who), ...marks })) {
        out.headers.set(h, v)
      }
      return out
    })

  /**
   * A door of the space's Operator store as @yaks/api answers it, `/apply`,
   * `/query` or `/ws` under the Operator's path, asked by its page as `who`:
   * carried to the space's object with the kernel's vouch on it, as a socket is
   * (`socketTo`), where the store reads to them only what is theirs
   * (operator-api.ts). A write is read whole first, so the door can send it
   * again across a reset. An object still on the code before these doors
   * answers them as missing for a moment after a deploy, which is said as a
   * wait to ask again. `marks` are the kernel's own words on the request, and
   * `/vocab` is what the admin's inspector reads the store with (@yaks/admin/admin-door).
   */
  let storeAnswer = async (
    req: globalThis.Request,
    env: E,
    space: Space,
    who: Who,
    door: StoreDoor | 'vocab',
    marks: Record<string, string> = {},
  ): Promise<Response> => {
    let path = '/api/' + door + new URL(req.url).search
    if (door == 'ws') {
      return upgrading(req)
        ? socketTo(env, space, req, who, path, marks)
        : new Response("This is the Operator store's WebSocket.", {
          status: 426,
        })
    }
    let body = req.method == 'POST' ? await req.text() : undefined
    let answer = await host.builder(env, space.eid)(() => {
      let { method, headers } = req
      let out = carried(
        `https://builder${path}`,
        new Request(req.url, { method, headers, body }),
      )
      for (let [h, v] of Object.entries({ ...seated(space, who), ...marks })) {
        out.headers.set(h, v)
      }
      return out
    })
    if (answer.status != 404) {
      let kept = new Response(answer.body, answer)
      kept.headers.set('cache-control', 'private, no-store')
      return kept
    }
    await answer.body?.cancel()
    return Response.json({
      error: 'Unavailable',
      message: 'Your Operator is starting on new code. Ask again in a moment.',
    }, { status: 503, headers: { 'retry-after': '5' } })
  }

  return { socketTo, storeAnswer }
}
