import { createElement as h } from 'react'
import type { Activity, ActivityItem } from './operator-activity.ts'
import { chatPath } from './routes.ts'

let list = (
  title: string,
  rows: ActivityItem[],
  space: string,
) =>
  h(
    'section',
    null,
    h('h3', null, title),
    h(
      'ul',
      { className: 'Rows' },
      rows.map((row) =>
        h(
          'li',
          { className: 'Rows_Item', id: row.id, key: row.id },
          h(
            'details',
            null,
            h(
              'summary',
              null,
              row.title,
              row.state && row.state != row.title ? ` · ${row.state}` : null,
              row.at ? ' · ' : null,
              row.at
                ? h(
                  'time',
                  { dateTime: row.at },
                  row.at.replace('T', ' ').slice(0, 16) + ' UTC',
                )
                : null,
            ),
            row.detail ? h('p', null, row.detail) : null,
            row.open
              ? h(
                'a',
                { href: chatPath(space, row.open) },
                'Open conversation',
              )
              : null,
          ),
        )
      ),
    ),
  )

export let ActivityLists = (
  { data, space }: { data: Activity; space: string },
) => [
  data.watching.length ? list('Watching', data.watching, space) : null,
  data.activity.length ? list('Activity', data.activity, space) : null,
]
