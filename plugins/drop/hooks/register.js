// The drop mod: a Claude Code session's context, kept by yak's own policy
// rather than by Claude's summary. Claude Code holds the conversation itself,
// so yak cannot leave lines out of its requests the way a native runner does
// (@yaks/session ./dropping.ts). This mod asks yak at the same moments, and
// hands Claude Code back its messages without what yak archived:
//
// 1. The prompt cache has expired. The next request pays for its whole context
//    whatever it sends, so a drop costs nothing in cache. A timer set from the
//    engine's own expiry, a minute past it, drops between turns: a compaction
//    never runs under a turn, so this is the moment before the next input.
//    `/drop` asks for the same at any moment.
// 2. Claude Code compacts at its own threshold. What yak archives leaves
//    first; Claude's summary is written only if what is left still fills the
//    window, and then over what is left.
//
// What leaves is yak's to say (`yak session drop`): what the session marked
// droppable, and, where it or its persona wears drops{}, each call with its
// results that came before the request its newest reply answered. A person's
// words and the session's replies stay, but in a stretch the session's own
// summary stands in for. A session yak does not know keeps all of its context.
//
// The session marks them with the tools a native session has (`drop`,
// `summarize`, `expand`, ./tools.js), which yak runs for it as it runs them
// for a native one (`yak session manage`). A native session names a call by
// the id its result carries; Claude Code shows the model no id, so each result
// here ends with its call's label, the id's last characters, and a label the
// model names is the call's id again before yak reads it.
import { due, GRACE, kept, named, spoken, stands, tagged } from './policy.js'
import { TOOLS } from './tools.js'

// How the model calls this mod's tools.
let PREFIX = 'mcp__drop__'

// Whether this process answers one step of a yak harness (@yaks/claude
// `STEP_ENV`), which keeps the conversation and its context itself: the
// session here is one yak never holds, so the mod does nothing. Managed
// settings load the mod there whatever the step's own flags turn off.
let step = false

let timer
// The expiry the last drop answered, so one expiry drops once.
let done
// What yak said leaves, held from the drop that asked for a compaction to the
// compaction that applies it.
let pending

// A mod's command inherits no session, and yak has its running server answer a
// write only for a command that names one; any other opens the graph itself.
let speaking = (session) => ({ CLAUDE_CODE_SESSION_ID: session })

/** What yak archived for this session, by the harness's ids: the calls that
 * leave and the summaries whose stretches leave; none when yak does not
 * answer. */
async function archived($) {
  let session = await $.session.id()
  try {
    let r = await $.process.run([
      'yak',
      'session',
      'drop',
      '--session',
      session,
    ], {
      env: speaking(session),
      timeoutMs: 60_000,
    })
    if (r.exitCode == 0) {
      let { calls, summaries } = JSON.parse(r.stdout)
      return { calls: new Set(calls), summaries: new Set(summaries) }
    }
    $.ui.log(`yak session drop: ${r.stderr.trim()}`, { to: 'debug' })
  } catch (e) {
    $.ui.log(`yak session drop: ${e}`, { to: 'debug' })
  }
  return { calls: new Set() }
}

/** Run one of the context tools for the model, as yak runs it for a native
 * session (`yak session manage`), on the calls named by their labels. */
async function manage($, e) {
  if (e.agentId != null) {
    return { deny: "these tools keep the main conversation's context" }
  }
  let name = e.tool.slice(PREFIX.length)
  // The model's arguments sit beside the engine's own fields on `e`.
  let given = Object.keys(
    TOOLS.find((t) => t.name == name).inputSchema.properties,
  )
  let input = Object.fromEntries(
    given.flatMap((k) => k in e ? [[k, e[k]]] : []),
  )
  let messages = await $.session.messages()
  let session = await $.session.id()
  let r = await $.process.run([
    'yak',
    'session',
    'manage',
    '--session',
    session,
    '--call',
    e.tool_use_id,
    '--tool',
    name,
    '--args',
    JSON.stringify(named(input, messages)),
  ], { env: speaking(session), timeoutMs: 120_000 })
  // A refusal is said where an answer is; a failure, beside it.
  let said = spoken(
    r.stdout.trim() || r.stderr.trim() || 'yak said nothing',
    messages,
  )
  return r.exitCode == 0 ? { result: said } : { deny: said }
}

/** Leave out what yak archived, between turns. Answers how many messages
 * that took from the session: none when it held nothing yak archived. A turn
 * running refuses the compaction, which throws. */
async function now($) {
  let ids = await archived($)
  let messages = await $.session.messages()
  let left = kept(messages, ids)
  if (left == messages) return 0
  pending = ids
  // The engine passes a plugin's own `$.session.compact()` by that plugin's
  // hook, so Claude would summarize; the /compact command's compaction is the
  // engine's, and the hook below answers it with what `pending` leaves.
  try {
    await $.command.run({ command: 'compact' })
  } finally {
    pending = undefined
  }
  return messages.length - left.length
}

/** At the cache's expiry, drop. A turn holding the session refuses the
 * compaction; a minute later it is asked again, until a request warms the
 * cache and the next expiry asks instead. */
async function cold($) {
  let cache = (await $.session.usage()).promptCache
  if (!due(cache, await $.clock.now(), done)) return
  try {
    await now($)
    done = cache.expiresAt
  } catch (e) {
    $.ui.log(`drop waits a minute: ${e}`, { to: 'debug' })
    timer = $.clock.after(60_000, () => void cold($))
  }
}

async function arm($, cache) {
  timer?.cancel()
  let at = cache?.expiresAt
  if (at == null) return
  let wait = Math.max(0, at - await $.clock.now()) + GRACE
  $.ui.log(`drop: due in ${Math.round(wait / 1000)} s (ttl ${cache.ttl})`, {
    to: 'debug',
  })
  timer = $.clock.after(wait, () => void cold($))
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    step = !!await $.env.get('YAK_MODEL_STEP')
    if (step) return next(e)
    await $.command.register({
      name: 'drop',
      description: 'Leave out of the context what yak archived, now',
    })
    for (let tool of TOOLS) {
      await $.tool.register({ ...tool, isDeferred: false })
    }
    return next(e)
  })

  on('tool.run', { tool: TOOLS.map((t) => PREFIX + t.name) }, manage)

  // Each result the model reads names its call, which is how the model names
  // the call to these tools.
  on('session.append', { door: 'tool-result' }, (_$, e, next) => {
    if (e.agentId != null) return next(e)
    let content = e.message.content.map(tagged)
    return next({ ...e, message: { ...e.message, content } })
  })

  // A compaction waits for the turn the command holds to end.
  on('command.run', { command: 'drop' }, ($) => {
    $.clock.after(0, async () => {
      try {
        let n = await now($)
        $.ui.log(
          n
            ? `Dropped ${n} messages yak archived.`
            : 'yak archived nothing this session holds.',
        )
      } catch (e) {
        $.ui.log(`drop: ${e}`)
      }
    })
    return {
      text: 'Dropping what yak archived once this turn ends.',
      isTextDisplayOnly: true,
    }
  })

  on('session.measure', { changed: 'promptCache' }, async ($, e, next) => {
    if (!step) await arm($, e.promptCache)
    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    // A subagent's own loop, and a precompute, are Claude's.
    if (step || e.agentId != null || e.trigger == 'precompute') return next(e)
    let messages = kept(e.messages, pending ?? await archived($))
    if (pending || e.trigger == 'plugin') {
      return messages == e.messages
        ? { skip: 'yak archived nothing more' }
        : { messages }
    }
    // Claude's own compaction. A person's /compact asked for its summary.
    let { context } = await $.session.usage()
    return e.trigger == 'auto' && messages != e.messages &&
        stands(e.messages, messages, context)
      ? { messages }
      : next({ ...e, messages })
  })
}
