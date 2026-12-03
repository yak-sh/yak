import { compose } from '@yaks/workerd/compose'
import { storeWorker } from './facets/store-worker.ts'

export let { Store } = compose({ plugins: ['Store'] }, {
  Store: { classes: { Store: storeWorker() } },
}).classes
