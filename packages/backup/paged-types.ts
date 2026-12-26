import type { SourceEntry } from './types.ts'

/** Small, private durable pages; no recovery data is read from this store. */
export type Checkpoints = {
  get<T>(name: string): Promise<T | undefined>
  put<T>(name: string, value: T): Promise<void>
}

export type PagedSource = {
  id: string
  compatibility: string
  /** An empty page is valid. An omitted next cursor ends this source. */
  page(cursor: string | undefined, work: Checkpoints): Promise<{
    entries: SourceEntry[]
    next?: string
  }>
}
