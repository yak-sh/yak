import { EDIT_CLIENT } from './edit-client-path.ts'
import { UPLOAD_CLIENT } from '@yaks/platform/upload-client-path'

// Optional modules resolve beside the app client, including named clients and
// previews. In a checkout the same addresses point to the source modules.
export let CLIENT_MODULES = {
  replica: '_client-replica.js',
  schema: '_client-schema.js',
  vault: '_client-vault.js',
  blobs: '_client-blobs.js',
  review: '_client-review.js',
  modal: '_client-modal.js',
  error: '_client-error.js',
} as const

/** Compatibility entries share the same code as the app's bound client.
 * The build leaves these imports relative to the app's own `api/` directory. */
export let CLIENT_IMPORTS: Record<string, string[]> = {
  [EDIT_CLIENT]: ['./' + CLIENT_MODULES.replica],
  [UPLOAD_CLIENT]: [
    './' + CLIENT_MODULES.replica,
    './' + CLIENT_MODULES.blobs,
  ],
}
