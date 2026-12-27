// What the Operator's object lends its store's vectors
// (@yaks/operator/operator-durable `Vectors`): the embedder every store's
// vectors are made by (embedding.ts), over the object's `AI` binding held to
// its space's budget, as an app's store lends its own (graph.ts `#embedder`).
// Its recall then ranks what the person said and kept by meaning
// (@yaks/operator/operator-listening `before`).
//
// A store uses the space it keeps, or learns it from its sessions
// (operator-root.ts `spaceOf`). Its texts stay owed until that space is known.
import type { Embedder } from '@yaks/embedding'
import { once } from '@yaks/fp'
import type { Env } from './env.ts'
import { SPACE } from './embedding-model.ts'
import { spaceOf } from '@yaks/operator/operator-root'
import type { Vectors } from '@yaks/operator/operator-durable'
import type { OperatorStore } from '@yaks/operator/operator-store'
import { caught } from '@yaks/workerd/defects'

export let operatorVectors = (
  env: Env,
  o: {
    space: () => Pick<OperatorStore, 'g' | 'marks'>
    arm: Vectors['arm']
    hold?: Vectors['hold']
    /** called once the space is known and an embedder can be lent */
    ready?: () => void
  },
): Vectors => {
  let made: Embedder | null = null
  // The lookup in flight, and whether a write asked during it: one made
  // before its first session was written answers no space, and is asked again.
  let asking: Promise<void> | null = null
  let again = false
  let lend = (eid: string): Embedder => {
    let wired = once(async () => {
      let [{ embedder }, { withheld }, { embeddings }] = await Promise.all([
        import('./embedding.ts'),
        import('@yaks/billing/withheld'),
        import('./metered.ts'),
      ])
      let model = embedder({
        ...env,
        AI: withheld(
          embeddings(env, async (dir) => await dir.at(eid) ?? null),
          env.CLOCK?.now,
        ),
      })
      if (!model) throw new Error('Operator embedder is unavailable')
      return model
    })
    return { model: SPACE, embed: async (text) => (await wired()).embed(text) }
  }
  let model = (): Embedder | null => {
    if (made || !env.AI) return made
    let at = spaceOf(o.space())
    if (typeof at == 'string') return made = lend(at)
    if (asking) {
      again = true
      return null
    }
    asking = at.then((eid) => {
      if (!eid || made) return
      made = lend(eid)
      if (made) o.ready?.()
    }).catch((e) => caught(e, { request: 'operator embedding space' }))
      .finally(() => {
        asking = null
        if (!made && again) {
          again = false
          model()
        }
      })
    return null
  }
  return {
    model,
    clock: env.CLOCK,
    arm: o.arm,
    hold: o.hold,
  }
}
