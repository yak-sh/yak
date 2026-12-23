// The tool list a client is holding, and what a tool result tells it about
// that list.
//
// The CLI calls `tools/list` once and caches the result (store.ts), because
// listing on every command would double the round trips this program exists to
// make cheap. That leaves one question, which the roster answers (@yaks/mcp
// `roster.ts`, T-34277): is the list I am holding still current? Two signals
// answer it and both arrive for free — a tool result carrying the server's
// roster notice, and an `about` result naming a version this cache is not
// stamped with. Nothing here asks the server on purpose: asking costs a round
// trip. The list is asked for again past the cache only once `about` has said
// the one held is not current, or the held schema refuses a command line
// (run.ts).
//
// The roster notice is also not part of the tool's own output. It is news
// about this program, so `saidBy` separates it from the result: the caller
// prints it on stderr and stdout stays exactly what was asked for.

import { valueIn } from '@yaks/tools/value'
import type { Roster } from './store.ts'

/** A tool result, as much of it as this client reads. */
export type Result = {
  content?: { type: string; text?: string }[]
  structuredContent?: unknown
  isError?: boolean
  _meta?: Record<string, unknown>
}

/** How @yaks/mcp's roster notice begins, which is how it is recognized. */
export let STALE = 'The tool list changed since you connected'

/** The tool's own output, and the roster notice the server added beside
 * it. */
export let saidBy = (out: Result): { text: string; stale?: string } => {
  let blocks = (out.content ?? []).map((c) => c.text ?? `[${c.type}]`)
  let stale = blocks.find((b) => b.startsWith(STALE)) ??
    beside(out)?.split('\n').find((b) => b.startsWith(STALE))
  return {
    text: blocks.flatMap((b) =>
      b == stale
        ? []
        : stale && b.endsWith('\n' + stale)
        ? [b.slice(0, -stale.length - 1)]
        : [b]
    ).join('\n'),
    ...(stale ? { stale } : {}),
  }
}

// An entity answer already holds all of its own words in the result bundles.
// `said` carries what the server added after answering, for clients that draw
// those bundles and otherwise discard the accompanying text blocks.
let beside = (out: Result): string | undefined => {
  let data = out.structuredContent as
    | { result?: unknown; said?: unknown }
    | undefined
  return !out.isError && Array.isArray(data?.result) &&
      typeof data.said == 'string'
    ? data.said
    : undefined
}

/** News carried beside the entity answer, with tool-list updates read separately. */
export let newsOf = (out: Result): string | undefined =>
  beside(out)?.split('\n').filter((line) => !line.startsWith(STALE)).join(
    '\n',
  ) ||
  undefined

/** The roster version an `about` result names (workers/yak `tools.ts`), off
 * the answer as data: its words are for a person. */
export let versionIn = (out: Result): string | undefined => {
  let result = (out.structuredContent as { result?: unknown } | undefined)
    ?.result
  let roster = Array.isArray(result) ? valueIn(result)?.roster : undefined
  let version = (roster as { version?: unknown } | undefined)?.version
  return typeof version == 'string' ? version : undefined
}

/**
 * The roster to keep after a result: the same one, or `null` — drop the cache
 * and call `tools/list` again. Only an `about` naming the version the list is
 * stamped with confirms it. A list nobody stamped may come from any release,
 * however long ago it was listed, so `about` drops it too; the caller lists
 * again at once and stamps that list with the version `about` named
 * (platform.ts `printed`).
 *
 * ```ts
 * let about = {
 *   structuredContent: {
 *     result: [{
 *       entity: { eid: '$said' },
 *       output: { value: { roster: { version: '1a2b3c4d' } } },
 *     }],
 *   },
 * }
 * rosterAfter({ tools: [], version: '1a2b3c4d' }, 'about', about)
 * // { tools: [], version: '1a2b3c4d' }
 * rosterAfter({ tools: [] }, 'about', about)
 * // null
 * ```
 */
export let rosterAfter = (
  roster: Roster,
  name: string,
  out: Result,
): Roster | null => {
  if (saidBy(out).stale) return null
  let seen = name == 'about' ? versionIn(out) : undefined
  return !seen || roster.version == seen ? roster : null
}
