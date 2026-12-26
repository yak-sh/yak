import type { SourceEntry } from './types.ts'

/** Thrown by an entry's `open()` or its stream when the bytes it named are no
 * longer readable. The backup takes `entry` in its place, or nothing. */
export class Superseded extends Error {
  override name = 'Superseded'
  entry?: SourceEntry
  constructor(entry?: SourceEntry) {
    super('the entry was replaced or deleted before it was read')
    this.entry = entry
  }
}
