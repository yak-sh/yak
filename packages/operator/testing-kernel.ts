/**
 * A space's Operator as the kernel reaches it, for tests of what calls it: one
 * that answers without running, and a tool called through its binding.
 *
 * @module
 */
import { assert, assertEquals } from '@std/assert'
import type { Namespace } from '@yaks/durable-object/door'
import type { Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import { HEARD } from '@yaks/store/door'
import { type Calling, operatorCalling } from './operator-calling.ts'
import { KEPT } from './operator-kernel-marks.ts'
import { SEATED, seated } from './operator-seat.ts'
import { sendAsked } from './operator-send.ts'

/** The spaces whose Operators an app told of a commit (`/heard`), and
 * what each answers: 204 while it watches, 410 once it does not. */
export let heard = { spaces: [] as string[], status: 204 }

// Reporting a break hands work to the Operator; its execution belongs to
// the Operator's own tests. These routes retain only that service boundary.
export let operators: Namespace = {
  idFromName: (name) => name,
  get: (space) => ({
    fetch: (req: Request) => {
      let path = new URL(req.url).pathname
      if (req.method == 'POST' && path == '/heard') {
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        heard.spaces.push(String(space))
        return Promise.resolve(new Response(null, { status: heard.status }))
      }
      // A seat moved in the space (build.ts `SEATED`): no page here holds
      // one, and the Builder answers 204 whatever it re-reads.
      if (req.method == 'POST' && path == SEATED) {
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      if (req.method == 'POST' && path == '/wipe') {
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        return Promise.resolve(Response.json({ ok: true }))
      }
      if (path.startsWith('/operator/') || path.startsWith('/api/')) {
        assert(req.headers.get('x-yak-person'))
        assert(req.headers.get('x-space-eid'))
      }
      if (req.method == 'POST' && path == '/operator/receive') {
        return Promise.resolve(Response.json({}))
      }
      // An app's failure, sent for the Operator to repair.
      if (req.method == 'POST' && path == '/api/apply') {
        return req.json().then((bundles) => {
          let sent = sendAsked(bundles)
          assertEquals(sent?.request.channel, 'error')
          return Response.json([{ entity: { eid: sent!.id } }])
        })
      }
      // Its store read whole by the kernel: it keeps no repair's task yet.
      if (req.method == 'GET' && path == '/query') {
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        return Promise.resolve(Response.json([]))
      }
      // An Operator that has set nothing speaks as the platform's.
      if (req.method == 'POST' && path == '/operator/settings') {
        return Promise.resolve(Response.json({}))
      }
      throw new Error(
        `Unhandled Operator service fixture: ${req.method} ${path}`,
      )
    },
  }),
}

/** A kernel signal answered as a Builder whose Operator watches nothing
 * answers it (build.ts): a commit heard is 410, a seat moving 204. None for
 * any other request. */
export let unwatched = (req: Request): Response | undefined => {
  let path = new URL(req.url).pathname
  if (req.headers.get('x-yak-kernel') != '1') return
  if (path == HEARD) return new Response(null, { status: 410 })
  if (path == SEATED) return new Response(null, { status: 204 })
}

/** The tool `to` called in the Operator behind `binding`, as the kernel calls
 * it for `who` (build-door.ts `storeCall`): the whole response. A call sent
 * again keeps its `id`. */
export let calls = async (
  binding: Namespace,
  space: Space,
  who: Who,
  to: string,
  args: Record<string, unknown>,
  files?: Calling['files'],
  id: string = crypto.randomUUID(),
): Promise<Response> =>
  await binding.get(space.eid).fetch(
    new Request('https://builder/api/apply', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...seated(space, who),
        [KEPT]: '1',
      },
      body: JSON.stringify(
        operatorCalling({ id, to, args, files }),
      ),
    }),
  )
