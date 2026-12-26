import { DurableObject } from 'cloudflare:workers'
import { beforeBackup } from '@yaks/directory/object-backup'
import type { Deferred } from '@yaks/workerd'
import { objectHosts } from '@yaks/directory/object-hosts'
import { filed, instrumented, made } from './object-runtime.ts'

// The Store, at every address the binding names — the directory at
// `yak/platform` and every app's own beside it (T-33815). It carries the
// DO's own name, so wrangler's migration list never moves (T-33807). Each
// object is wrapped for tracker reporting (defects.ts): what one throws
// past its own catch, and what it reports itself, is a defect we hear about.
export let storeWorker = (prepare = filed): Deferred => ({
  base: DurableObject,
  before: beforeBackup,
  methods: objectHosts.Store.methods,
  load: async () =>
    made(
      await instrumented(import('../graph.ts').then((m) => m.Store)),
      prepare,
    ),
})
