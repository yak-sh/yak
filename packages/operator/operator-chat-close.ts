/**
 * An outside agent's chat is kept under a task of its own
 * (./task-rows.ts `conversationTask`). When the chat closes, its closing
 * notice (@yaks/session's `delivery`) settles that task in the same commit, so
 * a list of open tasks holds no chat that is over. Words that carry the chat
 * on open its task again (./operator-listening.ts `reopened`).
 *
 * @module
 */
import { after } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import { hook, type Plugin } from '@yaks/graph/plugin'
import { conversationTask } from './task-rows.ts'

/** What a chat's task is marked with once the chat ended with `outcome`: done
 * when it settled, called off when it failed or was stopped.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(settledAs('settled'), { completed: {} })
 * equal(settledAs('failed'), { cancelled: { reason: 'The chat failed.' } })
 * equal(settledAs('stopped'), {
 *   cancelled: { reason: 'The chat was stopped.' },
 * })
 * ```
 */
export let settledAs = (outcome: unknown): Record<string, Comp> =>
  outcome == 'failed'
    ? { cancelled: { reason: 'The chat failed.' } }
    : outcome == 'stopped'
    ? { cancelled: { reason: 'The chat was stopped.' } }
    : { completed: {} }

/** Whether `row` is a task nobody has finished or called off. */
export let unsettled = (row: Bundle): boolean =>
  !!row.task && !row.completed && !row.cancelled

/** Settles a chat's task in the commit that writes its closing notice. A
 * helper's report names a session with no such task, and changes nothing. */
export let closing = (): Plugin => ({
  name: 'operator-chat-close',
  hooks: {
    precondition: hook(['delivery'], (bundles, tx) => {
      let ended = new Map(
        bundles.flatMap((b) => {
          let { child, outcome } = (b.delivery ?? {}) as Comp
          return b.notice && child
            ? [[conversationTask(String(child)), outcome] as const]
            : []
        }),
      )
      if (!ended.size) return bundles
      return after(
        tx.get([...ended.keys()], ['task', 'completed', 'cancelled']),
        (rows) => [
          ...bundles,
          ...rows.filter(unsettled).map((row): Bundle => ({
            entity: { eid: row.entity.eid },
            ...settledAs(ended.get(row.entity.eid)),
          })),
        ],
      )
    }),
  },
})
