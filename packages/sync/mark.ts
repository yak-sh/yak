// Three marks this package puts on bundles while they pass through `apply()`.
// Neither is ever stored: they exist only to carry a decision from one phase of
// the write to a later one. Both names begin with `$`, which is what keeps them
// out of admission's property checks and out of every storage adapter's write
// path.
//
//   $sent   added to each bundle the caller passed in, before the patches went
//           in, carrying a copy of that entity as it then stood. Its presence
//           means a caller wrote this bundle — the stamps and the cascade
//           deletions that later phases add have no such mark — and its
//           contents are what to patch back if the server refuses the write.
//
//   $ruled  added to each bundle a rule of the write added (@yaks/graph's
//           rules phase), carrying a copy of that entity as it stood before
//           the write. A page runs some rules itself to show their result at
//           once (@yaks/client); the server runs them too, and its answer is
//           the truth, so what the page's rules added is put back before the
//           answer lands, and when the server refuses.
//
//   $echo   added to every list of bundles that came from the server: the
//           response to a POST, and a push over the socket. The outbound hook
//           skips any bundle carrying it, which is how a client can apply what
//           it just received without sending it straight back.

import type { Bundle, Graph, Plugin } from '@yaks/graph'

/** The mark on a bundle a caller sent, carrying the entity as it then stood. */
export let SENT = '$sent'

/** The mark on a bundle a rule of the write added, carrying the entity as it
 * stood before the write. */
export let RULED = '$ruled'

/** The mark on a batch that arrived from the server and must not go back. */
export let ECHO = '$echo'

// A write waiting for its HTTP answer. Local bookkeeping only; outward()
// never sends it and clean() never returns it.
export let ACK = '$ack'

/** Mark a bundle as the caller's, with a copy of the entity it patches
 * (`null` when there was no such entity yet). */
export let asking = (b: Bundle, was: Bundle | null): Bundle => ({
  ...b,
  [SENT]: { before: was },
})

/** Mark a bundle as a rule's, with a copy of the entity before the write
 * (`null` when there was no such entity yet). */
export let ruling = (b: Bundle, was: Bundle | null): Bundle => ({
  ...b,
  [RULED]: { before: was },
})

/** Whether a caller passed this bundle in — as opposed to a later phase
 * adding it. */
export let asked = (b: Bundle): boolean => b[SENT] !== undefined

/** Whether a rule of the write added this bundle. */
export let ruled = (b: Bundle): boolean => b[RULED] !== undefined

/** The entity as it stood before this write: the bundle for it, `null` if it
 * did not exist, `undefined` if neither a caller nor a rule wrote this
 * bundle. */
export let before = (b: Bundle): Bundle | null | undefined =>
  ((b[SENT] ?? b[RULED]) as { before: Bundle | null } | undefined)?.before

/** The plugin a graph registers to accept these two marks when it carries no
 * sync plugin of its own — a replica that only lands what a server sent
 * (`land`, `snapshot`) and never posts anything back. `apply()` refuses a `$`
 * key no plugin declared, and these are ours; it declares them and does nothing
 * else. */
export let marks: Plugin = {
  name: '@yaks/sync/marks',
  requests: [SENT, ECHO],
}

/** Mark bundles as the server's, so the outbound hook lets them pass. */
export let echo = (bundles: Bundle[]): Bundle[] =>
  bundles.map((b) => ({ ...b, [ECHO]: true }))

/** Whether a bundle came from the server. */
export let echoed = (b: Bundle): boolean => b[ECHO] === true

/** What the server sent, applied to this replica: marked as an echo so it never
 * goes back, trusted since the server admitted it already, unstamped since its
 * stamps are the server's, and as a replica so a component this copy was not
 * loaded with is left out rather than refused. */
export let replicate = (
  graph: Graph,
  bundles: Bundle[],
): Bundle[] | Promise<Bundle[]> =>
  graph.apply(echo(bundles), { trusted: true, replica: true, stamp: false })

/** A bundle with the marks removed: what a caller gets back from `apply()`,
 * which is their data and not this package's bookkeeping. */
export let clean = (b: Bundle): Bundle => {
  if (
    b[SENT] === undefined && b[ECHO] === undefined && b[ACK] === undefined &&
    !ruled(b)
  ) return b
  let out: Bundle = { entity: b.entity }
  for (let k in b) {
    if (k != SENT && k != ECHO && k != RULED && k != ACK) out[k] = b[k]
  }
  return out
}
