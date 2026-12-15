/** A failure beside an action or across a page. @module */
import { createElement as h, type FunctionComponent } from 'react'
import type { Sheet } from './sheet.ts'
// @ts-types="./lucide.d.ts"
import alert from 'lucide/dist/esm/icons/circle-alert.mjs'
// @ts-types="./lucide.d.ts"
import close from 'lucide/dist/esm/icons/x.mjs'
import { el, type Part, type Props } from './el.ts'
import { Icon } from './Icon.ts'
import { Button } from './Button.ts'
import { Form } from './Form.ts'
import type { Colors, Specimen } from './theme.ts'

let Frame = el('div', 'ErrorNotice')
let Text = el('span', 'ErrorNotice_Text')
let Dismiss = el(Button, 'ErrorNotice_Dismiss')
let Slot: Part = el('div', 'ErrorNotice_Slot')

type ErrorNoticeProps = Props & { onDismiss?: () => void }

/** A page banner or action feedback in a floating or reserved slot. */
export let ErrorNotice: FunctionComponent<ErrorNoticeProps> & { Slot: Part } =
  Object.assign(
    (({ children, onDismiss, ...props }) =>
      h(
        Frame,
        { ...props, 'data-error-notice': '' },
        h(Icon, { of: alert, className: 'ErrorNotice_Mark' }),
        h(Text, { role: 'alert', 'data-error-text': '' }, children),
        h(Dismiss, {
          type: 'button',
          mod: 'quiet',
          'aria-label': 'Dismiss error',
          'data-tip': 'Dismiss error',
          'data-error-dismiss': '',
          hidden: !onDismiss,
          onClick: onDismiss,
        }, h(Icon, { of: close })),
      )) as FunctionComponent<ErrorNoticeProps>,
    { Slot },
  )

/** Update an existing notice in a DOM view. Give the notice text meant for
 * the person and send diagnostic details to the tracker at the catch. */
export let showError = (scope: Element | null, words = ''): void => {
  let text = scope?.querySelector<HTMLElement>('[data-error-text]')
  if (!text || text.textContent == words) return
  text.textContent = words
  let button = text.parentElement?.querySelector<HTMLButtonElement>(
    '[data-error-dismiss]',
  )
  if (button && words) {
    button.hidden = false
    button.onclick = () => showError(text.parentElement)
  }
}

export let description = 'A page failure or a failure beside its action.'

export let sheet = (c: Colors): Sheet => ({
  ErrorNotice: { row: true, spaced: true },
  ErrorNotice_Text: { fg: c.negative },
  ErrorNotice_Slot: { col: true },
  ErrorNotice_Dismiss: { hidden: true },
})

// As wide as a dialog's line, so a notice beside it wraps as it would there.
let wide = { inlineSize: '20rem', maxInlineSize: '100%' }

export let specimens = (): Specimen[] => [[
  'Page error banner',
  h(ErrorNotice, null, 'People could not load. Refresh the page to try again.'),
], [
  'Notice in an overlay',
  h(
    ErrorNotice,
    { mod: 'float', onDismiss: () => {} },
    'The invitation could not be sent. Try again.',
  ),
], [
  'Error above the button',
  h(
    'div',
    { style: { paddingBlockStart: '4rem' } },
    h(
      ErrorNotice.Slot,
      { mod: 'above' },
      h(ErrorNotice, null, 'The message could not be sent. Try again.'),
    ),
    h(Button, { type: 'button' }, 'Send'),
  ),
], [
  'Error at the end of an action row',
  h(
    'div',
    { style: { paddingBlockEnd: '4rem', textAlign: 'end' } },
    h(Button, { type: 'button' }, 'Disconnect'),
    h(
      ErrorNotice.Slot,
      { mod: 'end', style: { marginInlineStart: 'auto' } },
      h(ErrorNotice, null, 'Disconnect failed. Try again.'),
    ),
  ),
], [
  'Error beside an action',
  h(
    'div',
    {
      style: { ...wide, paddingBlockEnd: 'calc(4lh + var(--gap))' },
    },
    h('span', null, 'Send invitation'),
    h(
      ErrorNotice.Slot,
      null,
      h(ErrorNotice, null, 'The invitation could not be sent. Try again.'),
    ),
  ),
], [
  'Error at the foot of a dialog',
  h(
    Form,
    { style: wide },
    h(Form.Actions, null, h(Button, { type: 'button' }, 'Save')),
    h(
      ErrorNotice.Slot,
      { mod: 'reserved' },
      h(
        ErrorNotice,
        null,
        'Changes could not be saved. Check the address and try again.',
      ),
    ),
  ),
]]
