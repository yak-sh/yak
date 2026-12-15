import { caught } from '@yaks/client/caught'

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
  reporter = next
  return () => {
    reporter = prior
  }
}

export let failure = (
  error: unknown,
  place: string,
  tags?: Record<string, string>,
): void => {
  if (!reporter) return caught(error, place, tags)
  if (tags) reporter(error, place, tags)
  else reporter(error, place)
}
