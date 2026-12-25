// The task-local carrier a server runtime gives the asker (./asker.ts),
// installed by importing this, once per runtime. A module of its own, so what
// reads the asker depends on this much and on no host (@yaks/fp/fills).
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Asker, installAsker } from './asker.ts'

let local = new AsyncLocalStorage<Asker | undefined>()
installAsker({
  get: () => local.getStore(),
  run: (asker, work) => local.run(asker, work),
})
