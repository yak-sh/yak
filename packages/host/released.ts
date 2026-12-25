// Each release a host deferred, last first, every one run though an earlier
// throws; one failure is thrown as itself, several together. Safari lacks
// AsyncDisposableStack, and a host is shipped to browsers.
export let released = async (releases: (() => void | Promise<void>)[]) => {
  let failed: unknown[] = []
  for (let release of releases.toReversed()) {
    try {
      await release()
    } catch (e) {
      failed.push(e)
    }
  }
  if (failed.length == 1) throw failed[0]
  if (failed.length) throw new AggregateError(failed, 'releases failed')
}
