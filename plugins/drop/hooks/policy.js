// What the drop mod decides, apart from the engine that asks: when a session's
// context is due to be dropped, and what is left of its messages once the
// calls yak archived leave with their results. Plain data in and out, so a
// test reads it without Claude Code (./policy_test.ts).

/** How long past the prompt cache's expiry a drop waits: the minute a native
 * runner gives provider clocks (@yaks/session `pastCache`). */
export let GRACE = 60_000

/**
 * Whether a session is due to drop: its prompt cache, which it had, has
 * expired a minute since, and no drop has answered this expiry yet (`done`).
 * A cache never written is not cold: nothing says there was one.
 *
 * @param {{ isWarm: boolean, expiresAt?: number } | undefined} cache
 * @param {number} now
 * @param {number | undefined} done
 */
export let due = (cache, now, done) =>
  !!cache && cache.expiresAt != null && !cache.isWarm &&
  now >= cache.expiresAt + GRACE && cache.expiresAt !== done

/**
 * The messages that stay once each archived call leaves with its result: a
 * message that held nothing else goes; one that held more is rebuilt without
 * them, and loses its engine handle with them; the rest stay as they are.
 * Answers the very list it was given when nothing leaves.
 *
 * @template {{ text: string, toolUses: { tool_use_id: string }[],
 *   toolResults?: { tool_use_id: string }[], handle?: string }} M
 * @param {readonly M[]} messages
 * @param {ReadonlySet<string>} archived
 * @returns {readonly M[]}
 */
export let kept = (messages, archived) => {
  let gone = (/** @type {{ tool_use_id: string }} */ b) =>
    archived.has(b.tool_use_id)
  let out = []
  let changed = false
  for (let m of messages) {
    let uses = m.toolUses.filter((b) => !gone(b))
    let results = m.toolResults?.filter((b) => !gone(b))
    if (
      uses.length == m.toolUses.length &&
      results?.length == m.toolResults?.length
    ) {
      out.push(m)
      continue
    }
    changed = true
    if (!m.text && !uses.length && !results?.length) continue
    let { handle: _, ...rest } = m
    out.push(
      /** @type {M} */ ({
        ...rest,
        toolUses: uses,
        ...(results ? { toolResults: results } : {}),
      }),
    )
  }
  return changed ? out : messages
}

/** The share of the window a dropped context may fill and still stand in
 * place of Claude's own summary; past it the summary is still written, over
 * what is left. */
export let ROOM = 0.5

/**
 * Whether what is left stands in place of Claude's summary: the tokens it
 * last counted, scaled by how much of the messages' text stayed, within
 * {@link ROOM} of its window. Unknown counts do not stand.
 *
 * @param {readonly unknown[]} before
 * @param {readonly unknown[]} after
 * @param {{ tokens?: number, window: number } | undefined} context
 */
export let stands = (before, after, context) => {
  if (!context?.tokens || !context.window) return false
  let size = (/** @type {readonly unknown[]} */ ms) => JSON.stringify(ms).length
  let left = context.tokens * size(after) / Math.max(1, size(before))
  return left <= context.window * ROOM
}
