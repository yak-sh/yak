/**
 * What stays one press away over every page, pinned to the window's foot at
 * its right: a `Launcher` saying what is in it at a glance (`Faces`, a few
 * small initials, and a `Badge`), the `Panel` it opens over the page without
 * leaving it, and a `Toast`, a quiet word beside the launcher about what just
 * came. The panel is a popover: the launcher names it in `popovertarget`,
 * and it stays open as the page under it changes. It is a raised surface, as
 * everything floating over a page is, and its toast a press. Its `Head`
 * holds what it is and what closes it, its `Body` scrolls, and its `Foot`
 * holds what is typed; the head and foot are ruled off from the body
 * (Surface.Head, Surface.Foot), and the rows in the body a fine line apart.
 *
 * Wider than a phone the panel floats over the page's corner above the
 * launcher, a card wide. At a phone's width it takes the screen, a `Layer`
 * sliding up from the foot as it opens, and `Launcher-bar` is the launcher
 * as a page's bar wears it, where a phone keeps it in sight instead; `Here`
 * is a dot on it saying someone is in.
 *
 * @module
 */
import type { Sheet } from '@yaks/tui/theme'
import { createElement as h } from 'react'
import { block, type Part } from './el.ts'
import { Badge } from './Badge.ts'
import { Button } from './Button.ts'
import { Dot } from './Dot.ts'
import { Field } from './Field.ts'
import { Identity } from './Identity.ts'
import { layer } from './Layer.ts'
import { Rows } from './Rows.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

/** The dock, its launcher and the panel it opens. */
export let Dock:
  & Part
  & Record<
    | 'Launcher'
    | 'Faces'
    | 'Face'
    | 'Word'
    | 'Panel'
    | 'Head'
    | 'Title'
    | 'Body'
    | 'Foot'
    | 'Toast'
    | 'Here',
    Part
  > = block('div', 'Dock', {
    Launcher: Button,
    Faces: 'span',
    Face: Identity.Avatar,
    Word: 'span',
    Panel: layer((p) => h(Surface.Raised, { ...p, as: 'section' })),
    Head: Surface.Head,
    Title: 'div',
    Body: 'div',
    Foot: Surface.Foot,
    Toast: Surface.Press,
    Here: 'span',
  })

/** What it is, in a line. */
export let description =
  'A launcher pinned to the corner, and the panel it opens over any page.'

/** A terminal lays it out in the flow: the launcher a row, the panel a
 * column under it. */
export let sheet = (c: Colors): Sheet => ({
  Dock: { col: true },
  Dock_Launcher: { row: true, spaced: true },
  Dock_Faces: { row: true },
  Dock_Panel: { col: true, gap: true },
  Dock_Head: { row: true, spaced: true, bold: true },
  Dock_Body: { col: true, gap: true },
  Dock_Toast: { fg: c.muted },
})

// Two friends in the panel's body, a fine line between them.
let friends = h(
  Rows,
  { as: 'ul' },
  [['ada', 'Ada Lovelace', 'Active just now'], [
    'bo',
    'Bo Peterson',
    'Lunch?',
  ]].map(([person, name, note]) =>
    h(
      Rows.Item,
      { as: 'li', key: person },
      h(
        Identity,
        null,
        h(Identity.Avatar, { person }, name[0]),
        h(
          Identity.Text,
          null,
          h(Identity.Name, null, name),
          h(Identity.Note, null, note),
        ),
      ),
    )
  ),
)
let still = { position: 'relative', inset: 'auto', display: 'grid' } as const

// The panel as it was drawn before it wore the pencil rule: a
// hairline round it and under its head, a soft shadow, rounder corners.
let hairline = '1px solid var(--border2)'
let before = h(
  'section',
  {
    className: 'Dock_Panel',
    style: {
      ...still,
      height: 'auto',
      border: hairline,
      borderRadius: 'calc(var(--radius) * 3)',
      background: 'var(--card)',
      boxShadow: 'var(--shadow)',
    },
  },
  h(
    'header',
    { className: 'Dock_Head', style: { borderBottom: hairline } },
    h(Dock.Title, null, 'Friends'),
  ),
  h(Dock.Body, null, friends),
  h(
    'footer',
    { className: 'Dock_Foot', style: { borderTop: hairline } },
    'Add a friend',
  ),
)

// The same panel in the kit's own parts: a pencil outline on its hatch, its
// head and foot ruled off in pencil, the hairlines between friends fine.
let after = h(
  Dock.Panel,
  { style: { ...still, height: 'auto' } },
  h(Dock.Head, null, h(Dock.Title, null, 'Friends')),
  h(Dock.Body, null, friends),
  h(Dock.Foot, null, 'Add a friend'),
)

/** The dock, a chat in it, its launchers, the three presence states, and
 * the panel before and after it wore the pencil rule. */
export let specimens = (): Specimen[] => [[
  'Dock, Launcher, Faces, Panel',
  h(
    Dock,
    { style: { position: 'relative', inset: 'auto' } },
    h(
      Dock.Panel,
      { style: { position: 'relative', inset: 'auto', display: 'grid' } },
      h(
        Dock.Head,
        null,
        h(Dock.Title, null, 'Friends'),
        h(Button, { mod: 'quiet' }, 'Add'),
        h(Button, { mod: 'quiet' }, 'Close'),
      ),
      h(Dock.Body, null, 'Ann, online now'),
      h(
        Dock.Foot,
        null,
        h(Field, { placeholder: 'Write to Ann…', 'aria-label': 'Message' }),
      ),
    ),
    h(
      Dock.Launcher,
      null,
      h(
        Dock.Faces,
        null,
        h(Dock.Face, { person: 'ada' }, 'A'),
        h(Dock.Face, { person: 'bo' }, 'B'),
      ),
      h(Dock.Word, null, 'Friends'),
      h(Badge, null, '2'),
    ),
    h(Dock.Toast, null, h('b', null, 'Ann'), ': Lunch?'),
  ),
], [
  'Dock Panel, Foot',
  h(
    Dock.Panel,
    { style: { position: 'relative', inset: 'auto', display: 'grid' } },
    h(Dock.Head, null, h(Dock.Title, null, 'Ann')),
    h(Dock.Body, null, 'Lunch?'),
    h(
      Dock.Foot,
      null,
      h(Field, { placeholder: 'Message Ann…', 'aria-label': 'Message Ann' }),
    ),
  ),
], [
  'Dock, Launcher-bar',
  h(
    Dock.Launcher,
    { mod: 'bar' },
    'Friends',
    h(Dot, { mod: 'positive', className: 'Dock_Here Dock_Presence' }),
    h(Badge, null, '2'),
  ),
], [
  'Dock, Launcher-bar, Presence away',
  h(
    Dock.Launcher,
    { mod: 'bar' },
    'Friends',
    h(Dot, { mod: 'caution', className: 'Dock_Here Dock_Presence' }),
  ),
], [
  'Friend presence',
  h(
    'div',
    { style: { display: 'flex', flexWrap: 'wrap', gap: '1rem' } },
    [['Active', 'positive'], ['Away', 'caution'], ['Offline', 'offline']].map(
      ([label, mod]) =>
        h(
          'span',
          {
            key: mod,
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: '.4rem',
            },
          },
          h(Dot, { mod, className: 'Dock_Presence', 'aria-hidden': 'true' }),
          label,
        ),
    ),
  ),
], [
  'Panel, before: a hairline round a thing',
  before,
], [
  'Panel, after: pencil round a thing, fine between like things',
  after,
]]
