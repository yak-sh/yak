/** The note accompanying a highlighted control or region. @module */
import { createElement as h } from 'react'
import { Button } from './Button.ts'
import { el, type Part } from './el.ts'
import type { Sheet } from './sheet.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'

/** The target keeps its own layout. The note floats beside it. */
export let Highlight: Part = el(Surface.Raised, 'Highlight')
export let description =
  'An outline around a control or region, with an optional note.'

export let sheet = (c: Colors): Sheet => ({
  Highlight: { fg: c.text, bg: c.surface, wrap: true },
})

export let specimens = (): Specimen[] => [
  ['Highlighted control', h(Button, { 'data-yak-highlight': '' }, 'Details')],
  ['Note', h(Highlight, null, 'Open Details to see the full report.')],
]
