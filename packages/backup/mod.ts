// Portable backup and restore using binary age objects and exact destination versions.
export { backup, RUN_MS } from './backup.ts'
export { Superseded } from './superseded.ts'
export { restore } from './restore.ts'
export { CIPHERTEXT_BYTES, PART_BYTES } from './objects.ts'
export type {
  Anchor,
  Bytes,
  Compression,
  Cut,
  Destination,
  Inventory,
  Json,
  Options,
  Payload,
  Restored,
  RestoredEntry,
  Reuse,
  Root,
  Source,
  SourceEntry,
} from './types.ts'
export {
  type Attempt,
  type Candidate,
  recover,
  type Recovery,
} from './recovery.ts'
