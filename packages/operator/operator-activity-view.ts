import { parseUrl } from '@yaks/fp'
import { type Standing } from '@yaks/session/now'
import { Mark } from '@yaks/session/ui'
import type { ReactNode } from 'react'
/** The Operator's Watching and Activity beside its chat: a card of rows
 * each, every row one line saying what the work did or found, how it stands
 * (the kit's dot, as the aside's helpers say it) and when, opening in place
 * to its whole report, drawn from its Markdown, and the conversation it
 * came from.
 * @module
 */
import { createElement as h } from 'react'
import { onScreen } from '@yaks/render/screen'
import { MarkdownInline } from '@yaks/markdown'
import { markdown } from '@yaks/ui/prose'
import { Card, Rows, Stamp, Time } from '@yaks/ui/parts'
import { Disclosure } from '@yaks/ux'
import { ActionMenu, type Actions, menuOf } from '@yaks/ux/context-menu'
import type { Activity, ActivityItem } from './operator-activity.ts'
import { APPROVE, chatPath } from '@yaks/platform/routes'

// An approval's link is an act: its button, not a line of text.
let approves = (href: string) =>
  parseUrl(href, 'https://x/')?.pathname == APPROVE

/** What can be done with a row of Watching or Activity, declared once: its
 * own link and its menu (a right-click, a long press: @yaks/ux context-menu)
 * are drawn from it. Open the conversation it came from; copy its report. */
export let activityActions = (row: ActivityItem, space: string): Actions => ({
  open: row.open
    ? { label: 'Open conversation', href: chatPath(space, row.open) }
    : undefined,
  copy: { label: 'Copy report', copy: row.detail ?? row.title },
})

let Row = ({ row, space }: { row: ActivityItem; space: string }): ReactNode => {
  let actions = activityActions(row, space)
  let menu = `activity-menu-${row.id}`
  return h(
    Rows.Item,
    {
      id: row.id,
      ...onScreen(row.id, { eid: row.id, data: row }),
      ...menuOf(menu),
    },
    h(
      Disclosure,
      {
        mod: 'row',
        summary: [
          h(Mark, { standing: row.standing, key: 'mark' }),
          h(
            Rows.Name,
            { mod: 'line', key: 'says' },
            h(MarkdownInline, { source: row.title, flat: true }),
          ),
          row.at
            ? h(Stamp, { key: 'at' }, h(Time, { at: row.at, short: true }))
            : null,
        ],
      },
      row.about ? h(Rows.Meta, null, row.about) : null,
      // a fold is never empty: one with nothing else says its day
      !row.about && !row.detail && !row.open && row.at
        ? h(Rows.Meta, null, h(Time, { at: row.at, written: true }))
        : null,
      row.detail ? markdown(row.detail, { action: approves }) : null,
      actions.open
        ? h(
          Rows.Meta,
          null,
          h('a', { href: actions.open.href }, actions.open.label),
        )
        : null,
    ),
    h(ActionMenu, {
      id: menu,
      label: row.title,
      entity: { eid: row.id, title: row.title, space },
      actions,
    }),
  )
}

let list = (
  title: string,
  purpose: string,
  rows: ActivityItem[],
  space: string,
): ReactNode =>
  h(
    Card,
    {
      as: 'section',
      key: title,
      title,
      ...onScreen(title.toLowerCase(), { label: title, purpose }),
    },
    h(Rows, null, rows.map((row) => h(Row, { row, space, key: row.id }))),
  )

// Older watches described the person to the Operator. Address only a reader
// we can identify, preserving references to anyone else.
let addressed = (
  reader: string,
): (
  item: ActivityItem,
) => {
  title: string
  detail: string | undefined
  id: string
  about?: string
  at?: string
  standing: Standing
  open?: string
} => {
  let first = reader.split(/\s+/)[0]
  let words = (text: string) =>
    text.replace(
      /\b(when|once|if|after|until) ([^,\n]+?) (answers|replies|approves|declines|responds|confirms|decides|signs|has|is)\b/gi,
      (match, when, name, verb) => {
        if (name != first && name != reader) return match
        let action = verb == 'is'
          ? 'are'
          : verb == 'has'
          ? 'have'
          : verb == 'replies'
          ? 'reply'
          : verb.slice(0, -1)
        return `${when} you ${action}`
      },
    )
  return (item: ActivityItem) => ({
    ...item,
    title: words(item.title),
    detail: item.detail && words(item.detail),
  })
}

export let ActivityLists = (
  { data, space, reader }: {
    data: Activity
    space: string
    reader?: string | null
  },
): ReactNode[] => [
  list(
    'Watching',
    'Changes the Operator watches for and scheduled work. Open a row to see what triggers it and what happens next.',
    reader ? data.watching.map(addressed(reader.trim())) : data.watching,
    space,
  ),
  list(
    'Activity',
    'Recent work and reports from the Operator and its helpers. Open a row to read the report.',
    data.activity,
    space,
  ),
]
