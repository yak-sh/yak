import { createElement as h } from 'react'
import { Button } from './Button.ts'
import type { Native, Specimen } from './theme.ts'
import type { Sheet } from './sheet.ts'
import { block, type Part } from './el.ts'

/** A control shown on subject hover or keyboard focus. Place `Subject` and
 * `Control` as adjacent children of `Reveal`, in that order. Give `Control` room beside
 * the subject: its padding holds hover once shown, but only the control's
 * child should perform an action. Use `mod: 'held'` on `Control` to keep it
 * shown during an interaction. Expanded buttons and open popovers hold it
 * automatically. Provide a touch alternative for hover-only actions. */
export let Reveal: Part & Record<'Subject' | 'Control', Part> = block(
  'div',
  'Reveal',
  { Subject: 'div', Control: 'div' },
)

export let sheet = (): Sheet => ({})

/** A native host has no hover, so only a held control shows. */
export let native = (): Native => ({
  Reveal_Control: { display: 'none' },
  'Reveal_Control-held': { display: 'flex' },
})

export let description = 'Controls revealed on hover or keyboard focus.'

/** The subject reveals a button; the space around the button holds hover. */
export let specimens = (): Specimen[] => [[
  'Reveal, hover the subject or Tab to the control',
  h(
    Reveal,
    { style: { display: 'flex', maxInlineSize: '20rem' } },
    h(Reveal.Subject, { style: { flex: 1, padding: '.5rem' } }, 'Recipe box'),
    h(
      Reveal.Control,
      { style: { padding: '.5rem' } },
      h(Button, { type: 'button', mod: 'quiet' }, 'Edit'),
    ),
  ),
], [
  'Reveal_Control-held',
  h(
    Reveal,
    {},
    h(Reveal.Subject, {}, 'Recipe box'),
    h(
      Reveal.Control,
      { mod: 'held' },
      h(Button, { type: 'button', mod: 'quiet' }, 'Edit'),
    ),
  ),
]]
