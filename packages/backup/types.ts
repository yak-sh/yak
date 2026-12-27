// Portable contracts for sources, exact destination versions and independent anchors.

import type { Clock } from '@yaks/fp'
import type { Exclusions } from './exclusions.ts'

export type Json = null | boolean | number | string | Json[] | {
  [key: string]: Json
}
export type Compression = 'none' | 'gzip'
export type Bytes = ReadableStream<Uint8Array>

export type SourceEntry = {
  name: string
  revision?: string
  compression?: Compression
  count?: number
  metadata?: Json
  open(): Bytes | Promise<Bytes>
  /** For a live source that can take a fresh cut on a cache miss: the
   * revision of the stream actually read to completion, if proven. */
  copiedRevision?(): string | undefined
  /** Recognize a source-local failure that can be recorded without the entry. */
  unavailable?(error: unknown): string | undefined
}
export type Source = {
  id: string
  compatibility: string
  entries: AsyncIterable<SourceEntry>
}
export type Destination = {
  /** Throws @yaks/outside's `CallFailed` where the upload may or may not have
   * committed: the writer uploads again under another name. */
  put(name: string, body: Uint8Array, expiresAt: string): Promise<string>
  get(name: string, version: string): Promise<Uint8Array>
}
export type Root = { name: string; version: string; digest: string }
export type Anchor = {
  record(root: Root): Promise<void>
  read(): Promise<Root | undefined>
}

export type Tree = Root & { height: number }
export type Payload = { tree: Tree | null; bytes: number; expiresAt: string }
/** A private, trusted index scoped to one destination. Not needed for restore. */
export type Reuse = {
  get(key: string): Promise<Payload | undefined>
  put(key: string, payload: Payload): Promise<void>
}
/** Where a backup stands among its source's erasures. Read it before the first
 * entry. `through` is the last sequence number that, with every one before it,
 * was both sent and finished: nothing it names can be in the backup. `at` is
 * when it was read, in epoch milliseconds. */
export type Cut = { ledger: string; through: number; at: number }
export type Options = {
  clock?: Partial<Clock>
  /** For a source that records erasures: a restore then requires every
   * exclusion after this cut. */
  cut?: Cut
  expiresAt: string
  retainUntil?: string
  reuse?: Reuse
}
export type Inventory = {
  format: 2
  source: string
  compatibility: string
  createdAt: string
  expiresAt: string
  entries: number
  bytes: number
  cut?: Cut
  /** The source commit of the code that wrote the data, where the host knows
   * it: what a restore deploys. */
  commit?: string
  /** How many entries could not be copied. The entry named `backup/missing`
   * lists each with its reason; an earlier backup may still hold it. */
  missing?: number
}
export type RestoredEntry = {
  name: string
  bytes: number
  count: number
  metadata?: Json
  body: Bytes
}
export type Restored = {
  inventory: Inventory
  /** What was erased since the cut, which the caller must leave out. */
  exclusions?: Exclusions
  entries: AsyncIterable<RestoredEntry>
}
