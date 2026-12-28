/** The Operator panel's own graph, over the socket its ticket opens.
 * @module */
import { type Client, type ClientOpts, shared } from '@yaks/client'
import type { VocabDoc } from '@yaks/vocab'

/** The panel's one client for `url`, grown with the words each asker brings,
 * until `signal` aborts. A panel stands down once its ticket is spent, and a
 * browser never says that a handshake was refused for its credentials, so a
 * socket left open would try the spent ticket again for as long as its page
 * lives. */
export let panelGraph = (
  url: string,
  opts: ClientOpts,
  signal: AbortSignal,
): (words: VocabDoc[]) => Client => {
  let graph = (words: VocabDoc[]) => shared(url, words, opts)
  signal.addEventListener('abort', () => graph([]).close(), { once: true })
  return graph
}
