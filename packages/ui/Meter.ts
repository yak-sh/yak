/**
 * How much of a whole is used: a bar of `width` cells that `value` (0 to 1)
 * fills, and `mark`, where given, a point on it to read the fill against,
 * such as how far through its window a budget would be at an even pace.
 * `<Meter value={0.42} mark={0.3} />`. A fill past its mark is `over`. A
 * terminal paints the bar in characters; a browser hides them and draws a
 * rounded track from the `--value` and `--mark` the bar carries, with the mark
 * a tick and the part past it in the caution colour. A part that shows a state
 * sets the fill's colour with `--meter-fill`.
 *
 * Given a `label`, or words as children, it is `Meter-worded`: a taller track
 * with its words over the fill, in a row in the middle, for a quantity read at
 * a glance such as health. The words are `label value/max` unless children
 * say something else, and `label` is what is heard either way. A caller sets
 * how tall it is with `--meter-tall`, and its words' colour and lift off the
 * fill with `--meter-label` and `--meter-lift`.
 * `<Meter label='Health' value={72} max={100} />`.
 *
 * A value that changes every frame is given as a signal: the meter is drawn
 * once, then writes its fill, numbers and what is heard into its own element as
 * the signal changes.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import {
  createElement as h,
  type FunctionComponent,
  useLayoutEffect,
  useRef,
} from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

let Bar: Part & Record<'Fill' | 'Label' | 'Mark' | 'Rest', Part> = block(
  'span',
  'Meter',
  { Fill: 'span', Label: 'span', Mark: 'span', Rest: 'span' },
)

// Eighths of a cell, for the fill's last one.
let EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']

let clamp = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0))

/**
 * The cells a fill draws, and the cell its mark falls in.
 *
 * ```ts
 * import { cells } from './Meter.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(cells(0.5, 4), '██')
 * equal(cells(0.3, 4), '█▎')
 * ```
 */
export let cells = (value: number, width: number): string => {
  let eighths = Math.round(clamp(value) * width * 8)
  return '█'.repeat(Math.floor(eighths / 8)) + EIGHTHS[eighths % 8]
}

/** A value that says when it changes, as a signal does. */
export type Live = {
  peek: () => number
  subscribe: (heard: (value: number) => void) => () => void
}

/** What a meter is drawn with: its value and mark, from 0 to `max`, how many
 * cells wide it is, the words that name it, and anything a part takes. */
export type MeterProps = Props & {
  value?: number | Live
  max?: number
  mark?: number
  width?: number
  label?: string
}

type Cell = { part: Part; mod?: string; text: string }

// What a value draws: what is heard of it, its cells and its default words.
let face = (
  given: number,
  { max = 1, mark: at_, width = 16, label }: MeterProps,
) => {
  let limit = Number.isFinite(max) ? Math.max(0, max) : 0
  let amount = Number.isFinite(given) ? Math.max(0, Math.min(limit, given)) : 0
  let value = limit ? amount / limit : 0
  let mark = at_ == null ? undefined : clamp(limit ? at_ / limit : 0)
  let n = [...cells(value, width)].length
  let line = [...cells(value, width).padEnd(width, '·')]
  let at = mark == null ? -1 : Math.min(width - 1, Math.floor(mark * width))
  let over = mark != null && value > mark
  // The cells from one place to another: the filled ones, then the rest.
  let span = (from: number, to: number): Cell[] => [
    {
      part: Bar.Fill,
      mod: over ? 'over' : undefined,
      text: line.slice(from, Math.min(to, n)).join(''),
    },
    { part: Bar.Rest, text: line.slice(Math.max(from, n), to).join('') },
  ]
  return {
    limit,
    amount,
    value,
    mark: mark ?? 0,
    marked: at >= 0,
    over,
    words: `${label} ${amount}/${limit}`,
    cells: at < 0 ? span(0, width) : [
      ...span(0, at),
      { part: Bar.Mark, text: '│' },
      ...span(at + 1, width),
    ],
  }
}

// Write a new value into a meter already drawn. A renderer that keeps a text
// node keeps it: its data changes where it stands.
let follow = (bar: HTMLElement, given: number, props: MeterProps) => {
  let now = face(given, props)
  let write = (e: Element, text: string) => {
    let node = e.firstChild as Text | null
    if (!node) e.textContent = text
    else if (node.data != text) node.data = text
  }
  bar.style.setProperty('--value', `${now.value}`)
  bar.setAttribute('aria-valuenow', `${now.amount}`)
  if (props.label == null && props.children == null) {
    bar.setAttribute('aria-valuetext', `${Math.round(now.value * 100)}%`)
  }
  bar.classList.toggle('Meter-over', now.over)
  now.cells.forEach((cell, i) => {
    let e = bar.children[i]
    if (cell.part == Bar.Fill) {
      e.classList.toggle('Meter_Fill-over', now.over)
    }
    write(e, cell.text)
  })
  if (props.children == null && props.label != null) {
    write(bar.children[now.cells.length], now.words)
  }
}

/** A bar, filled to its value, with its mark and its words. */
export let Meter: FunctionComponent<MeterProps> = (props) => {
  let {
    value: given = 0,
    max,
    mark,
    width = 16,
    label,
    children,
    mod,
    style,
    elRef,
    ...rest
  } = props
  let live = typeof given == 'object' ? given : undefined
  let node = useRef<HTMLElement | null>(null)
  let latest = useRef(props)
  latest.current = props
  useLayoutEffect(
    () => live?.subscribe((v) => follow(node.current!, v, latest.current)),
    [live, max, mark, width, label],
  )
  let now = face(typeof given == 'object' ? given.peek() : given, props)
  let worded = label != null || children != null
  return h(
    Bar,
    {
      role: 'meter',
      'aria-label': label,
      'aria-valuemin': 0,
      'aria-valuemax': now.limit,
      'aria-valuenow': now.amount,
      'aria-valuetext': worded ? undefined : `${Math.round(now.value * 100)}%`,
      ...rest,
      elRef: live ? node : elRef,
      mod: [
        mod,
        worded ? 'worded' : undefined,
        now.marked ? 'marked' : undefined,
        now.over ? 'over' : undefined,
      ].flat(),
      style: {
        '--value': now.value,
        '--mark': now.mark,
        '--width': width,
        ...style as object,
      },
    },
    // A live bar keeps its empty cells, to be written into.
    ...now.cells.filter((cell) => live || cell.text).map((cell) =>
      h(cell.part, cell.mod ? { mod: cell.mod } : {}, cell.text)
    ),
    // A space after a terminal's bar; a browser lays the words over the fill.
    ...worded ? [' ', h(Bar.Label, {}, children ?? now.words)] : [],
  )
}

/** What it is, in a line. */
export let description =
  'How much of a whole is used: a bar its value fills, with a mark to read it against.'

/** In a terminal the fill is the accent, past its mark it needs watching,
 * and what is left is dim. */
export let sheet = (c: Colors): Sheet => ({
  Meter_Fill: { fg: c.accent },
  'Meter_Fill-over': { fg: c.caution },
  Meter_Mark: { fg: c.text, bold: true },
  Meter_Rest: { fg: c.dim },
})

/** Empty, a fill with no mark, one short of its mark, one past it, a full
 * one past it, a fill in a state's colour, and two with words. */
export let specimens = (): Specimen[] => [
  ['Meter', h(Meter, { value: 0 })],
  ['Meter', h(Meter, { value: 0.85 })],
  ['Meter-marked', h(Meter, { value: 0.19, mark: 0.3 })],
  ['Meter-over', h(Meter, { value: 0.62, mark: 0.4 })],
  ['Meter-over', h(Meter, { value: 1, mark: 0.75 })],
  [
    'Meter --meter-fill',
    h(Meter, {
      value: 0.25,
      width: 10,
      style: { '--meter-fill': 'var(--positive)' },
    }),
  ],
  [
    'Meter-worded',
    h(Meter, {
      label: 'Health',
      value: 72,
      max: 100,
      style: { width: '14rem' },
    }),
  ],
  [
    'Meter-worded, words of its own',
    h(
      Meter,
      { label: 'Garden toad', value: 31, max: 48, style: { width: '14rem' } },
      'Garden toad, level 7',
    ),
  ],
]
