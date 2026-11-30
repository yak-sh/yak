// Optional modules resolve beside the app client, including named clients and
// previews. In a checkout the same addresses point to the source modules.
export let CLIENT_MODULES = {
  schema: '_client-schema.js',
  vault: '_client-vault.js',
  blobs: '_client-blobs.js',
  review: '_client-review.js',
} as const
