/**
 * A panel: a sheet over the page it covers, what is behind it dimmed, its
 * title or tabs and a close button over a body that scrolls when it is long. On
 * a touch screen held upright it rises from the foot, where the thumbs are;
 * otherwise it stands in the middle. It covers its nearest positioned
 * ancestor and keeps its size while it is open: as wide as its body says, and
 * `--tall` tall, or as tall as there is room for.
 *
 * `Panel_Content` is one body, with `Panel_Native` holding a node its owner
 * fills itself. A panel with tabs is `Panel-tabs`; a narrow one shows only the
 * face of a tab that is not showing. Opening, closing and its keys are
 * `@yaks/ux/panel`'s.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import { block, type Part, type Props } from './el.ts'
import { Body } from './Body.ts'
import { Button } from './Button.ts'
import { Head } from './Head.ts'
import { Keycap } from './Keycap.ts'
import { Tabs } from './Tabs.ts'
import type { Colors, Specimen } from './theme.ts'

/** The panel and its pieces. */
export let Panel:
  & Part
  & Record<
    | 'Sheet'
    | 'Head'
    | 'Title'
    | 'Tabs'
    | 'TabLabel'
    | 'Content'
    | 'Native',
    Part
  >
  & { Close: Part } = Object.assign(
    block('section', 'Panel', {
      Sheet: 'div',
      Head,
      Title: 'h2',
      Tabs,
      TabLabel: 'span',
      Content: Body,
      Native: 'div',
    }),
    {
      // Drawn here rather than as a piece of the block, so it keeps Button's
      // own variants.
      Close: (props: Props) =>
        h(Button, { mod: 'quiet', ...props, className: 'Panel_Close' }),
    },
  )

/** What it is, in a line. */
export let description =
  'A sheet over the page, its title or tabs over a body that scrolls.'

/** A terminal lays it out in the flow. */
export let sheet = (_c: Colors): Sheet => ({
  Panel_Head: { row: true, spaced: true },
})

// A panel covers what holds it, so a specimen gives it a place of its own.
// It is sized by what holds it, never by what it holds.
let place = {
  position: 'relative',
  height: '14rem',
  width: '34rem',
  maxWidth: '100%',
}
let close = () => h(Panel.Close, { type: 'button' }, 'Close')
let body = (words: ReactNode) =>
  h(Panel.Content, null, h(Panel.Native, null, words))

/** A titled panel, and one with tabs. */
export let specimens = (): Specimen[] => [
  [
    'Panel',
    h(
      Panel,
      { style: place, 'aria-label': 'Map' },
      h(
        Panel.Sheet,
        null,
        h(Panel.Head, null, h(Panel.Title, null, 'Map'), close()),
        body(
          Array.from(
            { length: 8 },
            (_, i) => h('p', { key: i }, `The valley, and road ${i + 1}.`),
          ),
        ),
      ),
    ),
  ],
  [
    'Panel-tabs',
    h(
      Panel,
      { mod: 'tabs', style: place, 'aria-label': 'Hero' },
      h(
        Panel.Sheet,
        null,
        h(
          Panel.Head,
          null,
          h(
            Panel.Tabs,
            { role: 'tablist' },
            h(
              Tabs.Tab,
              { mod: 'on', role: 'tab', type: 'button' },
              h('span', { 'aria-hidden': true }, '◆'),
              h(Panel.TabLabel, null, 'Quests'),
              h(Keycap, null, 'J'),
            ),
            h(
              Tabs.Tab,
              { role: 'tab', type: 'button' },
              h('span', { 'aria-hidden': true }, '✦'),
              h(Panel.TabLabel, null, 'Skills'),
              h(Tabs.Badge, null),
            ),
          ),
          close(),
        ),
        body('One quest followed.'),
      ),
    ),
  ],
  [
    'Panel_Subtitle',
    h(
      Panel,
      { style: place, 'aria-label': 'Guide' },
      h(
        Panel.Sheet,
        null,
        h(Panel.Head, null, h(Panel.Title, null, 'Guide'), close()),
        h(Panel.Title, { className: 'Panel_Subtitle' }, 'Weather and seasons'),
        body('Rain fills the wells.'),
      ),
    ),
  ],
]
