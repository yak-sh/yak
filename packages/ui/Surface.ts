/** Shared painting primitives. Compose a part from one of these to inherit
 * its skin's surface, edge and interaction without knowing that skin. */
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import type { Colors, Specimen, Style } from './theme.ts'
import type { Sheet } from './sheet.ts'

/** A flat surface, an elevated surface, a press and an input well, and the
 * head and foot of one, each ruled off from what it holds. A `Bar` and a
 * `Sill` are a head and a foot that what scrolls passes under: ruled off
 * only while something is under them (Surface.css). */
export let Surface:
  & Part
  & Record<
    'Raised' | 'Press' | 'Well' | 'Head' | 'Foot' | 'Bar' | 'Sill',
    Part
  > = Object
    .assign(el('section', 'Surface'), {
      Raised: el('div', 'Surface_Raised'),
      Press: el('button', 'Surface_Press'),
      Well: el('input', 'Surface_Well'),
      Head: el('header', 'Surface_Head'),
      Foot: el('footer', 'Surface_Foot'),
      Bar: el('header', 'Surface_Head Surface_Bar'),
      Sill: el('footer', 'Surface_Foot Surface_Bar'),
    })

/** `look`, one of these surfaces, in `tag` unless it is given another
 * element: `tagged(Surface.Raised, 'aside')` is a part whose root is a
 * raised surface and an aside. */
export let tagged = (look: Part, tag: string): Part => ({ as, ...props }) =>
  h(look, { ...props, as: as ?? tag })

/** Page and sidebar tabs keep the same hit area while the selection
 * fades in behind their contents. */
export let navigationTab = (part: Part): Part => ({ children, ...props }) =>
  h(
    part,
    props,
    h('span', { className: 'Surface_Selection', 'aria-hidden': 'true' }),
    children,
  )

export let description =
  'Shared surfaces: flat, raised, pressed and inset. Pencil draws a thing: its outline and the rule between its parts, and the edge of a bar while content is scrolled under it. A fine line sits between like things.'
export let sheet = (c: Colors): Sheet => ({
  Surface_Selection: { hidden: true },
  Surface: { bg: c.card },
  Surface_Raised: { bg: c.card },
  Surface_Press: { fg: c.text, bg: c.card },
  Surface_Well: { fg: c.text, bg: c.surface },
})

/** Text inputs and textareas have a recessed face on native screens too. */
export let well = (c: Colors): Style => ({
  color: c.text,
  backgroundColor: c.surface,
  boxShadow: 'inset 0 2px 4px #24190f33',
})
export let bare: Style = {
  borderWidth: 0,
  backgroundColor: 'transparent',
  boxShadow: 'none',
}

/** The primitives beside one another, without a component-specific skin. */
export let specimens = (): Specimen[] => [
  ['Surface', h(Surface, {}, 'Flat surface')],
  ['Surface.Raised', h(Surface.Raised, {}, 'Raised surface')],
  ['Surface.Press', h(Surface.Press, { type: 'button' }, 'Press')],
  [
    'Surface.Well',
    h(Surface.Well, { placeholder: 'Write a note…', value: 'Input well' }),
  ],
  [
    'Surface.Raised, Head, Foot',
    h(
      Surface.Raised,
      { style: { display: 'grid' } },
      h(Surface.Head, { style: { padding: '.5rem .75rem' } }, 'Head'),
      h('p', { style: { margin: 0, padding: '.75rem' } }, 'What it holds'),
      h(Surface.Foot, { style: { padding: '.5rem .75rem' } }, 'Foot'),
    ),
  ],
  [
    'Surface.Bar, Sill over what scrolls',
    h(
      Surface,
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          height: '12rem',
          timelineScope: '--under',
        },
      },
      h(Surface.Bar, { style: { padding: '.5rem .75rem' } }, 'A bar'),
      h(
        'div',
        {
          style: {
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            padding: '.75rem',
            scrollTimeline: '--under block',
          },
        },
        ...lines.map((l) =>
          h('p', { key: l, style: { margin: '0 0 .5rem' } }, l)
        ),
      ),
      h(Surface.Sill, { style: { padding: '.5rem .75rem' } }, 'A message box'),
    ),
  ],
]

// What scrolls under the bars in the specimen.
let lines = [
  'What a bar sits over scrolls under it,',
  'and the bar is ruled off from it,',
  'so a line never runs on beneath it',
  'without an edge to pass under.',
  'Scroll this pane to see it pass',
  'under the head above',
  'and the foot below.',
]
