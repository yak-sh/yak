// What a session names, it hears about. Each task a session's own words name
// (its output, a comment written through it, a brief it hands another agent)
// becomes one it watches by mention: a @yaks/notify `subscription` in mode
// `mention`, once per session and task, written in the batch that carries the
// words. Reading a task, or being told its id, watches nothing; only what the
// session wrote. The answer to a request recorded as a passive notice, a
// summary of a transcript (./compact_ask.ts), is no session's own words.
//
// It is a write hook, as @yaks/topic links a `[[Name]]`, not an effect: most
// words name no id, and finding that out is a pattern over the text, where an
// effect would owe a durable run for every line a session says.
//
// A session watching by mention hears the task's state, not its traffic
// (./watch.ts): it completing, being cancelled, answered or reopened, and a
// person's own comment on it. It hears nothing once it is over, and a
// subscription it already holds (a watch, or a mute) is left as it is.

import { after } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Hook } from '@yaks/graph/plugin'
import { eids, typed } from '@yaks/markdown/structural'
import { line } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { SESSION } from './comp.ts'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

/** The tools whose arguments are a brief for another agent, by the name a
 * harness gives them (an MCP server's prefix, `mcp__tasks__`, left off). */
export let BRIEFS = new Set([
  'Agent',
  'Task',
  'SendMessage',
  'session_spawn',
  'session_new',
  'session_send',
  'conversation_send',
])

// Every string a value holds, however deep: a brief's words are its call's
// arguments, whatever each is named.
let strings = (v: unknown): string[] =>
  typeof v == 'string'
    ? [v]
    : Array.isArray(v)
    ? v.flatMap(strings)
    : v && typeof v == 'object'
    ? Object.values(v).flatMap(strings)
    : []

/** Whose own words `b` holds and what they are: an output in a session's
 * log, a brief it calls a tool with, or a comment written through `via`,
 * which is a session's only if it is one (asked after). */
let words = (
  b: Bundle,
): { by: Eid; text: string; comment?: true; answers?: Eid } | void => {
  if (b.$delete) return
  if (b.comment) {
    let via = str(comp(b, 'created').via) || str(b.$actor?.via)
    return via
      ? { by: via, text: str(comp(b, 'doc').body), comment: true }
      : undefined
  }
  let session = str(comp(b, 'entry').session)
  if (!session) return
  if (b.output) {
    return {
      by: session,
      text: str(comp(b, 'content').body),
      answers: str(comp(b, 'output').source),
    }
  }
  let name = str(comp(b, 'call').name).split('__').at(-1) ?? ''
  if (b.call && BRIEFS.has(name)) {
    return { by: session, text: strings(comp(b, 'call').args).join('\n') }
  }
}

/** Each id in `text` that may name an entity: one typed (`T-12`,
 * `#a3f19c024b`) or an eid stored prose keeps. */
let ids = (text: string): { typed: string[]; eids: string[] } => ({
  typed: typed(text),
  eids: eids(text),
})

/**
 * The normalize hook that has each session watch, by mention, the tasks its
 * own words in the batch name and it holds no subscription to yet.
 */
export let mentioning: Hook = (bundles, tx, _err, ctx) => {
  let g = ctx?.graph as Partial<Pick<Graph, 'named'>> & { vocab?: Vocab }
  if (!g?.vocab?.prop('subscription', 'mode') || !g.named) return bundles
  let said = bundles.flatMap((b) => {
    let w = words(b)
    if (!w) return []
    let found = ids(w.text)
    return found.typed.length || found.eids.length ? [{ ...w, ...found }] : []
  })
  if (!said.length) return bundles
  let typedIds = [...new Set(said.flatMap((s) => s.typed))]
  let vias = [...new Set(said.filter((s) => s.comment).map((s) => s.by))]
  return after(typedIds.length ? g.named!(typedIds) : new Map(), (at) => {
    let named = (s: (typeof said)[number]) => [
      ...s.typed.flatMap((id) => at.get(id) ?? []),
      ...s.eids,
    ]
    let all = [...new Set(said.flatMap(named))]
    let asks = [...new Set(said.flatMap((s) => s.answers || []))]
    let sought = [...new Set([...all, ...vias, ...asks])]
    return after(tx.get(sought, ['task', SESSION, 'notice']), (rows) => {
      let passive = new Set(
        rows.filter((b) => b?.notice).map((b) => b.entity.eid),
      )
      let tasks = new Set(rows.filter((b) => b?.task).map((b) => b.entity.eid))
      let sessions = new Set(
        rows.filter((b) => b?.[SESSION]).map((b) => b.entity.eid),
      )
      let pairs = new Map<Eid, [Eid, Eid]>()
      for (let s of said) {
        if (s.comment && !sessions.has(s.by)) continue
        if (s.answers && passive.has(s.answers)) continue
        for (let t of named(s)) {
          if (!tasks.has(t)) continue
          let eid = derivedEid(`session mention ${s.by} ${t}`)
          pairs.set(eid, [s.by, t])
        }
      }
      if (!pairs.size) return bundles
      let actors = [...new Set([...pairs.values()].map(([a]) => a))]
      let targets = [...new Set([...pairs.values()].map(([, t]) => t))]
      return after(
        tx.read(
          line`.subscription.actor=${actors}&.subscription.target=${targets}&.fields=subscription.actor,subscription.target`,
        ),
        (held) => {
          let had = new Set(
            held.map((b) =>
              `${str(comp(b, 'subscription').actor)} ${
                str(comp(b, 'subscription').target)
              }`
            ),
          )
          let owed = [...pairs].filter(([, [a, t]]) => !had.has(`${a} ${t}`))
            .map(([eid, [actor, target]]) => ({
              entity: { eid },
              subscription: { actor, target, mode: 'mention' },
            }))
          return owed.length ? [...bundles, ...owed] : bundles
        },
      )
    })
  })
}
