// What a host writes on the entry recording a reply, importable without the
// model (./mod.ts): a host that loads it lazily still marks its replies at once.
import { type CacheContext, prefixCacheMark, type Reply } from '@yaks/model'

/** Mark the reply with its IDs and cache expiry.
 * The CLI names no cache expiry. Use the request start plus the lifetime in
 * `provider{cache_retention}`, or leave the expiry unknown if none is recorded. */
export let mark = (
  reply: Reply & { claudeSession?: string },
  cache?: CacheContext,
): { claude: Record<string, unknown> } => ({
  claude: {
    response_id: reply.id,
    session_id: reply.claudeSession,
    ...prefixCacheMark(reply, cache),
  },
})
