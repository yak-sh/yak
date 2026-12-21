/** The weekly meter chart and its hourly values beside tallied spend. */
import { createElement as h } from 'react'
import { More, Section, Table } from '@yaks/ui'
import {
  type History,
  historyNote,
  observed,
  pointOf,
  spendIn,
  stamp,
} from './history.ts'

let Chart = ({ hours }: Pick<History, 'hours'>) =>
  h(
    'svg',
    {
      viewBox: '0 0 336 52',
      width: '100%',
      height: 90,
      preserveAspectRatio: 'none',
      'aria-hidden': true,
    },
    h('path', {
      d: 'M0 1H336 M0 51H336',
      stroke: 'currentColor',
      opacity: 0.25,
      vectorEffect: 'non-scaling-stroke',
    }),
    ...hours.flatMap(({ point }, i) =>
      !point ? [] : [h('rect', {
        key: i,
        x: i * 336 / hours.length,
        y: 50 - Math.min(100, Math.max(0, point.used)) * 0.48,
        width: Math.min(3, 336 / hours.length),
        height: 2,
        fill: 'currentColor',
      })]
    ),
  )

let Details = ({ hours, name }: Pick<History, 'hours' | 'name'>) =>
  h(
    More,
    {},
    h(More.Summary, {}, 'Hourly readings and spend'),
    h(
      More.Body,
      {},
      h(
        Table.Scroll,
        {},
        h(
          Table,
          {
            cols: ['', 'num', 'num'],
            'aria-label': `${name} hourly readings and spend`,
          },
          h(
            Table.Head,
            {},
            h(
              Table.Row,
              {},
              ...['UTC hour', 'Meter used', 'Tallied spend'].map((title) =>
                h(Table.Heading, { key: title }, title)
              ),
            ),
          ),
          h(
            Table.Body,
            {},
            ...observed(hours).map((hour) =>
              h(
                Table.Row,
                { key: hour.at },
                h(Table.Cell, { mod: 'prose' }, stamp(hour.at)),
                h(Table.Cell, { mod: 'num' }, pointOf(hour)),
                h(Table.Cell, { mod: 'num' }, spendIn(hour)),
              )
            ),
          ),
        ),
      ),
    ),
  )

export let MeterHistory = ({ history }: { history: History[] }) =>
  h(
    Section,
    { title: 'Weekly plan history' },
    !history.length
      ? h(
        Section.Sub,
        {},
        'No weekly plan-meter readings in the last seven days.',
      )
      : h(
        Section.Sub,
        {},
        `${stamp(history[0].hours[0].at)} to ${
          stamp(history[0].hours.at(-1)!.at)
        } UTC (hour starts). Chart scale: 0–100%. ${historyNote}`,
      ),
    ...history.map(({ account, name, hours }) =>
      h(
        Section,
        { key: account, title: name },
        h(Chart, { hours }),
        h(Details, { hours, name }),
      )
    ),
  )
