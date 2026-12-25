// Durable registration and handover of guest writes.
import type { Comp } from '@yaks/graph'
import { type Handlers, maintenance } from '@yaks/effects'
import { effectsIn } from '@yaks/vocab'
import { contributed } from './attribution.ts'
import type { Graph } from '@yaks/graph'
import type { Ledger } from '@yaks/platform/directory-types'
import type { App, Space } from '@yaks/platform/directory-types'

type Target = { app: App; space: Space }
type Pass = { filled: number; more: boolean }
type Host = {
  graph: Graph
  meta: boolean
  app?: string | null
  ledger: Ledger
  appAt: (eid: string) => Promise<Target | null>
  attribute: (target: Target, via: string, by: string) => Promise<Pass>
}

/** `register_writes`: hand each browser a guest write came through to
 * `register`, which may be asked twice for one. */
export let registering = (
  register: (via: string) => Promise<unknown>,
): Handlers => ({
  register_writes: maintenance(async (event, tx) => {
    let [row] = await tx.get([event.entity.eid])
    let vias = new Set<string>()
    for (let name of ['created', 'updated']) {
      let stamp = row?.[name] as Comp | undefined
      if (typeof stamp?.via == 'string' && !stamp.by) vias.add(stamp.via)
    }
    for (let via of vias) await register(via)
  }),
})

export let attributionEffects = (at: Host): Handlers => {
  if (!at.meta) {
    if (
      !effectsIn(at.graph.vocab.docs).some((e) => e.name == 'register_writes')
    ) return {}
    return registering(async (via) => {
      if (at.app) await contributed(at.ledger, via, at.app)
    })
  }
  return {
    attribute_writes: async (event, tx, write, attempt) => {
      let [receipt] = await tx.get([event.entity.eid])
      // Each committed registration owes a run. An earlier run may finish
      // after a newer registration, so its completed mark cannot cancel
      // this run; the store pass itself is repeatable.
      if (!receipt) return
      let edge = receipt.edge as { from: string; to: string }
      let [browser] = await tx.get([edge.from])
      let by = (browser?.browser as Comp | undefined)?.by
      if (typeof by != 'string' || !by) return
      // A browser given a store of its own at the app (@yaks/visits/visits)
      // wrote its rows there, not in the app's: the store as a stranger is
      // served it, or the app it became, which is the only app it may be told
      // it holds.
      let visit = receipt.visit as Comp | undefined
      let adopted = typeof visit?.adopted == 'string' ? visit.adopted : null
      let found = await at.appAt(adopted ?? edge.to)
      if (found && typeof visit?.store == 'string' && !adopted) {
        found = {
          ...found,
          app: {
            ...found.app,
            store: visit.store,
            declaration: found.app.demo?.release ?? found.app.declaration,
          },
        }
      }
      if (found) {
        let result = await at.attribute(found, edge.from, by)
        if (result.filled) await attempt?.progressed()
        if (result.more) {
          throw Object.assign(
            new Error('guest attribution has another slice'),
            { retry: { after: 1 } },
          )
        }
      }
      await write([{ entity: receipt.entity, completed: {} }])
    },
  }
}
