import type { Bundle } from '@yaks/graph'
import { listed } from '@yaks/query'
import { ACCEPTED, isProposal, PROPOSALS } from './proposal.ts'

/** How many rows each list reads. */
export let LISTED = 100

// Unfinished work someone named, but for questions already answered. What an
// agent has under way and has not named yet is its session, not a task to list.
let OPEN = '.task.status=open,wip&(!decision|!decided)&(.doc.title|.decision)'

/** What the page asks of a graph with this vocabulary, for `person`: the
 * lists of a package it does not load are left out. */
export let asksOf = (
  has: (name: string) => boolean,
  person?: string,
): Record<string, string> => {
  let filed = has('filed')
  let proposed = has('proposed') && has('decided')
  let open = proposed ? `${OPEN}&${ACCEPTED}` : OPEN
  let shown = [
    'task',
    'doc',
    'decision',
    'decided',
    'blocked',
    'filed',
    'proposed',
  ]
    .filter(has).map((name) => `&?${name}`).join('')
  let read = shown + (filed ? '&.order=queue' : '') + `&.limit=${LISTED}`
  return {
    tasks: open + read,
    count: `${open}&.count`,
    ...filed && person
      ? { needs: `${open}&.filed.assignee=${listed([person])}${read}` }
      : {},
    ...proposed
      ? {
        proposals: PROPOSALS + shown +
          (has('created') ? '&.order=-created.at' : '') + `&.limit=${LISTED}`,
      }
      : {},
    ...has('goal') ? { goals: `.goal&?doc&.limit=${LISTED}` } : {},
    ...has('project') ? { projects: '.project&?doc' } : {},
  }
}

/** How many of `count` open tasks these rows leave out. Goals and proposals
 * are listed beside the open tasks, never counted among them. */
export let leftOut = (count: number, rows: Bundle[]): number =>
  Math.max(
    0,
    count - rows.filter((b) => b.task && !b.goal && !isProposal(b)).length,
  )

/** Combine the assigned tasks, goals and queue without repeating an entity. */
export let taskRows = (...lists: Bundle[][]): Bundle[] => {
  let seen = new Set<string>()
  return lists.flat().filter((b) =>
    !seen.has(b.entity.eid) && !!seen.add(b.entity.eid)
  )
}
