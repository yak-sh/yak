import { compose } from '@yaks/workerd/compose'
import { restoreHold } from '@yaks/directory/object-backup'
import { storeWorker } from './facets/store-worker.ts'

export let { Store } = compose({ plugins: ['Store'] }, {
  Store: { classes: { Store: storeWorker() }, hold: restoreHold },
}).classes
