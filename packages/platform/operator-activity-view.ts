/** The Operator's Watching and Activity beside its chat: a card of rows
 * each, every row one line saying what the work did or found, how it stands
 * (the kit's dot, as the aside's helpers say it) and when, opening in place
 * to its whole report, drawn from its Markdown, and the conversation it
 * came from.
 * @module
 */
import { createElement as h } from 'react'
import { MarkdownInline } from '@yaks/markdown'
import { markdown } from '@yaks/session/prose'
import { Card, Rows, Stamp, Time } from '@yaks/ui/parts'
import { Disclosure } from '@yaks/ux'
import type { Activity, ActivityItem } from './operator-activity.ts'
import { APPROVE, chatPath } from './routes.ts'
import { Mark } from './work-standing.ts'

// An approval's link is an act: its button, not a line of text.
let approves = (href: string) =>
  URL.parse(href, 'https://x/')?.pathname == APPROVE

let Row = ({ row, space }: { row: ActivityItem; space: string }) =>
  h(
    Rows.Item,
    { id: row.id },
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
      row.open
        ? h(
          Rows.Meta,
          null,
          h('a', { href: chatPath(space, row.open) }, 'Open conversation'),
        )
        : null,
    ),
  )

let list = (title: string, rows: ActivityItem[], space: string) =>
  h(
    Card,
    { as: 'section', key: title },
    h(Card.Head, null, h(Card.Title, null, title)),
    h(Rows, null, rows.map((row) => h(Row, { row, space, key: row.id }))),
  )

export let ActivityLists = (
  { data, space }: { data: Activity; space: string },
) => [
  data.watching.length ? list('Watching', data.watching, space) : null,
  data.activity.length ? list('Activity', data.activity, space) : null,
]
