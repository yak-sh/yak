// What Expo's iOS fetch says when no answer came: the connection dropped, or
// the request timed out, as one left open while iOS suspended the app does when
// it wakes. A Worker that hangs reports its own timeout (@yaks/workerd/waits).
let LOST = new Set([
  'fetch failed: The network connection was lost.',
  'fetch failed: The request timed out.',
])

/** Expo's iOS fetch rejected with no answer, and the shell caught it.
 * `fetch failed` alone also covers TLS errors; an uncaught exception is
 * still a break even if a disconnect triggered it. */
export let iosFetchLost = (message: unknown, mechanism: unknown): boolean =>
  mechanism === 'catch' && LOST.has(message as string)
