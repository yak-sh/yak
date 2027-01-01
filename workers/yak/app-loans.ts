// What this Worker lends an app store's plugins beside the store itself, by
// plugin: the doors to its directory, its space's Operator, its uploads and its
// providers. Each is reached as it is first used, not as the store wakes.
import type { Lent as Directory } from '@yaks/directory/effects'
import type { Lent as Documents } from '@yaks/documents/effects'
import { rasterMetadata } from '@yaks/documents/pdf-metadata'
import type { Lent as Operator } from '@yaks/operator/effects'
import type { Lent as Platform } from '@yaks/platform/effects'
import type { Lent as Selling } from '@yaks/selling/effects'
import type { Lent as Speech } from '@yaks/speech/effects'
import type { Lent as Workflow } from '@yaks/workflow/effects'
import type { Env } from './env.ts'
import type { Stored } from './facets/store.ts'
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

// An upload is read through the Worker's models, metered to the app's space,
// from the bytes the app's upload door keeps.
let documents = (at: Stored): Documents => ({
  converter: async (file) =>
    await (await import('./documents.ts')).converter(at)(file),
  pdfMetadata: at.env.RASTER && rasterMetadata(at.env.RASTER),
  uploads: async () => {
    let { STORE, BLOBS } = at.env
    let { directoryOf } = await import('./directory.ts')
    let found = STORE && at.app && await directoryOf(STORE).appAt(at.app)
    if (!found || !BLOBS) {
      throw new Error('This store has no bound app storage')
    }
    let { uploadBlobs } = await import('@yaks/serving/app-uploads')
    return uploadBlobs(BLOBS, found.space, found.app)
  },
})

let operator = (at: Stored): Operator => ({
  updates: async () =>
    await (await import('./app-operator-host.ts')).updating(at)(),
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
  listen: async (asked) => {
    let { STORE, BLOBS } = at.env
    if (!STORE || !BLOBS || !at.app) throw new Error('Hearing has no storage')
    let [{ listening }, { speechHost }] = await Promise.all([
      import('@yaks/serving/app-hearing'),
      import('./speech.ts'),
    ])
    return await listening(speechHost, {
      // Its bindings are all optional; the two it can't do without are here.
      env: at.env as Env,
      app: at.app,
      context: at.context,
    })(asked)
  },
})

let workflow = (at: Stored): Workflow => ({
  // A step's author at the standing they hold now, through the app's own door.
  as: async (author) => {
    let { STORE } = at.env
    if (!STORE || !at.app) return null
    let env = at.env as Env
    let [
      { appRoleFor, appStore, directoryOf },
      { authorAt },
      { admin },
    ] = await Promise.all([
      import('./directory.ts'),
      import('@yaks/operator/step-author'),
      import('@yaks/identity/admission'),
    ])
    let dir = directoryOf(STORE)
    let found = at.context ?? await dir.appAt(at.app)
    if (!found) return null
    let { space, app } = found
    return await authorAt(author, app.eid, {
      person: async (eid) => (await dir.authors([eid])).get(eid) ?? eid,
      standing: (person) => appRoleFor(env, dir, space, app, person),
      admin: (person) => admin({ dir, person }),
      door: () => appStore(STORE, space, app, env),
      graph: at.graph,
    })
  },
  deliver: async (review) =>
    await (await import('./app-operator-host.ts')).reviewHandoff(at)(review),
})

let loans: Record<string, (at: Stored) => object> = {
  '@yaks/directory': directory,
  '@yaks/documents': documents,
  '@yaks/operator': operator,
  '@yaks/platform': platform,
  '@yaks/selling': selling,
  '@yaks/speech': speech,
  '@yaks/workflow': workflow,
}

/** What `plugin` is lent in the app store `at`. */
export let loansOf = (plugin: string, at: Stored): object =>
  loans[plugin]?.(at) ?? {}
