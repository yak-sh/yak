/** A date's shared face: its age, its day, its moment, or how long since it, with the
 * full timestamp in a kit tooltip.
 * @module
 */
import { createElement as h, type FunctionComponent } from 'react'
import type { Clock } from '@yaks/fp'
import { useNow } from './clock.ts'
import type { H } from '@yaks/render'
import type { Sheet } from './sheet.ts'
import { type Props } from './el.ts'
import { type Face, said, tip } from './relative.ts'
import { MOVES } from './interaction.ts'
import type { Colors, Specimen } from './theme.ts'
export { DrawnAt, useNow } from './clock.ts'

/** The moment and, for a controlled rendering, the clock it is read against.
 * `written` says its day instead of its age, `exact` its day and clock on the
 * reader's own clock, `lasting` how long it has been since, and `short` its age
 * in a letter (`2d ago`), or an exact moment without its year. */
export type TimeProps = Props & Face & {
  clock?: Clock
  at?: string | null
}

/** The kit face through a portable renderer's hyperscript. */
export let time = <N>(
  h: H<N>,
  {
    at,
    now,
    written,
    exact,
    lasting,
    short,
    timeZone,
    clock: _clock,
    title: _title,
    className,
    elRef,
    ...props
  }: TimeProps,
): N | null => {
  let face = { now, written, exact, lasting, short, timeZone }
  let full = at ? tip(at, face) : ''
  return at && full
    ? h('time', {
      ...props,
      ...elRef ? { ref: elRef } : {},
      class: ['Time', className, props.class].filter(Boolean).join(' '),
      dateTime: at,
      'data-zone': timeZone,
      tabIndex: props.tabIndex ?? 0,
      'data-tip': full,
      'data-relative': written || exact || lasting ? undefined : '',
      'data-exact': exact && !written ? '' : undefined,
      'data-lasting': lasting ? '' : undefined,
      // A duration counts up by itself, every second.
      [MOVES]: lasting ? '' : undefined,
      'data-short': short && !written && !lasting ? '' : undefined,
    }, said(at, face))
    : null
}

/** A moment in words, focusable so its tooltip is available by keyboard. A
 * duration is read every second, an age every minute. */
export let Time: FunctionComponent<TimeProps> = (props) => {
  let now = useNow(props.clock, props.lasting ? 1000 : 60_000)
  return time(h, { ...props, now: props.now ?? now })
}

/** What it is, in a line. */
export let description =
  'An ago date, a day, an exact moment or a duration, with its full timestamp in a tooltip.'
/** The surrounding line owns its size and colour. */
export let sheet = (_c: Colors): Sheet => ({})
/** An age, a written date, an exact moment, a duration and a short age. */
export let specimens = (): Specimen[] => [
  [
    'Time',
    h(Time, {
      at: '2026-11-06T15:42:00Z',
      now: 1794238920000,
      timeZone: 'UTC',
    }),
  ],
  [
    'Time, written',
    h(Time, {
      at: '2026-11-06T15:42:00Z',
      now: 1794238920000,
      timeZone: 'UTC',
      written: true,
    }),
  ],
  [
    'Time, exact',
    h(Time, {
      at: '2026-11-06T15:42:00Z',
      timeZone: 'UTC',
      exact: true,
    }),
  ],
  [
    'Time, exact, short',
    h(Time, {
      at: '2026-11-06T15:42:00Z',
      timeZone: 'UTC',
      exact: true,
      short: true,
    }),
  ],
  [
    'Time, lasting',
    h(Time, {
      at: '2026-11-09T15:38:48Z',
      now: 1794238920000,
      timeZone: 'UTC',
      lasting: true,
    }),
  ],
  [
    'Time, short',
    h(Time, {
      at: '2026-11-06T15:42:00Z',
      now: 1794238920000,
      timeZone: 'UTC',
      short: true,
    }),
  ],
]
