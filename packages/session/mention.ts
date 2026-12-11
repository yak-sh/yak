// What a session names, it hears about. Each task a session's own words name
// (its output, a comment written through it, a brief it hands another agent)
// becomes one it watches by mention: a @yaks/notify `subscription` in mode
// `mention`, written once per session and task by `session_mention`. Reading
// a task, or being told its id, watches nothing; only what the session wrote.
//
// A session watching by mention hears the task's state, not its traffic
// (./watch.ts): it completing, being cancelled, answered or reopened, and a
// person's own comment on it. It hears nothing once it is over, and a
// subscription it already holds (a watch, or a mute) is left as it is.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { eids, typed } from '@yaks/markdown/structural'
import { line } from '@yaks/query'
import { SESSION } from './comp.ts'

type G = Pick<Graph, 'vocab' | 'read' | 'get' | 'apply' | 'named'>

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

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

/** The session whose own words `row` holds, and those words: an output in its
 * log, a comment written through it, or the arguments of a call it made. */
let said = async (g: G, row: Bundle): Promise<[Eid, string] | undefined> => {
  if (row.comment) {
    let via = str(comp(row, 'created').via)
    let [s] = via ? await g.get([via], [SESSION]) : []
    return s?.[SESSION] ? [via, str(comp(row, 'doc').body)] : undefined
  }
  let session = str(comp(row, 'entry').session)
  if (!session) return
  if (row.output) return [session, str(comp(row, 'content').body)]
  if (row.call) return [session, strings(comp(row, 'call').args).join('\n')]
}

/** The tasks `text` names: by an id typed in it (`T-12`, `#a3f19c024b`) or
 * by the eid a stored text keeps for one. */
export let named = async (g: G, text: string): Promise<Eid[]> => {
  let ids = typed(text)
  let at = ids.length ? await g.named(ids) : new Map<string, Eid>()
  let all = [...new Set([...at.values(), ...eids(text)])]
  return all.length
    ? (await g.get(all, ['task'])).filter((b) => b?.task).map((b) =>
      b.entity.eid
    )
    : []
}

/** The code behind `session_mention`: the session whose words `eid` is
 * watches, by mention, each task they name that it holds no subscription to
 * yet. */
export let mention = async (g: G, eid: Eid): Promise<void> => {
  if (!g.vocab.prop('subscription', 'mode')) return
  let [row] = await g.get([eid])
  let words = row && await said(g, row)
  if (!words) return
  let [session, text] = words
  let tasks = await named(g, text)
  if (!tasks.length) return
  let held = new Set(
    (await g.read(
      line`.subscription.actor=${session}&.subscription.target=${tasks}&.fields=subscription.target`,
    )).map((b) => str(comp(b, 'subscription').target)),
  )
  let owed = tasks.filter((t) => !held.has(t)).map((target) => ({
    entity: { eid: derivedEid(`session mention ${session} ${target}`) },
    subscription: { actor: session, target, mode: 'mention' },
  }))
  if (owed.length) await g.apply(owed, { trusted: true })
}
