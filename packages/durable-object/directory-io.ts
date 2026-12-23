// Runtime capabilities used while batching, timing and reporting copy operations.
export type Timed = <T>(
  name: string,
  run: () => Promise<T>,
  what?: string,
) => Promise<T>
export type DirectoryIO = {
  invocationKey: () => object | undefined
  background: (work: Promise<void>) => void
  apart: <T>(work: () => T) => T
  elapsed: Timed
  spanned: Timed
  waiting: Timed
  defect: (
    error: unknown,
    tags: { request: string },
    details?: { level: 'warning' },
  ) => void
  turn: () => Promise<void>
}
