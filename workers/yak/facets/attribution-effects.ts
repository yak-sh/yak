// Lend the directory and app store doors to the guest attribution effects.
import type { Handlers } from '@yaks/effects'
import { attributionEffects } from '@yaks/platform/attribution-effects'
import { KERNEL } from '@yaks/platform/meta'
import type { Options } from './store.ts'
import { ledgerOf } from '../visit.ts'

export let effects = (_host: unknown, { store: at }: Options): Handlers => {
  let { STORE } = at.env
  if (!STORE) return {}
  return attributionEffects({
    graph: at.graph,
    meta: at.meta,
    app: at.app,
    ledger: ledgerOf({ STORE }),
    appAt: async (eid) => {
      let { directoryOf } = await import('../directory.ts')
      return directoryOf(STORE).appAt(eid)
    },
    attribute: async ({ space, app }, via, by) => {
      let { appStore } = await import('../directory.ts')
      return appStore(STORE, space, app, at.env).consume(
        '/attribute',
        async (r) => {
          if (!r.ok) {
            throw Object.assign(
              new Error(`guest attribution answered ${r.status}`),
              r.status >= 500 || r.status == 409
                ? { retry: { after: 1000 } }
                : {},
            )
          }
          return await r.json() as { filled: number; more: boolean }
        },
        { method: 'POST', body: JSON.stringify({ via, by }) },
        KERNEL,
      )
    },
  })
}
