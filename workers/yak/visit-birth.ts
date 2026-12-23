// The store doors the host lends to visitor copy and editor grants.
import type { App, Space } from '@yaks/platform/directory-types'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { born as birth } from '@yaks/platform/visit-birth'
import type { Visit } from '@yaks/platform/visits'
import { storeOf } from './speaks.ts'
import type { Env } from './env.ts'
import { COPY } from '@yaks/durable-object/relocate-paths'
import { cleared } from './sample.ts'
import { ledgerOf } from './visit.ts'
import { inFlight } from '@yaks/workerd/shared'

export let born = (
  env: Env,
  space: Space,
  app: App,
  via: string,
  by: string | null,
  now = new Date(),
): Promise<Visit> =>
  birth(
    {
      ledger: ledgerOf(env),
      inFlight,
      copy: async (from, to) => {
        let copy = await storeOf(env.STORE, from)(
          `${COPY}?to=${encodeURIComponent(to)}`,
          { method: 'POST' },
          KERNEL,
        )
        if (!copy.ok) throw new Error(`visit copy: ${await copy.text()}`)
        await copy.body?.cancel()
      },
      apply: (name, rows) =>
        metaOf(storeOf(env.STORE, name), KERNEL).apply(rows),
      clear: (store) => cleared(env, store),
    },
    space,
    app,
    via,
    by,
    now,
  )
