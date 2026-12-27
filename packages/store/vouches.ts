// Whom the kernel vouched for at one store: the standing each person, agent and
// browser was last given, and the one a request under way was given alone. A
// write or a socket frame arrives as an actor, and what that actor may do is
// read here. One object holds one, for as long as it runs.
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Actor, Bundle } from '@yaks/graph'
import type { Vouch } from '@yaks/member/app-authority'
import { instrumentEid } from '@yaks/platform/instrument'
import { staleGrant } from './app-writes.ts'
import { ROUTE_MEMORY } from './route-memory.ts'

/** The vouches one store holds. */
export type Vouches = {
  /** runs a request's answer under the standing it alone was given, if any */
  during: <T>(request: Request, answer: () => T) => T
  /** the standing the request under way was given alone */
  remembered: () => Vouch | undefined
  /** keeps what the kernel said of a caller */
  vouch: (vouch: Vouch) => void
  /** what the kernel said of an actor */
  authority: (actor: Actor | null | undefined) => Vouch | undefined
  /** drops a person's standing, and an agent's of theirs */
  forget: (actor: Actor | null | undefined, person: string) => void
  /** whether a mirrored grant outlived the standing it mirrors */
  stale: (row: Bundle) => boolean
}

let writerKey = (actor: Actor) => JSON.stringify([actor.by, actor.via ?? null])

/** The vouches of one store, reading a request's by `vouchOf`.
 *
 * ```ts
 * import { vouchOf } from '@yaks/member/app-authority'
 * import { vouches } from '@yaks/store/vouches'
 * import { equal } from '@yaks/testing'
 * let held = vouches(vouchOf)
 * let ada = { person: 'ada', via: null, level: 'editor', title: null } as const
 * held.vouch(ada)
 * equal(held.authority({ by: 'ada' })?.level, 'editor')
 * held.forget({ by: 'ada' }, 'ada')
 * equal(held.authority({ by: 'ada' }), undefined)
 * ```
 */
export let vouches = (vouchOf: (request: Request) => Vouch): Vouches => {
  let people = new Map<string, Vouch>()
  let delegated = new Map<string, Vouch>()
  // What the kernel vouched for a browser with nobody signed in, by its
  // instrument: a visitor reading the sample or in a store of their own.
  let browsers = new Map<string, Vouch>()
  let alone = new AsyncLocalStorage<Vouch | undefined>()
  return {
    during: (request, answer) => {
      // A dry run can rehearse a visitor's write with editor standing on the
      // sample. That standing must never outlive the request.
      let url = new URL(request.url)
      let check = request.method == 'POST' && url.pathname == '/apply' &&
        url.searchParams.has('check')
      let vouch = request.headers.has(ROUTE_MEMORY) || check
        ? vouchOf(request)
        : undefined
      return vouch || alone.getStore() ? alone.run(vouch, answer) : answer()
    },
    remembered: () => alone.getStore(),
    vouch: (v) => {
      if (!v.person) {
        if (v.via && v.level) browsers.set(v.via, v)
        else if (v.via) browsers.delete(v.via)
        return
      }
      people.set(v.person, v)
      if (v.actor && v.actor != v.person) {
        delegated.set(writerKey({ by: v.actor, via: v.via ?? undefined }), v)
      }
    },
    authority: (actor) => {
      let route = alone.getStore()
      if (
        route && actor &&
        (actor.by
          ? actor.by == (route.actor ?? route.person) &&
            actor.via == (route.via ?? undefined)
          : actor.via && instrumentEid(actor.via) == route.via)
      ) return route
      return actor?.by
        ? delegated.get(writerKey(actor)) ?? people.get(actor.by)
        : actor?.via
        ? browsers.get(instrumentEid(actor.via))
        : undefined
    },
    forget: (actor, person) => {
      people.delete(person)
      if (actor) delegated.delete(writerKey(actor))
    },
    stale: (row) => staleGrant(row, (person) => people.get(person)),
  }
}
