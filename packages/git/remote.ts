/** Classifies temporary transport failures from Git's stderr. @module */

/** A transport/server error, not an authentication or ref refusal. This
 * says nothing about whether a push reached the remote. */
export let unavailable = (said: string): boolean =>
  /(error|HTTP)[: ]+5\d\d\b|internal server error|bad gateway|service unavailable|gateway time-?out|the remote end hung up|early eof|connection (reset|timed out|refused)|RPC failed|could not resolve (host|proxy)|failed to connect|could not connect to server/i
    .test(said)
