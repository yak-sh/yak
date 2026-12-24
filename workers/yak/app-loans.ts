// What this Worker lends an app store's plugins beside the store itself, by
// plugin: the doors to its directory, its space's Operator, its uploads and its
// providers. Each is reached as it is first used, not as the store wakes.
import type { Lent as Directory } from '@yaks/directory/effects'
import type { Lent as Operator } from '@yaks/operator/effects'
import type { Lent as Platform } from '@yaks/platform/effects'
import type { Lent as Selling } from '@yaks/selling/effects'
import type { Lent as Speech } from '@yaks/speech/effects'
import type { Lent as Workflow } from '@yaks/workflow/effects'
import type { Stored } from './graph.ts'
import { noticing } from './notices.ts'

// The app this store serves live and its directory: none in a store holding no
// app, or one running a preview.
let live = (at: Stored) => {
  let { STORE } = at.env
  return STORE && at.app && !at.context ? { STORE, app: at.app } : null
}

let directory = (at: Stored): Directory => ({
  mourn: async (died) => {
    let on = live(at)
    if (!on) return
    let { mourned } = await import('./deaths.ts')
    await mourned({ ...at.env, STORE: on.STORE }, on.app, died)
  },
  withdraw: async () => {
    let on = live(at)
    if (!on) return
    let { withdrew } = await import('./withdrawn.ts')
    await withdrew(on, on.app)
  },
})

let operator = (at: Stored): Operator => ({
  updates: async () =>
    await (await import('./app-decisions.ts')).updating(at)(),
})

let platform = (at: Stored): Platform => ({ noticing: noticing(at) })

let selling = (at: Stored): Selling => ({
  shop: async () => {
    if (!at.app) return null
    if (!at.env.STORE) throw new Error('refund effect has no directory')
    let { directoryOf } = await import('./directory.ts')
    let found = await directoryOf(at.env.STORE).appAt(at.app)
    if (!found) throw new Error('refund effect lost its merchant app')
    let { shops } = await import('./payments.ts')
    return {
      shops: await shops(at.env),
      tags: { app: found.app.slug, space: found.space.eid },
    }
  },
})

let speech = (at: Stored): Speech => ({
  listen: async (asked) =>
    await (await import('./hearings.ts')).listening(at)(asked),
})

let workflow = (at: Stored): Workflow => ({
  deliver: async (review) =>
    await (await import('./app-operator.ts')).reviewHandoff(at)(review),
})

let loans: Record<string, (at: Stored) => object> = {
  '@yaks/directory': directory,
  '@yaks/operator': operator,
  '@yaks/platform': platform,
  '@yaks/selling': selling,
  '@yaks/speech': speech,
  '@yaks/workflow': workflow,
}

/** What `plugin` is lent in the app store `at`. */
export let loansOf = (plugin: string, at: Stored): object =>
  loans[plugin]?.(at) ?? {}
