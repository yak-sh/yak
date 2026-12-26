// An app's texts (@yaks/phone/app-texts) and its `./api/line` door
// (@yaks/serving/app-line), over this Worker's directory, stores and budget.
import { charged, costOf, unpaid } from '@yaks/billing/text-spend'
import type { Arrival, Sender } from '@yaks/phone'
import {
  appArrived as arrive,
  appTexter as texter,
} from '@yaks/phone/app-texts'
import { pooled } from '@yaks/phone/pool'
import type { App, Space } from '@yaks/platform/directory-types'
import { paid } from '@yaks/platform/plans'
import { lineAnswering } from '@yaks/serving/app-line'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { appStore, directoryOf, stamp } from './directory.ts'
import type { Env } from './env.ts'
import { countedTexts } from './meter.ts'
import { ledger } from './model-spend.ts'

let lines = () => import('./operator-line.ts')

/** The texter an app's store sends through, counted against the space it
 * stands in. `space` and `app` are eids. */
export let appTexter = (
  env: Env,
  number: () => string | null,
  space: () => string | null,
  app: () => string | null,
): Sender =>
  texter(number, async () => {
    let dir = directoryOf(env.STORE)
    let at = await dir.at(space() ?? '')
    if (!at) throw new Error('this store cannot name its space')
    return {
      paid: paid(at.tier),
      pooled: (to) =>
        pooled(
          {
            pool: dir.pool,
            pairs: dir.pairs,
            pair: (pool_pair) =>
              stamp(env, {
                entities: [{ entity: { eid: '$pair' }, pool_pair }],
              }),
          },
          app() ?? '',
          to,
        ),
      agreed: async (to) => {
        let person = await dir.phoned(to)
        return person ? (await dir.texting(person))?.number : undefined
      },
      lineFor: async (from, via) => (await lines()).lineFor(env, at, from, via),
      charged: (phone) => charged(ledger(env), at, phone),
      unpaid,
      counted: (text) => countedTexts(env, at, costOf(text)),
    }
  })

export let lineAnswer = lineAnswering<Env>(lines)

/** A text that arrived at an app's number; `sender` is a connected line's
 * scoped sender. */
export let appArrived = (
  env: Env,
  to: { space: Space; app: App },
  arrival: Arrival,
  sender?: string,
  answered = true,
) => {
  let graph = metaOf(appStore(env.STORE, to.space, to.app, env), KERNEL)
  return arrive(
    {
      graph: {
        query: (query) => graph.query(query, { trusted: true }),
        apply: (bundles) => graph.apply(bundles, KERNEL),
      },
      name: to.space.title || to.space.slug,
      repliesOf: async (number) => (await lines()).repliesOf(env, number),
      signup: async (arrival) =>
        (await import('./operator-signup.ts'))
          .signupArrived(env, to.space, arrival, sender),
    },
    arrival,
    answered,
  )
}
