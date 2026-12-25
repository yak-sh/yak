// The bell of a stack's workers on Cloudflare (@yaks/host/workers): each
// worker is a Worker of its own, rung by a word that says whose work is ready.
// It hears it in one call and answers before it works, in rooms of its own where
// its runs take minutes (./rung.ts). A Queue may carry the word instead.
import type { About, Workers } from '@yaks/host/workers'

/** What a ring says: the child stack that has ready runs, and what that stack
 * says of itself. */
export type Ring = { kind: string; name: string; about?: About }

/** A Worker as another reaches it: its service binding. */
export type Service = { fetch(request: Request): Promise<Response> }

/** A Queue whose consumer is the Worker: its producer binding. */
export type Queue = { send(ring: Ring): Promise<unknown> }

/** What rings each worker's Worker, by the worker's name. */
export type Bells = Readonly<Record<string, Service | Queue>>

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
  ring: async (worker, kind, name, about) => {
    let bound = Object.hasOwn(bells, worker) ? bells[worker] : undefined
    if (!bound) throw new Error(`no Worker is bound for the worker ${worker}`)
    let said: Ring = { kind, name, ...about ? { about } : {} }
    // A service binding answers to any method's name, so `fetch` is asked for
    // first.
    if (!('fetch' in bound)) return void await bound.send(said)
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
