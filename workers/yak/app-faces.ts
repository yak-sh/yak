// An app's face work run by this Worker over the door of the store that owes it
// (./app-relay.ts). The store judges the caller, reads its rows as them and
// keeps the vectors (@yaks/face/door); the inference, the uploads and the budget
// are reached from here.
import { facesOver } from '@yaks/face/door'
import { effects, type Pace, pacing } from '@yaks/face/effects'
import type { Access } from '@yaks/face/tools'
import type { Handlers } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'
import type { Graph } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import { type appStore, directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { faceStore } from './faces.ts'
import { consenting } from '@yaks/face/app-store'
import { reaching } from '@yaks/store/store-graph'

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

type At = {
  env: Env
  space: Space
  app: App
  door: ReturnType<typeof appStore>
  graph: Graph
}

/** An app's faces, and its graph as their caller reads it. */
export let facesAt = (
  { env, space, app, door, graph }: At,
): { access: Access; graph: Graph } => {
  let faces = facesOver(reaching(door))
  let consent = consenting(directoryOf(env.STORE), space)
  let { get, read, rows } = faces
  return {
    graph: { ...graph, get, read, rows },
    access: async (call) => {
      let caller = await faces.standing(call)
      return faceStore({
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
export let facing = (
  { store, ...at }: At & {
    /** the store that rang */
    store: string
  },
): Handlers => {
  let clock = at.env.CLOCK ?? system
  let { access, graph } = facesAt(at)
  return effects({ graph }, { access, clock, pace: paceOf(clock, store) })
}
