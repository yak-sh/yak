// The tools about sessions in general, which any host can offer an agent: they
// read and write the graph alone. The package's other tools work a machine's
// files and processes, or speak for a harness's own session.
//
// `session_new` is not among them: the session it opens names no parent and
// nobody it is for, so on a host many people share, each of them could read it.
// Such a host starts sessions with `spawn`, `fork`, `conversation_start` and
// `session_spawn` under a chat, which say whose each one is.

/** What a host's calls can do, as data. */
export type Serving = {
  /** false where a call can't hold its request open, so none waits */
  holds?: boolean
  /** false where its people are never shown dollars */
  dollars?: boolean
}

/**
 * The names of the general tools a host offers, given what its calls can do.
 *
 * ```ts
 * import { general } from '@yaks/session/general'
 * import { equal } from '@yaks/testing'
 *
 * equal(general().includes('session_wait'), true)
 * equal(general({ holds: false, dollars: false }), [
 *   'session_list',
 *   'session_peek',
 *   'claim_take',
 *   'claim_release',
 * ])
 * ```
 */
export let general = (
  { holds = true, dollars = true }: Serving = {},
): string[] => [
  'session_list',
  'session_peek',
  ...holds ? ['session_wait'] : [],
  ...dollars ? ['session_alert'] : [],
  'claim_take',
  'claim_release',
]
