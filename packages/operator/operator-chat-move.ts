// The tasks of chats that closed before closing settled them
// (@yaks/session `childNotice`): each is marked as its chat's closing notice
// says it ended, at the time the chat closed. In bounded alarm batches, walking the
// closed chats in eid order from where the last batch stopped. A task someone
// finished or called off keeps its mark, so a second run writes nothing.
import { type Bundle, type Comp, type Graph, Stale } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import { line, sub } from '@yaks/query'
import { noticeEid, settledAs } from '@yaks/session'
import type { Meta } from '@yaks/sqlite'
import { settled as over, statusComps, statusOf } from '@yaks/task'
import { conversationTask } from './task-rows.ts'

/** Where a store says every closed chat's task is settled: the pass's cursor
 * while it goes on, `done` once it has. */
export let CLOSED = 'operator:closed-chats'

let BATCH = 50

/** One batch of the pass. Answers whether another alarm has work. A store kept
 * nowhere was made in memory by code that settles them, and owes no pass. */
export let closedBackfill = async (
  { g, marks, waiting }: {
    g: Graph
    marks?: Pick<Meta, 'get' | 'set'>
    waiting?: () => number
  },
): Promise<boolean> => {
  let at = marks?.get(CLOSED)
  if (!marks || at == 'done') return false
  if (waiting?.()) return true
  let chats = await g.read(
    line`.spawned.notice=true&.completed${
      sub(at ? line`&.entity.eid>${at}` : line``)
    }&.order=entity.eid&.limit=${BATCH}&.fields=completed.at`,
  )
  let ids = chats.map((b) => b.entity.eid)
  let [tasks, notices] = await Promise.all([
    g.get(ids.map(conversationTask), statusComps(g.vocab)),
    g.get(ids.map(noticeEid), ['delivery']),
  ])
  let open = new Set(
    tasks.filter((b) => b.task && !over(statusOf(g.vocab, b))).map((b) =>
      b.entity.eid
    ),
  )
  let outcomes = new Map(
    notices.map((b) => b.delivery as Comp | undefined)
      .map((d) => [d?.child, d?.outcome]),
  )
  let settled = chats.flatMap((chat): Bundle[] => {
    let eid = conversationTask(chat.entity.eid)
    if (!open.has(eid)) return []
    let when = (chat.completed as Comp).at
    let [[mark, said]] = Object.entries(
      settledAs(outcomes.get(chat.entity.eid)),
    )
    return [{
      entity: { eid },
      [mark]: { ...said, at: when },
      $was: {
        completed: { at: token(null) },
        cancelled: { at: token(null) },
      },
    }]
  })
  try {
    if (settled.length) await g.apply(settled, { trusted: true, stamp: false })
  } catch (error) {
    if (error instanceof Stale) return true
    throw error
  }
  let more = chats.length == BATCH
  marks.set(CLOSED, more ? ids.at(-1)! : 'done')
  return more
}
