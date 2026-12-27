// An app's face work run outside the store that owes it, over its door. The
// store judges the caller, reads its rows as them and keeps the vectors
// (./door.ts); the inference, the uploads and the budget are lent by the host.
import type { Handlers } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'
import type { Graph } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { type appFaces, consenting } from './app-store.ts'
import { facesOver } from './door.ts'
import { effects, type Pace, pacing } from './effects.ts'
import type { Access } from './tools.ts'

// A busy inference service is waited for by every later run of the store that
// heard it, and each relayed run makes its handlers afresh.
let paces = new WeakMap<Clock, Map<string, Pace>>()
let paceOf = (clock: Clock, store: string): Pace => {
  let here = paces.get(clock)
  if (!here) paces.set(clock, here = new Map())
  let pace = here.get(store)
  if (!pace) here.set(store, pace = pacing(clock))
  return pace
}

// Matching ranks by the index itself, which stays in the store.
let kept = (): never => {
  throw new Error('a face vector stays in its store')
}

/** An app's store, reached over its door. */
export type FacesAt<E> = {
  env: E
  space: Space
  app: App
  go: Parameters<typeof facesOver>[0]
  graph: Graph
}

/** What a host lends the face work of the apps it serves. */
export type FacesHost<E extends Host> = {
  store: ReturnType<typeof appFaces<E>>
  directory: (env: E) => Parameters<typeof consenting>[0]
}

export type StoreFaces<E> = {
  facesAt: (at: FacesAt<E>) => { access: Access; graph: Graph }
  facing: (at: FacesAt<E> & { store: string }) => Handlers
}

/** The face work of a host's apps. */
export let storeFaces = <E extends Host & { CLOCK?: Clock }>(
  host: FacesHost<E>,
): StoreFaces<E> => {
  /** An app's faces, and its graph as their caller reads it. */
  let facesAt = (
    { env, space, app, go, graph }: FacesAt<E>,
  ): { access: Access; graph: Graph } => {
    let faces = facesOver(go)
    let consent = consenting(host.directory(env), space)
    let { get, read, rows } = faces
    return {
      graph: { ...graph, get, read, rows },
      access: async (call) => {
        let caller = await faces.standing(call)
        return host.store({
          env,
          space,
          app,
          call,
          graph,
          person: caller.person,
          consent,
          read: caller,
          recognition: async () => {
            let accepted = await consent()
            if (!accepted) return
            return {
              get: kept,
              drop: kept,
              has: faces.has,
              // Every read over the door has the index lent.
              search: (run) => run(),
              keep: (vectors) =>
                vectors.size
                  ? faces.keep(accepted, vectors)
                  : Promise.resolve(new Set<string>()),
            }
          },
        })
      },
    }
  }

  /** The handlers of the face work `store` owes, for one run. */
  let facing = (
    { store, ...at }: FacesAt<E> & {
      /** the store that rang */
      store: string
    },
  ): Handlers => {
    let clock = at.env.CLOCK ?? system
    let { access, graph } = facesAt(at)
    return effects({ graph }, { access, clock, pace: paceOf(clock, store) })
  }

  return { facesAt, facing }
}
