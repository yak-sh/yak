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
 * @typedef {{ tool_use_id: string, input?: Record<string, unknown> }} Use
 * @typedef {{ text: string, toolUses: Use[],
 *   toolResults?: { tool_use_id: string }[], handle?: string }} Message
 * @typedef {{ calls: ReadonlySet<string>, summaries?: ReadonlySet<string> }}
 *   Gone what yak archived, by the harness's ids: calls that leave with their
 *   results, and summarize calls whose stretches leave
 */

/** The few characters of a call's id its result is labelled with, which the
 * model reads and names the call by: Claude Code shows the model no id. */
export let label = (/** @type {string} */ id) => id.slice(-6)

/** What follows each result the model reads, as a native session's results
 * name their calls (@yaks/session ./project.ts). */
export let labelled = (/** @type {string} */ id) => `(call ${label(id)})`

/**
 * A block of a message the model reads, a result ended with its call's label.
 * A result that names tools (a tool search's `tool_reference` blocks) may hold
 * nothing else, the API refuses it with other content, so it stays unlabelled.
 *
 * @param {{ type: string, tool_use_id?: string,
 *   content?: string | ({ type: string } & Record<string, unknown>)[] }} b
 */
export let tagged = (b) => {
  if (b.type != 'tool_result' || b.tool_use_id == null) return b
  let content = typeof b.content == 'string'
    ? [{ type: 'text', text: b.content }]
    : b.content ?? []
  return content.some((c) => c.type == 'tool_reference') ? b : {
    ...b,
    content: [...content, {
      type: 'text',
      text: '\n' + labelled(b.tool_use_id),
    }],
  }
}

// Each call of `messages`, by its label and by its own id.
let callsOf = (/** @type {readonly Message[]} */ messages) =>
  new Map(
    messages.flatMap((m) =>
      m.toolUses.flatMap((u) => [
        [label(u.tool_use_id), u.tool_use_id],
        [u.tool_use_id, u.tool_use_id],
      ])
    ),
  )

/**
 * The arguments the model gave, each string or string in a list that labels a
 * call of `messages` swapped for that call's own id, which yak knows it by.
 * Anything else, a line id among them, stays as it is.
 *
 * @param {Record<string, unknown>} args
 * @param {readonly Message[]} messages
 * @returns {Record<string, unknown>}
 */
export let named = (args, messages) => {
  let calls = callsOf(messages)
  /** @type {(v: unknown) => unknown} */
  let swap = (v) =>
    typeof v == 'string'
      ? calls.get(v) ?? v
      : Array.isArray(v)
      ? v.map(swap)
      : v
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, swap(v)]))
}

/** What yak said, each call id of `messages` in it said by its label again. */
export let spoken = (
  /** @type {string} */ text,
  /** @type {readonly Message[]} */ messages,
) =>
  [...new Set(callsOf(messages).values())].reduce(
    (t, id) => t.replaceAll(id, label(id)),
    text,
  )

// How Claude Code opens the summary its own compaction writes: the line a
// native session's checkpoint is, which a stretch never takes.
let CONTINUED = 'This session is being continued from a previous conversation'

/**
 * The indexes of the messages whose words leave with each summarize call in
 * `summaries`: from the call its `from` names, else the oldest message but
 * Claude's own summary, through the result of the call its `through` names,
 * else of the newest finished before the summary. A stretch one of whose ends
 * is gone already is left whole.
 *
 * @param {readonly Message[]} messages
 * @param {ReadonlySet<string>} summaries
 * @returns {Set<number>}
 */
export let stretches = (messages, summaries) => {
  let calls = callsOf(messages)
  let at = (/** @type {(m: Message) => boolean} */ holds, before = Infinity) =>
    messages.findLastIndex((m, i) => i < before && holds(m))
  let out = new Set()
  messages.forEach((m, here) => {
    for (let use of m.toolUses) {
      if (!summaries.has(use.tool_use_id)) continue
      let { from, through } = use.input ?? {}
      let id = (/** @type {unknown} */ v) => calls.get(String(v))
      let start = from == null
        ? (messages[0]?.text.startsWith(CONTINUED) ? 1 : 0)
        : at((n) => n.toolUses.some((u) => u.tool_use_id == id(from)), here)
      let end = at(
        (n) =>
          !!n.toolResults?.some((r) =>
            through == null || r.tool_use_id == id(through)
          ),
        here,
      )
      if (start < 0 || end < 0) continue
      for (let i = start; i <= end; i++) out.add(i)
    }
  })
  return out
}

/**
 * The messages that stay once each archived call leaves with its result and
 * each summarized stretch leaves its words: a message that held nothing else
 * goes; one that held more is rebuilt without them, and loses its engine
 * handle with them; the rest stay as they are. A call in a stretch that yak
 * did not archive, one still running, stays. Answers the very list it was
 * given when nothing leaves.
 *
 * @template {Message} M
 * @param {readonly M[]} messages
 * @param {Gone} gone
 * @returns {readonly M[]}
 */
export let kept = (messages, { calls, summaries = new Set() }) => {
  let left = (/** @type {{ tool_use_id: string }} */ b) =>
    !calls.has(b.tool_use_id)
  let words = stretches(messages, summaries)
  let out = []
  let changed = false
  for (let [i, m] of messages.entries()) {
    let uses = m.toolUses.filter(left)
    let results = m.toolResults?.filter(left)
    let text = words.has(i) ? '' : m.text
    let empty = !text && !uses.length && !results?.length
    // A message of a stretch left with nothing goes, its thinking with it.
    if (
      !(words.has(i) && empty) &&
      text == m.text &&
      uses.length == m.toolUses.length &&
      results?.length == m.toolResults?.length
    ) {
      out.push(m)
      continue
    }
    changed = true
    if (empty) continue
    let { handle: _, ...rest } = m
    out.push(
      /** @type {M} */ ({
        ...rest,
        text,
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
