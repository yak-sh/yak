import { caught } from '@yaks/client/caught'
import { filled, used } from '@yaks/fp/fills'

// Browsers report through their page tracker; terminal commands supply their
// host's durable tracker reporter at the same catch sites.
export type Reporter = (
  error: unknown,
  place: string,
  tags?: Record<string, string>,
) => void
let reporter: Reporter | undefined

export let onFailure = (next: Reporter): () => void => {
  let prior = reporter
  reporter = filled(next)
  return () => {
    reporter = prior
  }
}

export let failure = (
  error: unknown,
  place: string,
  tags?: Record<string, string>,
): void => {
  let report = used(reporter)
  if (!report) return caught(error, place, tags)
  if (tags) report(error, place, tags)
  else report(error, place)
}
