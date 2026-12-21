// The operator's lock. A project is operated by one session at a time: the
// operator session (`session.operator`) whose `yak session listen` holds the
// project's `operating{session, until}`. Listening takes the lock and renews
// it, so the session that holds it is the one that hears, and the project's
// knocks go to it (./listen.ts `operators`) ahead of a standing session or the
// one that spoke last. A second operator session that listens for the project
// while the lock is held takes nothing: it is knocked once to say who holds
// it, and the holder once to say who else is listening, so two sessions vying
// to be the operator find out rather than splitting its knocks. A lock nobody
// renews lapses at `until`, and the next listener takes it.

import type { Actor, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { signed } from '@yaks/graph/provenance'
import { token } from '@yaks/graph/sha256'
import { human } from '@yaks/id'

export let OPERATING = 'operating'

/** How long a lock lasts unrenewed, in milliseconds: long enough for a turn
 * between two listens, short enough that a session gone quiet lets go. */
export let LEASE = 30 * 60_000

// How often a holder's listener writes its renewal, at most.
let RENEW = 5 * 60_000

let str = (v: unknown): string => typeof v == 'string' ? v : ''
let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

let held = (b: Bundle | undefined, now: number) => {
  let lock = comp(b, OPERATING)
  let session = str(lock.session)
  let until = Date.parse(str(lock.until)) || 0
  return { session, until, fresh: !!session && until > now }
}

/** The holder of an unexpired operator lock, or no session. */
export let operatorLock = (b: Bundle | undefined, now: number): Eid => {
  let lock = held(b, now)
  return lock.fresh ? lock.session : ''
}

/**
 * The session holding each of these projects' operator lock, for those whose
 * lock has not lapsed.
 *
 * ```ts
 * import { holders } from '@yaks/session/operating'
 *
 * // (await holders(graph, [project])).get(project) // the operating session
 * ```
 */
export let holders = async (
  g: Pick<Graph, 'vocab' | 'get'>,
  projects: Eid[],
  now: number = Date.now(),
): Promise<Map<Eid, Eid>> => {
  if (!projects.length || !g.vocab.comp(OPERATING)) return new Map()
  let out = new Map<Eid, Eid>()
  for (let b of await g.get(projects, [OPERATING])) {
    let session = operatorLock(b, now)
    if (session) out.set(b.entity.eid, session)
  }
  return out
}

// A knock said once a day for one pair of sessions and one project.
let told = (
  g: Pick<Graph, 'vocab'>,
  target: Eid,
  about: Eid,
  project: Bundle,
  body: string,
  now: number,
): Bundle => ({
  entity: {
    eid: derivedEid(
      `operating ${project.entity.eid} ${target} ${about} ${
        new Date(now).toISOString().slice(0, 10)
      }`,
    ),
  },
  $was: { knock: { target: token(null) } },
  knock: { target, about },
  content: { body: `${body} ${human(g.vocab)(project)}.` },
})

/**
 * Take or renew `session`'s operator lock on each of `projects`, the tops of
 * the projects it works for. A project another session holds is left to it,
 * and each of the two sessions is knocked once that day about the other.
 * Answers the projects it holds. `replaced` receives any previous holder
 * displaced by a successful acquisition, not by a renewal.
 *
 * ```ts
 * import { operate } from '@yaks/session/operating'
 *
 * // await operate(graph, actor, session, [project])
 * ```
 */
export let operate = async (
  g: Pick<Graph, 'vocab' | 'get' | 'apply'>,
  actor: Actor | null,
  session: Eid,
  projects: Eid[],
  now: number = Date.now(),
  replaced?: (previous: Eid) => void,
): Promise<Eid[]> => {
  if (!projects.length || !g.vocab.comp(OPERATING)) return []
  let mine: Eid[] = []
  for (let b of await g.get(projects, [OPERATING, 'doc', 'entity'])) {
    let lock = held(b, now)
    let write: Bundle[]
    if (lock.fresh && lock.session != session) {
      let id = human(g.vocab)
      let [them, me] = await g.get([lock.session, session], ['entity'])
      write = [
        told(
          g,
          session,
          lock.session,
          b,
          `${
            id(them)
          } holds the operator lock, so this session hears none of the knocks of`,
          now,
        ),
        told(
          g,
          lock.session,
          session,
          b,
          `${id(me)} is listening as the operator too; you hold the lock of`,
          now,
        ),
      ]
    } else if (lock.session == session && lock.until - now > LEASE - RENEW) {
      mine.push(b.entity.eid)
      continue
    } else {
      write = [{
        entity: { eid: b.entity.eid },
        [OPERATING]: { session, until: new Date(now + LEASE).toISOString() },
        $was: {
          [OPERATING]: {
            session: token(lock.session || null),
            until: token(comp(b, OPERATING).until ?? null),
          },
        },
      }]
    }
    try {
      await g.apply(signed(write, actor))
      if (write[0].entity.eid == b.entity.eid) {
        mine.push(b.entity.eid)
        if (lock.session && lock.session != session) replaced?.(lock.session)
      }
    } catch (error) {
      // Somebody else wrote it first: the next pass reads who.
      if (!(error instanceof Stale)) throw error
    }
  }
  return mine
}
