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
  let page = Reflect.get(globalThis, Symbol.for('yaks.report-caught')) as
    | Reporter
    | undefined
  if (reporter) {
    if (tags) reporter(error, place, tags)
    else reporter(error, place)
  } else if (page) page(error, place, tags)
  else {
    let said = error instanceof Error ? error.message : String(error)
    console.error(`${place}: ${said}`, error)
  }
}
