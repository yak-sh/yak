// What a batch means about a transcript, and who is writing it: the graph
// plugins exported as `@yaks/session/graph` — entry sequencing, the reference
// checks a fork and a `using` must pass, the lease on any entity, and the
// conflict row written when two sessions want the same thing — and
// `authenticate`, which every door over the graph asks who a request is from.
//
// A client names which run it speaks for, in the `x-via` request header — the
// fleet's own header name, naming the instrument behind a write rather than a
// credential — and it is resolved the way every other id a caller types is
// resolved (./who.ts): an eid, a human-readable id, a name, or the harness's
// own id for the transcript. What it names is a lease and an attribution, never
// an authorization: a server that gates access checks a key and lets this
// identify the run alongside it. A command line asks the same question about
// the session it speaks for (@yaks/cli `signer`), which is why this is part of
// what a write means rather than one of the routes.
//
// A harness's tool call may also be one the hook door was told about: an MCP
// call carries the harness's id for the call in its `_meta`, and the run the
// hook paired with that id is the one speaking (./announce.ts). That says more
// than `x-via` can, since one harness connection carries a session and every
// subagent, so it wins where it was said; a call whose hook is late or never
// comes is still its connection's session (./hooks.ts `connection`). Codex
// sends the calling thread's own id in `_meta.threadId`, independently of its
// connection and of `_meta.sessionId`, which may name a different thread.
//
// A request that names nothing, or names a run this graph has never heard of,
// is left to the host's own fallback — the composer attributes those to the
// process itself (@yaks/cli `writer`), so a write is attributed either way.

import type { Authenticate } from '@yaks/api'
import { VIA } from '@yaks/api/actor'
import type { Actor, Bundle, Graph, Plugin } from '@yaks/graph'
import { announced, callIn } from './announce.ts'
import { type Door, reply as owed } from './bus.ts'
import { sessions } from './plugin.ts'
import { sessionFor, speaking } from './who.ts'

export { callIn } from './announce.ts'

/** Transcripts, leases and the audit of a bounced claim. */
export let plugins = (): Plugin[] => [sessions()]

/** What a direct tool call owes the session speaking through it. */
export let reply = (host: Door) => (call: Bundle): Promise<Bundle[]> =>
  owed(host, call)

export { VIA }

/** What `authenticate` is given: the graph, once it is open. */
export type Host = { graph: Graph }

// Codex sends its rollout's id, not a graph address. Do not use `sessionId`:
// a subagent shares that id with its root thread.
let threadIn = (message: unknown): string | undefined => {
  let call = message as {
    method?: unknown
    params?: { _meta?: { threadId?: unknown } }
  } | null
  if (call?.method != 'tools/call') return
  let id = call.params?._meta?.threadId
  return typeof id == 'string' && id ? id : undefined
}

/** Attribute a request to its announced call or known Codex thread, else
 * to the run named in `x-via`. The host handles access separately. */
export let authenticate =
  (host: Host): Authenticate =>
  async (request: Request, message?: unknown): Promise<Actor | null> => {
    let call = callIn(message)
    let heard = call ? await announced(host.graph, call) : undefined
    let thread = heard ? undefined : threadIn(message)
    let s = thread
      ? await sessionFor(host.graph, { id: thread }, ['session.id'])
      : undefined
    let via = heard ?? request.headers.get(VIA)
    if (!s && via) s = await sessionFor(host.graph, via, ['session.id'])
    return s ? await speaking(host.graph, s) : null
  }
