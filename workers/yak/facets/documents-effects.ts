// yaks.app's yak/documents effects: an upload read through the Worker's models
// (../documents.ts), from the app's upload door.
import { extracting } from '@yaks/documents/extracting'
import type { Host } from '@yaks/host'
import type { Handlers } from '@yaks/effects'
import { converter } from '../documents.ts'
import type { Options } from './store.ts'
import { storeUploads } from './store-uploads.ts'

export let effects = (host: Host, { store }: Options): Handlers =>
  extracting(host, {
    store: {
      ...store,
      converter: converter(store),
      uploadBlobs: storeUploads(store),
    },
  })
