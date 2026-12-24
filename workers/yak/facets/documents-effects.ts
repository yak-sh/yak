// yaks.app's yak/documents effects: an upload read through the Worker's models
// (../documents.ts), from the app's upload door.
import { extracting } from '@yaks/documents/extracting'
import { rasterMetadata } from '@yaks/documents/pdf-metadata'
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
      pdfMetadata: store.env.RASTER && rasterMetadata(store.env.RASTER),
      uploadBlobs: storeUploads(store),
    },
  })
