/** The feedback tab and the pane it opens in a Sidecar. @module */
import { createElement as h, type ReactNode } from 'react'
import { item, pane, Sidecar } from '@yaks/ui/Sidecar'
import { Dock } from '@yaks/ui/Dock'
import { Icon } from '@yaks/ui/Icon'
// @ts-types="@yaks/ui/lucide"
import bug from 'lucide/dist/esm/icons/bug.mjs'
import { FEEDBACK } from './sidecar.ts'

/** The button that starts a report. */
export let feedbackTab = (): ReactNode =>
  item({
    name: FEEDBACK,
    label: 'Send feedback',
    face: h(Icon, { of: bug }),
  })

/** Kept out of the page image, including any draft or earlier messages. */
export let feedbackPane = (): ReactNode =>
  h(
    Sidecar.Pane,
    {
      id: pane(FEEDBACK),
      role: 'tabpanel',
      mod: 'tall',
      hidden: true,
      'aria-label': 'Feedback and support',
      'data-pane': FEEDBACK,
      'data-first-field': '.Composer_Field',
      'data-private': '',
      'data-replay-block': '',
    },
    h(Sidecar.Head, { title: 'Send feedback' }),
    h(Dock.Body, { role: 'status' }, 'Opening feedback…'),
  )
