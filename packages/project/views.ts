/**
 * The `./views` facet: the pages this package offers a browsing app's
 * sidebar, each a list of what its query finds (@yaks/browse destinations):
 * the projects work is filed under, and the boards that are saved searches
 * over it. Also the owner's home page, `home`: what waits on them,
 * as @yaks/dashboard's Updates.
 *
 * ```ts
 * import { places } from '@yaks/project/views'
 * places.map((p) => p.label) // ['Projects', 'Saved searches']
 * ```
 *
 * @module
 */

import type { Line } from '@yaks/ui/SideNav'
// @ts-types="@yaks/ui/lucide"
import Bell from 'lucide/dist/esm/icons/bell.mjs'
// @ts-types="@yaks/ui/lucide"
import Folder from 'lucide/dist/esm/icons/folder.mjs'
// @ts-types="@yaks/ui/lucide"
import Bookmark from 'lucide/dist/esm/icons/bookmark.mjs'
import type { Bundle, Io } from '@yaks/inspect'
import { accepted } from '@yaks/task'

type Edge = { from: string; to: string }

/** What `home` says of one open task or decision: the fields of an Update
 * (@yaks/dashboard) it fills. */
export type Waiting = {
  eid: string
  at: string
  needs: boolean
  unread: boolean
  dismissed: boolean
  subject: string
  words: string
  choices?: { label: string; description: string }[]
  recommended?: string
  task?: boolean
  deadline?: string
  blocks?: string[]
}

let str = (b: Bundle, comp: string, prop: string): string =>
  String((b[comp] as Record<string, unknown> | undefined)?.[prop] ?? '')

// Open work assigned to one person, but for ideas nobody has accepted.
let asked = (owner: string, io: Io) =>
  accepted(io.vocab, `.task.status=open,wip&.filed.assignee=${owner}`)

// What waits on a task: the open work that requires it, by name.
let blockers = (io: Io, ids: string[]): Map<string, string[]> => {
  let edges = io.ask(
    ids.length ? { edges: `.requires&.edge.to=${ids.join(',')}&?edge` } : {},
  ).edges?.rows ?? []
  let ends = edges.flatMap((e) => e.edge ? [e.edge as Edge] : [])
  let from = [...new Set(ends.map((e) => e.from))]
  let tasks = io.ask(
    from.length
      ? { waiting: `.entity.eid=${from.join(',')}&.task.status=open,wip&?doc` }
      : {},
  ).waiting?.rows ?? []
  let names = new Map(tasks.map((t) => [t.entity.eid, str(t, 'doc', 'title')]))
  let held = new Map<string, string[]>()
  for (let { from, to } of ends) {
    let name = names.get(from)
    if (name) held.set(to, [...held.get(to) ?? [], name])
  }
  return held
}

// One open task or decision, as the card it is drawn as.
let update = (b: Bundle, blocks: string[] | undefined): Waiting => {
  let title = str(b, 'doc', 'title')
  let decision = b.decision as
    | { question?: string; choices?: Waiting['choices']; recommended?: string }
    | undefined
  return {
    eid: b.entity.eid,
    at: str(b, 'created', 'at'),
    needs: true,
    unread: false,
    dismissed: false,
    subject: title,
    ...decision
      ? {
        words: decision.question || title,
        choices: decision.choices,
        recommended: decision.recommended,
      }
      : {
        words: str(b, 'doc', 'body'),
        task: true,
      },
    deadline: str(b, 'deadline', 'on') || undefined,
    blocks,
  }
}

/** The owner's home page, Updates: a card for each open task or decision
 * assigned to them, most urgent first, the sidebar saying how many wait. */
export let home = {
  label: 'Updates',
  icon: Bell,
  empty: 'Nothing is waiting on you.',
  /** The cards, or none while the store has not answered. A hook. */
  updates: (owner: string, io: Io): Waiting[] | undefined => {
    let tasks = io.ask({
      tasks: `${
        asked(owner, io)
      }&.order=queue&?doc&?decision&?deadline&?created&?task`,
    }).tasks
    // A refused read is said, never drawn as nothing waiting.
    if (tasks?.error) throw new Error(tasks.error)
    let rows = tasks?.rows ?? []
    let blocks = blockers(io, rows.map((r) => r.entity.eid))
    return tasks?.ready
      ? rows.map((r) => update(r, blocks.get(r.entity.eid)))
      : undefined
  },
  waiting: (
    e: Bundle,
    io: Io,
    away?: Set<string>,
  ): number | undefined => {
    let but = away?.size ? `&.entity.eid!=${[...away].join(',')}` : ''
    let got = io.ask({ asks: `${asked(e.entity.eid, io)}${but}&.count` }).asks
    return got?.ready && !got.error ? got.count : undefined
  },
}

/** The order a list of open tasks reads in (./queue.ts): the order to take
 * them up. */
export let ranking = 'queue'

/** The sidebar's pages, each listing what its query finds. */
export let places: Line[] = [
  {
    href: '/projects',
    label: 'Projects',
    icon: Folder,
    needs: ['project'],
    page: {
      query: '.project !archived * .order=doc.title',
      makes: { kind: 'project' },
    },
  },
  {
    href: '/searches',
    label: 'Saved searches',
    icon: Bookmark,
    needs: ['board'],
    page: { query: '.board *', makes: { kind: 'board', name: 'saved search' } },
  },
]
