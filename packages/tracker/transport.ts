/** Expo's iOS fetch rejected on a dropped connection, and the shell caught
 * it. `fetch failed` alone also covers TLS errors; an uncaught exception is
 * still a break even if a disconnect triggered it. */
export let iosFetchLost = (message: unknown, mechanism: unknown): boolean =>
  mechanism === 'catch' &&
  message === 'fetch failed: The network connection was lost.'
