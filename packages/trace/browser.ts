/** Correlate browser reports with the edge request without carrying its URL. */
export let RAY_TIMING = 'yak-ray'
export let SOCKET_ATTEMPT = 'yak_socket'

/** The fetch wrapper leaves a socket's diagnostic request to its caller. */
export let REACHABILITY_PROBE = Symbol.for('yaks.reachability-probe')

export let browserRequestId = (id: string | null): string | undefined =>
  id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
    ? id
    : undefined

export let socketAttempt = (url: URL): string | undefined =>
  browserRequestId(url.searchParams.get(SOCKET_ATTEMPT))

export let rayOf = (value: unknown): string | undefined =>
  typeof value == 'string' && /^[0-9a-f]{16}(?:-[A-Z]{3})?$/i.test(value)
    ? value
    : undefined

/** Make the edge request ID visible to Navigation Timing for document loads. */
export let rayTiming = (request: Request): string | undefined => {
  let ray = rayOf(request.headers.get('cf-ray'))
  return ray && `${RAY_TIMING};desc="${ray}"`
}

export let navigationRay = (
  timing: readonly PerformanceServerTiming[] | undefined,
): string | undefined =>
  rayOf(timing?.findLast(({ name }) => name == RAY_TIMING)?.description)
