// A session that works no task is titled by a few words a small model writes
// from its first exchange, kept as its `doc.title` (./name.ts reads it). The
// code behind `session_title`: a host that registers it pays for one small
// request a session.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import type { Attempt, Handlers } from '@yaks/effects'
import { unless } from '@yaks/fp'
import { line } from '@yaks/query'
import { asks } from './name.ts'
import type { Deps } from './react.ts'

/** What titling asks a model with: the runner's account and model lookup. */
export type Titler = Pick<Deps, 'account' | 'resolveModel'>

let USING = { grade: 'small', effort: 'low' }
// How long a title waits for an account with room before it looks again.
let WAIT = 5 * 60_000
// How soon a title its worker left behind is due for the next one.
let HANDED = 1_000
let LONG = 60
// A brief opens with its preamble and often ends with the ask, so a long
// opening is shown by both ends.
let SHOWN = 3000

let INSTRUCTIONS = `Title this session for a list of sessions: three to \
seven words naming what it is doing, in sentence case. Skip the persona, \
rules and context it was opened with and name the work asked of it. Reply \
with the title alone.`

let clip = (text: string) =>
  text.length > SHOWN * 2
    ? `${text.slice(0, SHOWN)}\n…\n${text.slice(-SHOWN)}`
    : text

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let body = (b: Bundle) => String(comp(b, 'content')?.body ?? '')
let seq = (b: Bundle) => Number(comp(b, 'entry')?.seq)

let worded = (text: string) =>
  text.trim().split('\n')[0]
    .replace(/^title:\s*/i, '')
    .replace(/^["'“*#\s]+|["'”*.\s]+$/g, '')
    .slice(0, LONG)

// Whether the session needs no words of its own: it has a title, or a task it
// holds or worked names it.
let named = async (g: Graph, session: Eid): Promise<boolean> => {
  let [row] = await g.get([session])
  if (!row?.session || comp(row, 'doc')?.title) return true
  let q = asks(session)
  if (g.vocab.comp('claim') && (await g.read(q.claim)).length) return true
  return !!g.vocab.comp('worked') && (await g.read(q.work)).length > 0
}

// The words a model gives `entry`'s session and the model they came from;
// nothing where it needs none, or no account can be asked now.
let ask = async (
  g: Graph,
  runner: Titler | Promise<Titler>,
  eid: Eid,
  attempt?: Attempt,
): Promise<{ session: Eid; title: string; by: Eid } | undefined> => {
  let [entry] = await g.get([eid])
  let session = comp(entry, 'entry')?.session as Eid | undefined
  if (!session) return
  // Every early reply and call owes a run; only the first asks.
  let [first] = await g.read(
    line`.entry.session=${session}&(.output|.call)&.order=entry.seq&.limit=1`,
  )
  if (first?.entity.eid != entry.entity.eid) return
  if (await named(g, session)) return
  let said = await g.read(
    line`.entry.session=${session}&.content&!prompt&!reasoning&!output&.order=entry.seq&.limit=6`,
  )
  let opening = said.filter((b) => seq(b) < seq(entry)).map(body).join('\n\n')
  if (!opening.trim()) return
  let call = comp(entry, 'call')
  let reply = body(entry) ||
    (call ? `(tool call) ${JSON.stringify(call.args ?? {})}` : '')

  let lent = await runner
  let signed = await lent.account?.(USING, { continuing: false })
  if (!signed || !lent.resolveModel) return
  if (signed.spent || !signed.using?.model || !signed.home) {
    await attempt?.defer?.(WAIT, signed.spent ?? 'No account to title with.')
    return
  }
  let [row] = await g.get([String(signed.using.model)])
  if (!row) return
  let { model, name } = await lent.resolveModel(signed.using, row)
  if (!model) return
  let answer = await model({
    model: name,
    account: signed.home,
    effort: USING.effort,
    instructions: INSTRUCTIONS,
    items: [{
      kind: 'user',
      text: `<opening>\n${clip(opening)}\n</opening>\n\n<first-reply>\n${
        reply.slice(0, 1000)
      }\n</first-reply>`,
    }],
    tools: [],
    web: false,
    signal: attempt?.leaving,
  })
  let title = worded(
    answer.items.flatMap((i) => i.kind == 'assistant' ? [i.text] : [])
      .join('\n'),
  )
  if (!title || await named(g, session)) return
  return { session, title, by: row.entity.eid }
}

/**
 * The `session_title` handler over `runner`: at a session's first reply or
 * tool call, ask a small model to title it. Nothing is written until the
 * model has answered, so a worker leaving the pool gives up the wait and the
 * next worker asks again.
 *
 * ```ts
 * import { titling } from '@yaks/session'
 *
 * // fx.handle(titling(graph, runner))
 * ```
 */
export let titling = (
  g: Graph,
  runner: Titler | Promise<Titler>,
): Handlers => ({
  session_title: async (e, _tx, _write, attempt) => {
    let said
    try {
      said = await unless(
        attempt?.leaving,
        ask(g, runner, e.entity.eid, attempt),
      )
    } catch (error) {
      if (!attempt?.defer || !attempt.leaving?.aborted) throw error
      return await attempt.defer(HANDED, 'Its worker left the pool.')
    }
    if (!said) return
    let { session, title, by } = said
    try {
      await g.apply([{
        entity: { eid: session },
        $actor: { by, via: session },
        $was: { doc: { title: null } },
        doc: { title },
      }], { trusted: true })
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
  },
})
