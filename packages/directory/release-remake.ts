// The row that asks for a release to be made again: compiled as itself by the
// toolkit serving now (@yaks/release/remake makes it).
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

/** A release to make again (`release_remake`): an app, the release it serves,
 * the fence the last run took, and whether its uploaded worker is gone. */
export type Remake = {
  app: string
  source: string
  fence?: string | null
  lost?: boolean | null
}

/** One row per release, named for it. */
export let remakeEid = (job: Remake): string =>
  derivedEid(`remake ${job.source}`)

/** The row that asks at `at` for a release to be made again. */
export let remakeRow = (job: Remake, at: string): Bundle => ({
  entity: { eid: remakeEid(job) },
  wake: {
    at,
    note: 'Compile this release again with the toolkit serving it now',
  },
  sweep: { kind: 'remake' },
  release_remake: job,
})
