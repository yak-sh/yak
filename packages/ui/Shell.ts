/**
 * An app's frame: a sidebar of places beside the one page you are on. The
 * `Side` holds the app's `Brand`, a `Find` box around its search (an `Icon`
 * and a bare `Field`), and an `Item` per place, each an `Icon` and a `Label`
 * with an optional `Count`; the place you are on wears `Item-on`, and a place
 * something dragged would land in, `Item-over`. The `Main`
 * column is the page: its `Bar` (a `Menu` for the sidebar where the window is
 * narrow, the page's `Title`, which an `Icon` may lead, then its `Tools`,
 * whatever the page offers) over the `Body`, which scrolls. Where the window
 * is narrow the tools take a line of their own under the title, and scroll
 * sideways when they outrun it.
 *
 * An `Aside` after the `Main` column is what sits at the page's right (what
 * is happening, lists beside a conversation): a pane of its own height that
 * scrolls apart from the page, so the page centers in the width left beside
 * it. A `Grip` just before it is its edge, which a person drags to resize
 * it (@yaks/ux/resize); it is `--shell-aside` wide, between `--shell-aside-min`
 * and `--shell-aside-max`.
 * Set `Shell-shut` or check a box in the bar's `AsideFold` to slide the
 * aside away and give its width back to the page. When space is tight, the
 * `AsideOpen` and `AsideClose` links take its place. The aside slides over
 * the page while the address targets it or its contents, starting at
 * `--shell-aside-top`. A second `Pane` beside it needs more room, so the
 * aside switches to this layout sooner.
 *
 * A phone-width window folds the sidebar away: `Menu` shows, and `Shell-open`
 * slides the sidebar over the page with a `Shade` behind it that a press on
 * closes. A terminal lays the sidebar beside the page always, by its sheet,
 * and has no menu. `Shell-sheet` lays the page on a sheet rather than the
 * floor; the paper the page lies on is `--floor` either way. `Shell-float`
 * takes the bar's paint away at a phone's width: the body runs the window's
 * whole height and the bar's controls float over it, what scrolls beneath
 * them blurred under a veil of the floor. A host that wears it writes
 * `floatScript()` (./shell-float.ts) right after the bar, so the body keeps
 * clear of a bar of any height.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { Search } from './Search.ts'
import { Surface } from './Surface.ts'
import { block, type Part } from './el.ts'
import { withContents } from './container.ts'
import { Button } from './Button.ts'
import { Close } from './IconButton.ts'
import { Check } from './Check.ts'
import { Field } from './Field.ts'
import { layer } from './Layer.ts'
import type { Colors, Specimen } from './theme.ts'

let Base = block('div', 'Shell', {
  Side: 'nav',
  Brand: 'a',
  Find: 'div',
  Item: 'a',
  Icon: 'span',
  Glyph: 'svg',
  Label: 'span',
  Count: 'span',
  Shade: 'button',
  Main: 'div',
  Bar: Surface.Bar,
  Menu: 'span',
  Title: 'div',
  Tools: 'div',
  Body: 'div',
  Content: 'div',
  Grip: 'div',
  Aside: layer('aside', 'right'),
  AsideFold: 'form',
  AsideOpen: 'a',
  AsideClose: 'a',
  Pane: layer('section', 'right'),
})

/** The frame. */
export let Shell:
  & Part
  & Record<
    | 'Side'
    | 'Brand'
    | 'Find'
    | 'Item'
    | 'Icon'
    | 'Glyph'
    | 'Label'
    | 'Count'
    | 'Shade'
    | 'Main'
    | 'Bar'
    | 'Menu'
    | 'Title'
    | 'Tools'
    | 'Body'
    | 'Content'
    | 'Grip'
    | 'Aside'
    | 'AsideFold'
    | 'AsideOpen'
    | 'AsideClose'
    | 'Pane',
    Part
  > = Object.assign(Base, {
    Aside: withContents(Base.Aside),
  })

/** What it is, in a line. */
export let description =
  'An app’s frame: a sidebar of places beside the one page you are on.'

/** The sidebar a framed column beside the page, a place to a line, where you
 * are in the accent; the page's bar a line over its body. */
export let sheet = (c: Colors): Sheet => ({
  Shell: { row: true, grow: true },
  Shell_Side: { col: true, width: 24, border: 'Shell_Edge' },
  Shell_Brand: { block: true, bold: true, fg: c.text, gap: true },
  Shell_Find: { block: true, gap: true },
  Shell_Item: { block: true, spaced: true, fg: c.text },
  'Shell_Item-on': { fg: c.accent, bold: true },
  'Shell_Item-over': { fg: c.accent, underline: true },
  Shell_Icon: { hidden: true },
  Shell_Count: { fg: c.muted },
  Shell_Shade: { hidden: true },
  Shell_Main: { col: true, grow: true },
  Shell_Bar: { row: true, spaced: true },
  Shell_Menu: { hidden: true },
  Shell_Title: { bold: true, fg: c.text, grow: true, ellipsis: true },
  Shell_Tools: { row: true, spaced: true },
  Shell_Body: { grow: true, wrap: true },
  Shell_Grip: { hidden: true },
  Shell_Aside: { col: true, width: 30, border: 'Shell_Edge' },
  Shell_AsideFold: { hidden: true },
  Shell_AsideOpen: { hidden: true },
  Shell_AsideClose: { hidden: true },
  Shell_Pane: { col: true, grow: true },
  Shell_Edge: { fg: c.border2 },
})

let { Side, Brand, Find, Item, Icon, Label, Count, Main, Bar, Title, Body } =
  Shell
let dot = h(Shell.Glyph, { width: 16, height: 16, viewBox: '0 0 16 16' }, [
  h('circle', { cx: 8, cy: 8, r: 5, fill: 'none', stroke: 'currentColor' }),
])
let place = (label: string, on?: boolean | 'over', count?: string) =>
  h(
    Item,
    { href: '#', mod: on == 'over' ? 'over' : on && 'on' },
    h(Icon, {}, dot),
    h(Label, {}, label),
    count && h(Count, {}, count),
  )

let example = (height: string) => ({
  style: { '--viewport-height': height, width: '54rem', maxWidth: '100%' },
})
let padded = { style: { padding: 'var(--gap)' } }

/** An app on its inbox, with two more places and a page, and beside the
 * page what sits beside it, open and put away. */
export let specimens = (): Specimen[] => [
  [
    'Shell, variants, empty Aside',
    h(
      Shell,
      { mod: ['open', 'sheet'], style: { height: '10rem' } },
      h(Shell.Shade, { 'aria-label': 'Close navigation' }),
      h(
        Shell.Main,
        {},
        h(
          Shell.Bar,
          {},
          h(Shell.Menu, {}, 'Menu'),
          h(Shell.Title, {}, 'Overview'),
          h(Shell.Tools, {}, h(Search, { label: 'Search this page' })),
        ),
        h(Shell.Body, padded, h(Shell.Content, {}, 'The page content.')),
      ),
      h(Shell.Aside, null),
    ),
  ],
  [
    'Shell, Side, Brand, Find, Item, Item-on, Item-over, Icon, Label, Count, Main, Bar, Title, Body, Grip, Aside',
    h(
      Shell,
      example('18rem'),
      h(
        Side,
        {},
        h(Brand, { href: '#' }, 'Yak'),
        h(
          Find,
          {},
          h(Icon, {}, dot),
          h(Field, { mod: 'bare', placeholder: 'Search' }),
        ),
        place('Inbox', true, '3'),
        place('Projects', 'over'),
        place('Sessions'),
      ),
      h(
        Main,
        {},
        h(Bar, {}, h(Title, {}, 'Inbox')),
        h(Body, padded, h('p', {}, 'The page you are on.')),
      ),
      h(Shell.Grip, {
        role: 'separator',
        tabIndex: 0,
        'aria-orientation': 'vertical',
        'aria-label': 'Resize what is beside the page',
      }),
      h(Shell.Aside, {}, h('p', padded, 'Beside the page.')),
    ),
  ],
  [
    "Shell-float, at a phone's width",
    h(
      Shell,
      {
        ...example('14rem'),
        mod: 'float',
        style: { ...example('14rem').style, width: '22rem', contain: 'paint' },
      },
      h(
        Main,
        {},
        h(Bar, {}, h(Title, {}, 'Inbox'), h(Button, {}, 'New')),
        h(
          Body,
          padded,
          ...Array.from(
            { length: 12 },
            (_, i) => h('p', {}, `Line ${i + 1} passes under the bar.`),
          ),
        ),
      ),
    ),
  ],
  [
    'Shell-shut, Aside',
    h(
      Shell,
      { ...example('8rem'), mod: 'shut' },
      h(Main, {}, h(Body, padded, h('p', {}, 'The page, in the whole width.'))),
      h(Shell.Aside, {}, h('p', {}, 'Put away.')),
    ),
  ],
  [
    'Shell with a second Pane, AsideFold, AsideOpen, AsideClose',
    h(
      Shell,
      {
        id: 'shell-example',
        style: { ...example('12rem').style, contain: 'paint' },
      },
      h(
        Main,
        {},
        h(
          Bar,
          {},
          h(Title, {}, 'Inbox'),
          h(
            Shell.AsideFold,
            {},
            h(Check, {}, h(Check.Input, { type: 'checkbox' }), 'Hide details'),
          ),
          h(
            Shell.AsideOpen,
            { as: Button, href: '#shell-example-aside' },
            'Details',
          ),
          h(Shell.AsideClose, { as: Close, href: '#shell-example' }),
        ),
        h(Body, padded, 'Messages'),
      ),
      h(
        Shell.Aside,
        { id: 'shell-example-aside' },
        h('p', padded, 'Message details'),
        h(Shell.AsideClose, { as: Close, href: '#shell-example' }),
      ),
      h(Shell.Pane, padded, 'Preview'),
    ),
  ],
]
