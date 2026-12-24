// The bell of a stack's workers on Cloudflare (@yaks/host/workers): each
// worker is a Worker of its own, bound as a service, and rung by one call that
// says whose work is ready. The Worker answers it before it works (./rung.ts).
import type { Workers } from '@yaks/host/workers'

/** What a ring says: the child stack that has ready runs. */
export type Ring = { kind: string; name: string }

/** A Worker as another reaches it: its service binding. */
export type Service = { fetch(request: Request): Promise<Response> }

/** Each worker's Worker, by the worker's name. */
export type Bells = Readonly<Record<string, Service>>

/** The bell over these bindings, each read as its worker is rung.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let heard: unknown[] = []
 * let letters = {
 *   fetch: async (r: Request) => {
 *     heard.push(await r.json())
 *     return new Response(null, { status: 202 })
 *   },
 * }
 * await rings({ letters }).ring('letters', 'app', 'ada/recipes')
 * equal(heard, [{ kind: 'app', name: 'ada/recipes' }])
 * ```
 */
export let rings = (bells: Bells): Workers => ({
  ring: async (worker, kind, name) => {
    let bound = Object.hasOwn(bells, worker) ? bells[worker] : undefined
    if (!bound) throw new Error(`no Worker is bound for the worker ${worker}`)
    let said: Ring = { kind, name }
    let answer = await bound.fetch(
      new Request('https://worker/ring', {
        method: 'POST',
        body: JSON.stringify(said),
      }),
    )
    // The runtime holds a call open until its body is read or let go.
    await answer.body?.cancel()
    if (!answer.ok) {
      throw new Error(`the worker ${worker} answered a ring ${answer.status}`)
    }
  },
})
