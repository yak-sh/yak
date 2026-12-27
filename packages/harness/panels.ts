import { Scroll } from '@yaks/tui'
import { compactCount } from './numbers.ts'
import { hideCompletedChild, sessionTree } from './tree.ts'
/** Sidebar contributions: one graph read and one renderer, added as one row. */
import { type ComponentType, createElement as h, Fragment } from 'react'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { contextTokens } from '@yaks/model/vocab'
import type { Local } from './local.ts'
import { indicator } from './status.ts'

/** The parts of the agent the UI calls; a test can supply just these. */
export type UIAgent =
  & Pick<
    Local,
    | 'start'
    | 'send'
    | 'taskEntry'
    | 'sessions'
    | 'children'
    | 'tasks'
    | 'transcript'
    | 'line'
    | 'entry'
  >
  & Partial<
    Pick<
      Local,
      | 'models'
      | 'personas'
      | 'selectModel'
      | 'archive'
      | 'authorizeMCP'
      | 'runtime'
      | 'control'
      | 'transcriptWindow'
      | 'usage'
      | 'entrySource'
    >
  >

/** The selection state and graph accessors passed to every panel. */
export type Context = {
  agent: UIAgent
  session?: Eid
  sessions: Bundle[]
  select?: (row: { id: string; session?: string }) => void
  active?: boolean
  sidebar?: string
  showSettled?: boolean
  showArchived?: boolean
  browse?: boolean
  page?: string
  canBack?: boolean
}
/** A panel's data stays in bundles, not in a second model of the graph. */
export type Panel = {
  title: string
  titleClass?: string
  scrollable?: boolean
  fit?: boolean
  /** Metric id of the viewport used for selection paging. */
  selectionViewport?: string
  selectable?: (
    ctx: Context,
    rows: Bundle[],
  ) => { id: string; session?: string }[]
  read: (ctx: Context) => Bundle[] | Promise<Bundle[]>
  Render: ComponentType<Context & { rows: Bundle[] }>
}

/** Hide settled delegated sessions; a selected child stays reachable. */
export let visibleSessions = (
  rows: Bundle[],
  session?: Eid,
  showSettled = false,
): Bundle[] =>
  rows.filter((b) =>
    showSettled || b.entity.eid == session || !b.spawned ||
    !hideCompletedChild(b)
  )

/** Compact generated identifiers without truncating meaningful session names. */
export let shortSessionId = (id: string): string => id.slice(0, 8)

export let sessionLine = (b: Bundle) => {
  let session = b.session as Comp
  let title = session.title || (b.doc as Comp | undefined)?.title
  let name = session.id && session.id != b.entity.eid ? String(session.id) : ''
  let label = title ? String(title) : name
  return label
    ? label + ' [' + shortSessionId(b.entity.eid) + ']'
    : shortSessionId(b.entity.eid)
}
/** How a session reads in the sidebar: its indicator, then its name or short
 * id, and never its status in words, which the indicator already shows. */
export let SessionLabel = ({ b }: { b: Bundle }) =>
  h(Fragment, null, indicator(b), ' ', sessionLine(b))

/** The stock sidebar. Add a contribution by adding one row to this list. */
export let panels: Panel[] = [
  {
    title: 'Sessions',
    selectionViewport: 'session-tree',
    selectable: (ctx, rows) => [
      { id: 'new' },
      { id: 'browse' },
      ...sessionTree(rows, {
        selected: ctx.session,
        showSettled: ctx.showSettled,
        showArchived: ctx.showArchived,
      }).map(({ bundle }) => ({
        id: bundle.entity.eid,
        session: bundle.entity.eid,
      })),
      ...ctx.browse && rows.length >= 20 ? [{ id: 'older' }] : [],
      ...ctx.canBack ? [{ id: 'newer' }] : [],
    ],
    scrollable: true,
    read: (c) => c.sessions,
    Render: (
      {
        rows,
        session,
        sidebar,
        active,
        showSettled,
        showArchived,
        browse,
        canBack,
        select,
      },
    ) => {
      let tree = sessionTree(rows, {
        selected: session,
        showSettled,
        showArchived,
      })
      return h(
        Scroll,
        {
          id: 'session-tree',
          grow: '1',
          follow: false,
          keyboard: false,
          scrollbar: true,
          reveal: Math.max(
            0,
            tree.findIndex((r) => r.bundle.entity.eid == (sidebar ?? session)) +
              2,
          ),
        },
        h(
          'div',
          null,
          h(
            'div',
            {
              className: (sidebar ?? session ?? 'new') == 'new'
                ? (active ? 'Selection_Active' : 'Session_Selected')
                : 'Muted',
              fill: '1',
              onClick: () => select?.({ id: 'new' }),
            },
            'New session',
          ),
          h(
            'div',
            {
              className: sidebar == 'browse' && active
                ? 'Selection_Active'
                : 'Muted',
              fill: '1',
              onClick: () => select?.({ id: 'browse' }),
            },
            browse ? 'Close session browser' : 'Browse sessions',
          ),
          ...tree.map(({ bundle: b, prefix }) =>
            h(
              'div',
              {
                key: b.entity.eid,
                onClick: () =>
                  select?.({ id: b.entity.eid, session: b.entity.eid }),
                fill: '1',
                className: (sidebar ?? session) == b.entity.eid
                  ? (active ? 'Selection_Active' : 'Session_Selected')
                  : '',
              },
              h('span', { className: 'Muted' }, prefix),
              h(SessionLabel, { b }),
            )
          ),
          browse && rows.length >= 20
            ? h(
              'div',
              {
                className: 'Muted',
                fill: '1',
                onClick: () => select?.({ id: 'older' }),
              },
              'Next page',
            )
            : null,
          browse && canBack
            ? h(
              'div',
              {
                className: 'Muted',
                fill: '1',
                onClick: () => select?.({ id: 'newer' }),
              },
              'Previous page',
            )
            : null,
        ),
      )
    },
  },
  {
    title: 'Context usage',
    fit: true,
    read: (c) =>
      c.session
        ? c.agent.usage
          ? c.agent.usage(c.session)
          : c.agent.transcript(c.session)
        : [],
    Render: ({ rows }) => {
      // Transcript order includes a fork's inherited prefix. Sequence numbers
      // alone need not be monotonic across that boundary; never sum requests.
      let usage = rows.findLast((b) => b.ask && b.usage)?.usage as
        | Comp
        | undefined
      let tokens = (value: unknown) =>
        typeof value == 'number' && Number.isFinite(value) && value >= 0
          ? compactCount(value)
          : undefined
      let context = tokens(contextTokens(usage))
      let output = tokens(usage?.output_tokens)
      let cached = tokens(usage?.cached_tokens)
      return h(
        'div',
        null,
        h(
          'div',
          { wrap: '1' },
          context === undefined
            ? 'Context: unavailable'
            : 'Context: ' + context + ' tokens',
        ),
        output === undefined
          ? null
          : h('div', null, 'Output: ' + output + ' tokens'),
        cached === undefined
          ? null
          : h('div', null, 'Cached: ' + cached + ' tokens'),
      )
    },
  },
]
