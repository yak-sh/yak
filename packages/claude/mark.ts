// What a host writes on the entry recording a reply, importable without the
// model (./mod.ts): a host that loads it lazily still marks its replies at once.
import { type CacheContext, prefixCacheMark, type Reply } from '@yaks/model'

export type ClaudeReply = Reply & {
  claudeSession?: string
  /** Model IDs observed in CLI frames when the reply still names an alias. */
  modelEvidence?: { start?: string; assistant?: string; result?: string[] }
}

/** Mark the reply with its IDs, any unresolved alias evidence and cache expiry.
 * The CLI names no cache expiry. Use the request start plus the lifetime in
 * `provider{cache_retention}`, or leave the expiry unknown if none is recorded. */
export let mark = (
  reply: ClaudeReply,
  cache?: CacheContext,
): { claude: Record<string, unknown> } => ({
  claude: {
    response_id: reply.id,
    session_id: reply.claudeSession,
    ...reply.modelEvidence ? { model_evidence: reply.modelEvidence } : {},
    ...prefixCacheMark(reply, cache),
  },
})
