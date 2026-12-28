// How a task's state reads, in every interface: one word, its status. A
// portable @yaks/render renderer, so a terminal prints the word (@yaks/text)
// and a browser styles it by its class (@yaks/react).
//
// The status is computed, never stored: it is read through the ladder the
// vocabulary the view was chosen by declares (./words.ts `statusOf`). A read
// carries the value its store derived, and the reading falls back to it where
// the bundle lacks the marks, so a task read as `.task` alone still says done.
// A bundle built by hand may carry neither, which is why this matches the
// component rather than a status.
//
// Beside it, as the inspector draws them, a task's page (./inspect.ts).

import { parse } from '@yaks/query/core'
import type { View } from '@yaks/inspect'
import type { Line, Makes } from '@yaks/ui/SideNav'
// @ts-types="@yaks/ui/lucide"
import ListChecks from 'lucide/dist/esm/icons/list-checks.mjs'
import { define, type Registry } from '@yaks/render'
import { loadVocab } from '@yaks/vocab/runtime'
import { TASK } from './comp.ts'
import { isProposal } from './proposal.ts'
import { statusOf } from './words.ts'

// A backend that says no vocabulary has none of the ladder to read by.
let none = loadVocab([])

/** `Status` for a task: `open`, `proposed` while it waits to be accepted,
 * `done`, `cancelled`, or a rung another package adds. */
export let views: Registry = define([
  {
    view: 'Status',
    match: parse(`.${TASK}`),
    render: (b, h, ctx) => {
      let stands = statusOf(ctx.vocab ?? none, b) ?? 'open'
      let status = stands == 'open' && isProposal(b) ? 'proposed' : stands
      return h('span', { class: `Status Status-${status}` }, status)
    },
  },
])

// The inspector asks for its domain pages; a portable printer never does.
export let inspectViews = async (): Promise<View[]> => {
  let [page, all] = await Promise.all([
    import('./inspect.ts'),
    import('./overview.ts'),
  ])
  return [...page.inspectViews, ...all.overviewViews]
}

/** What a list of them offers to make, beside the Tasks page's own. */
export let makes: Makes[] = [{ kind: 'decision' }, { kind: 'goal' }]

/** The page the sidebar offers: the open tasks and the goals. */
export let places: Line[] = [
  {
    href: '/tasks',
    label: 'Tasks',
    icon: ListChecks,
    needs: ['task'],
    page: {
      view: 'Tasks.Page',
      search: 'Tasks.Search',
      makes: { kind: 'task' },
    },
  },
]
