import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Modal } from '@yaks/ui/Modal'

/** A link that opens an entity over the current page when enhanced. */
export let entityLink = (href: string): {
  href: string
  'data-entity-popup': string
  'aria-haspopup': 'dialog'
} => ({
  href,
  'data-entity-popup': '',
  'aria-haspopup': 'dialog',
})

/** The markup an entity's detail route returns to the popup. */
export let EntityDetail = ({ title, children }: {
  title: string
  children: ReactNode
}): ReactElement => {
  let attrs: Record<string, string> = {
    'data-entity-detail': '',
    'data-entity-title': title,
  }
  return h('div', attrs, children)
}

/** The popup shell shared by all entity links in a document. */
export let EntityPopup = (): ReactElement =>
  h(
    Modal,
    { id: 'entity-popup', 'aria-labelledby': 'entity-popup-title' },
    h(Modal.Backdrop, {
      as: 'button',
      type: 'button',
      tabIndex: -1,
      'aria-label': 'Close details',
      'data-entity-close': '',
    }),
    h(
      Modal.Body,
      null,
      h(Modal.Head, {
        title: 'Details',
        titleId: 'entity-popup-title',
        // Its script focuses Close as the dialog opens: an `autofocus`
        // here would be refused, with an error in the console, on every
        // load of a page in a frame from another origin (the Operator's
        // chat in an app's side-car).
        close: { 'data-entity-close': '' },
      }),
      h(Modal.Main, { 'data-entity-content': '', 'aria-live': 'polite' }),
    ),
  )
