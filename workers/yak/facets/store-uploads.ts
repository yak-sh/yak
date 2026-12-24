// An app store's upload door bytes, found by the app the store is bound to.
import { directoryOf } from '../directory.ts'
import { uploadBlobs } from '../uploads.ts'
import type { Stored } from '../graph.ts'

export let storeUploads = ({ env, app }: Stored) => async () => {
  let { STORE, BLOBS } = env
  let found = STORE && app && await directoryOf(STORE).appAt(app)
  if (!found || !BLOBS) {
    throw new Error('This store has no bound app storage')
  }
  return uploadBlobs(BLOBS, found.space, found.app)
}
