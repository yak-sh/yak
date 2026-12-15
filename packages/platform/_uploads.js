import { withUploads } from './_client-blobs.js'
import { uploadReplica } from './_client-replica.js'
export {
  unsent,
  uploadedBytes,
  uploadProgress,
  uploadQueue,
  uploadWords,
} from './_client-blobs.js'
export let uploads = withUploads(uploadReplica)
