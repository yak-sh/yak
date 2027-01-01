import type { ReactNode } from 'react'
import { createElement as h } from 'react'
import type { TurnPart } from '@yaks/timing/operator'
import { linkedRow, listCard } from '@yaks/dashboard/page-parts'

let ms = (value: number | undefined) =>
  value == null ? '—' : `${Math.round(value).toLocaleString('en-US')} ms`

let detail = (part: TurnPart) =>
  [
    part.model,
    part.first == null ? '' : `first output ${ms(part.first)}`,
    part.last == null ? '' : `last text ${ms(part.last)}`,
    part.cache,
    part.cached == null ? '' : `${part.cached} cached`,
    part.uncached == null ? '' : `${part.uncached} uncached`,
    part.stages,
  ].filter(Boolean).join(' · ')

export let operatorTimingView = (
  parts: TurnPart[],
  path: string,
  selected?: string,
): ReactNode => {
  if (!parts.length) return h('p', {}, 'No turn timings have arrived.')
  if (!selected) {
    let latest = new Map<string, TurnPart>()
    for (let part of parts) {
      let was = latest.get(part.turn)
      if (!was || was.phase != 'first word' && part.phase == 'first word') {
        latest.set(part.turn, part)
      }
    }
    return listCard([...latest.values()].map((part) =>
      linkedRow(
        `${path}?turn=${part.turn}`,
        part.at,
        [
          part.phase == 'first word' ? `First word ${ms(part.ms)}` : part.phase,
          part.space,
        ].filter(Boolean).join(' · '),
        undefined,
        {
          'data-row': JSON.stringify({
            created: { at: part.at },
            turn: {
              space: part.space,
              phase: part.phase,
              first_word: part.phase == 'first word' ? part.ms : undefined,
            },
          }),
        },
      )
    ))
  }
  return h(
    'section',
    {},
    h('a', { href: path }, 'All Operator turns'),
    h('p', {}, selected),
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          [
            'Start (UTC)',
            'Part',
            'Duration',
            'Budget',
            'Model, tokens and stages',
          ].map(
            (title) => h('th', { key: title, scope: 'col' }, title),
          ),
        ),
      ),
      h(
        'tbody',
        {},
        parts.map((part, i) =>
          h(
            'tr',
            { key: i },
            h('td', {}, part.at),
            h('td', {}, [part.phase, part.name].filter(Boolean).join(' · ')),
            h('td', {}, ms(part.ms)),
            h('td', {}, ms(part.budget)),
            h('td', {}, detail(part)),
          )
        ),
      ),
    ),
    parts.length == 100 && h('p', {}, 'Showing the first 100 parts.'),
  )
}
