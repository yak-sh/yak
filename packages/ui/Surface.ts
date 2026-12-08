/** Shared painting primitives. Compose a part from one of these to inherit
 * its skin's surface, edge and interaction without knowing that skin. */
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import type { Sheet } from './sheet.ts'

/** A flat surface, an elevated surface, a press and an input well, and the
 * head and foot of one, each ruled off from what it holds. */
export let Surface:
  & Part
  & Record<'Raised' | 'Press' | 'Well' | 'Head' | 'Foot', Part> = Object
    .assign(el('section', 'Surface'), {
      Raised: el('div', 'Surface_Raised'),
      Press: el('button', 'Surface_Press'),
      Well: el('input', 'Surface_Well'),
      Head: el('header', 'Surface_Head'),
      Foot: el('footer', 'Surface_Foot'),
    })

/** `look`, one of these surfaces, in `tag` unless it is given another
 * element: `tagged(Surface.Raised, 'aside')` is a part whose root is a
 * raised surface and an aside. */
export let tagged = (look: Part, tag: string): Part => ({ as, ...props }) =>
  h(look, { ...props, as: as ?? tag })

export let description =
  'Shared surfaces: flat, raised, pressed and inset. Pencil draws a thing: its outline and the rule between its parts, such as the edge of every bar that content scrolls under. A fine line sits between like things.'
export let sheet = (c: Colors): Sheet => ({
  Surface: { bg: c.card },
  Surface_Raised: { bg: c.card },
  Surface_Press: { fg: c.text, bg: c.card },
  Surface_Well: { fg: c.text, bg: c.surface },
})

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
    'Surface.Head, Foot over what scrolls',
    h(
      Surface,
      { style: { display: 'flex', flexDirection: 'column', height: '12rem' } },
      h(Surface.Head, { style: { padding: '.5rem .75rem' } }, 'A bar'),
      h(
        'div',
        {
          style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '.75rem' },
        },
        ...lines.map((l) =>
          h('p', { key: l, style: { margin: '0 0 .5rem' } }, l)
        ),
      ),
      h(Surface.Foot, { style: { padding: '.5rem .75rem' } }, 'A message box'),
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
