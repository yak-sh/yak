import type { Bundle } from '@yaks/graph'
import { listed } from '@yaks/query'

/** How many rows each list reads. */
export let LISTED = 100

// Unfinished work, but for questions already answered.
let OPEN = '.task.status=open,wip&(!decision|!decided)'

/** What the page asks of a graph with this vocabulary, for `person`: the
 * lists of a package it does not load are left out. */
export let asksOf = (
  has: (name: string) => boolean,
  person?: string,
): Record<string, string> => {
  let filed = has('filed')
  let shown = ['task', 'doc', 'decision', 'decided', 'blocked', 'filed']
    .filter(has).map((name) => `&?${name}`).join('')
  let read = shown + (filed ? '&.order=queue' : '') + `&.limit=${LISTED}`
  return {
    tasks: OPEN + read,
    count: `${OPEN}&.count`,
    ...filed && person
      ? { needs: `${OPEN}&.filed.assignee=${listed([person])}${read}` }
      : {},
    ...has('goal') ? { goals: `.goal&?doc&.limit=${LISTED}` } : {},
    ...has('project') ? { projects: '.project&?doc' } : {},
  }
}

/** Combine the assigned tasks, goals and queue without repeating an entity. */
export let taskRows = (...lists: Bundle[][]): Bundle[] => {
  let seen = new Set<string>()
  return lists.flat().filter((b) =>
    !seen.has(b.entity.eid) && !!seen.add(b.entity.eid)
  )
}
