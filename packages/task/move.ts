// What moving tasks to another graph writes there and here (`task_move`). Pure:
// ./tools.ts reads both graphs, asks this, and writes.

import type { Bundle, Comp } from '@yaks/graph'
import { Arguments } from '@yaks/graph/errors'
import { groupBy, same } from '@yaks/fp'
import type { VocabDoc } from '@yaks/vocab'

/** Where tasks are sent: the host and space that keep them, the app they are
 * about, and the project the space files its work under. */
export type Destination = {
  host: string
  space: string
  /** the space's entity there, which a rename keeps */
  id: string
  app?: string
  project: string
}

/** What a move is planned from. */
export type Moving = {
  /** each task named, whole */
  tasks: Bundle[]
  /** the comments on them */
  comments: Bundle[]
  /** every edge from or to one of them */
  edges: Bundle[]
  /** the rows here of what those edges reach beyond them */
  ends: Bundle[]
  /** the rows here of the people they are assigned to */
  assignees: Bundle[]
  /** the people the destination holds */
  people: Bundle[]
  /** what the destination declares; nothing else is sent */
  words: VocabDoc
  to: Destination
  /** what a person calls a row (`T-12`) */
  name: (b: Bundle) => string
}

/** The plan: rows for the destination, rows for here once those are there,
 * and what is left behind and why. `here` marks lack `moved.num`, which the
 * destination gives. */
export type Move = { there: Bundle[]; here: Bundle[]; skipped: string[] }

let TASK = [
  'doc',
  'task',
  'decision',
  'design',
  'public_work',
  'decided',
  'blocked',
  'accept',
  'deadline',
  'low_risk',
  'started',
  'completed',
  'cancelled',
  'proposed',
  'created',
  'updated',
]
let COMMENT = ['comment', 'review', 'doc', 'created', 'updated']
let RELATIONS = ['requires', 'contains', 'cites']
// What a task keeps here: its identity, the stamps of who made it and when the
// mark was written, and what it was filed under, which says whose burn-down
// still counts it (./tools.ts `burned`).
let KEPT = ['entity', 'moved', 'created', 'updated', 'filed']
// What is left behind without saying so: filed as the space files it, and
// this graph's own records of who typed what and who holds it.
let QUIET = ['entity', 'moved', 'filed', 'authorship', 'claim']

let worked = (b: Bundle): boolean =>
  !!b.claim || (b.task as Comp).status == 'wip' ||
  !!b.started && !b.completed && !b.cancelled

/** The plan for moving `tasks`. A task somebody is on refuses the whole move;
 * one that already moved is left alone. */
export let moving = (from: Moving): Move => {
  let { tasks, comments, edges, ends, assignees, people, words, to, name } =
    from
  let left = tasks.filter((b) => b.moved && !b.task)
  let candidates = tasks.filter((b) => !left.includes(b))
  let odd = candidates.filter((b) => !b.task)
  if (odd.length) {
    throw new Arguments(`Not a task: ${odd.map(name).join(', ')}`)
  }
  let busy = candidates.filter(worked)
  if (busy.length) {
    throw new Arguments(
      `Somebody is on ${busy.map(name).join(', ')}: a claimed or wip task ` +
        'does not move',
    )
  }
  let skipped = left.map((b) => `${name(b)} already moved`)
  let missing = (b: Bundle, names: string[]) =>
    Object.keys(b).filter((c) =>
      !c.startsWith('$') && !QUIET.includes(c) &&
      !(names.includes(c) && words.$defs?.[c]?.component)
    )
  let commentsByTask = groupBy(comments, (b) => (b.comment as Comp).target)
  let going = candidates.filter((b) => {
    let lost = missing(b, TASK)
    let replies = (commentsByTask.get(b.entity.eid) ?? []).flatMap((c) => {
      let parts = missing(c, COMMENT)
      return parts.length ? [`${name(c)} (${parts.join(', ')})`] : []
    })
    let parts = [...lost, ...replies]
    if (!parts.length) return true
    skipped.push(`${name(b)} stays here: cannot send ${parts.join(', ')}`)
    return false
  })

  // The properties of `names` a row holds that the destination declares. `via`
  // is a session of this graph, and computed values are the other's to derive.
  let carried = (b: Bundle, names: string[]): Record<string, Comp> =>
    Object.fromEntries(names.flatMap((c) => {
      let row = b[c] as Comp | undefined
      let props = words.$defs?.[c]?.properties
      if (!row || !words.$defs?.[c]) return []
      return [[
        c,
        Object.fromEntries(
          Object.entries(row).filter(([p, v]) =>
            v != null && p != 'via' && props?.[p] && !props[p].computed
          ),
        ),
      ]]
    }))
  let email = (b?: Bundle) =>
    (b?.email as Comp | undefined)?.address as string | undefined
  let person = (eid: string): string | undefined => {
    let here = email(assignees.find((a) => a.entity.eid == eid))
    return (people.find((p) => p.entity.eid == eid) ??
      people.find((p) => here && email(p) == here))?.entity.eid
  }
  let filed = (b: Bundle): Comp => {
    let { priority, assignee } = (b.filed ?? {}) as Comp
    let known = assignee ? person(String(assignee)) : undefined
    if (assignee && !known) {
      skipped.push(
        `${name(b)}'s assignee is left off: ${to.space} knows no such person`,
      )
    }
    return {
      project: to.project,
      ...to.app ? { domain: to.app } : {},
      ...priority != null ? { priority } : {},
      ...known ? { assignee: known } : {},
    }
  }

  // What the destination holds once this is written: these, and whatever
  // moved there before them.
  let moved = new Set(going.map((b) => b.entity.eid))
  let there = new Set([
    ...moved,
    ...[...left, ...ends].filter((b) => {
      let at = b.moved as Comp | undefined
      return !b.task && at?.host == to.host &&
        (at?.into ? at.into == to.id : at?.space == to.space)
    }).map((b) => b.entity.eid),
  ])
  let links = [...new Map(edges.map((b) => [b.entity.eid, b])).values()]
    .flatMap((b) => {
      let relation = RELATIONS.find((r) => b[r])
      return relation ? [{ b, relation, edge: b.edge as Comp }] : []
    })
  let among = links.filter(({ edge }) =>
    there.has(String(edge.from)) && there.has(String(edge.to)) &&
    (moved.has(String(edge.from)) || moved.has(String(edge.to)))
  )
  let held = links.filter(({ relation }) => relation != 'cites')
  for (let task of going) {
    let eid = task.entity.eid
    let waited = held.filter(({ edge }) =>
      edge.to == eid && !there.has(String(edge.from))
    )
    let waits = held.filter(({ edge }) =>
      edge.from == eid && !there.has(String(edge.to))
    )
    if (waited.length) {
      skipped.push(
        `${name(task)} will not finish here, where ` +
          `${waited.length} left behind still wait on it`,
      )
    }
    if (waits.length) {
      skipped.push(
        `${name(task)} waits here on ${waits.length} left behind, ` +
          'and will not there',
      )
    }
  }
  let said = comments.filter((b) =>
    moved.has(String((b.comment as Comp).target))
  )

  return {
    there: [
      ...going.map((b) => ({
        entity: { eid: b.entity.eid },
        ...carried(b, TASK),
        filed: filed(b),
      })),
      ...said.map((b) => ({
        entity: { eid: b.entity.eid },
        ...carried(b, COMMENT),
      })),
      ...among.map(({ b, relation }) => ({
        entity: { eid: b.entity.eid },
        ...carried(b, ['edge', relation, 'created', 'updated']),
      })),
    ],
    here: [
      ...going.map((b): Bundle => ({
        entity: { eid: b.entity.eid },
        ...Object.fromEntries(
          Object.keys(b)
            .filter((c) => !c.startsWith('$') && !KEPT.includes(c))
            .map((c) => [c, null]),
        ),
        moved: {
          host: to.host,
          space: to.space,
          into: to.id,
          ...to.app ? { app: to.app } : {},
        },
      })),
      ...said.map((b): Bundle => ({
        entity: { eid: b.entity.eid },
        $delete: true,
      })),
    ],
    skipped,
  }
}

// Text with each full id in it written as its handle. A store that holds the
// entity a handle names keeps the full id in its place, which says the same.
let UUID = /#?\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g
let handled = (v: unknown): unknown =>
  typeof v == 'string'
    ? v.replace(
      UUID,
      (id) => '#' + id.replace(/[#-]/g, '').slice(0, 10),
    )
    : v

/** What of `sent` the row `got` does not hold: `entity` where there is no row,
 * else each component or property that differs. An id in text reads the same
 * whole or as its handle.
 *
 * ```ts
 * import { unlanded } from './move.ts'
 * import { equal } from '@yaks/testing'
 *
 * let sent = { entity: { eid: 'a' }, task: {}, doc: { title: 'Mend it' } }
 * equal(unlanded(sent), ['entity'])
 * equal(unlanded(sent, { ...sent, doc: { title: 'Mend' } }), ['doc.title'])
 * equal(unlanded(sent, sent), [])
 * ```
 */
export let unlanded = (sent: Bundle, got?: Bundle): string[] => {
  if (!got) return ['entity']
  return Object.entries(sent).filter(([c]) => c != 'entity').flatMap(
    ([c, row]) => {
      let had = got[c] as Comp | undefined
      if (!had) return [c]
      return Object.entries(row as Comp)
        .filter(([p, v]) => !same(handled(v), handled(had[p])))
        .map(([p]) => `${c}.${p}`)
    },
  )
}
