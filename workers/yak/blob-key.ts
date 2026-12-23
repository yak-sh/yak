import { sha256 } from '@yaks/graph/sha256'
export { shaOf } from '@yaks/platform/upload-address'
export { blobPrefix, receiptPrefix } from '@yaks/platform/blob-prefix'

/** Each immutable blob prefix owns its multipart ledger. A visitor's store
 * has a prefix of its own even while it is served under the source app's eid;
 * adopting that store keeps the prefix and resumes the same uploads. Legacy
 * `.uploads/<app eid>/` ledgers are retained because their owners were mixed. */
export let uploadPrefix = (prefix: string) =>
  `.uploads/by-prefix/${sha256(prefix)}/`
