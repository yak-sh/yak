/** Classifies temporary transport failures from Git's stderr. @module */

/** A transport/server error, not an authentication or ref refusal. This
 * says nothing about whether a push reached the remote. A transfer given up
 * as stalled counts: by curl's low-speed limit (`operation too slow`), or by a
 * git wrapper that limits opening the connection (`gave up after 10 s, stalled
 * in the TLS handshake`), as the box's does. */
export let unavailable = (said: string): boolean =>
  /(error|HTTP)[: ]+5\d\d\b|internal server error|bad gateway|service unavailable|gateway time-?out|the remote end hung up|early eof|connection (reset|timed out|refused)|RPC failed|could not resolve (host|proxy)|failed to connect|could not connect to server|operation too slow|gave up after \d+ s, stalled/i
    .test(said)
