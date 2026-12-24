/** The Composer for feedback on a translation, which edit mode
 * (./edit-mode.ts) clones into a review out of the page's side-car. */
import { createElement as h, type ReactElement } from 'react'
import { Composer } from '@yaks/ui/Composer'

export let translationNote = (): ReactElement =>
  h(
    'template',
    { 'data-translation-note': '' },
    h(
      Composer,
      { as: 'form' },
      h(Composer.Field, {
        lines: true,
        placeholder: 'Translation note',
        'aria-label': 'Translation note',
        maxLength: 1000,
        required: true,
      }),
      h(Composer.Send, {
        type: 'submit',
        'aria-label': 'Send translation note',
      }, 'Send'),
    ),
  )
