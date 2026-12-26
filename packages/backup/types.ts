// Portable contracts for sources, exact destination versions and independent anchors.

import type { Clock } from '@yaks/fp'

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
export type Options = {
  clock?: Partial<Clock>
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
  entries: AsyncIterable<RestoredEntry>
}
