// Keep the kit dialog's frame mounted while the live store refreshes its body.
import { Modal } from '@yaks/ui/parts'
import { createElement as h } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

export let mountDialog = (mount, close) => {
  let dialog, title, body
  let root = createRoot(mount)
  flushSync(() =>
    root.render(h(
      Modal,
      { id: 'message-dialog', 'aria-labelledby': 'message-dialog-title' },
      h(
        Modal.Body,
        null,
        h(Modal.Head, {
          titleId: 'message-dialog-title',
          title: 'Review message',
          close: { onClick: close },
        }),
        h(Modal.Main, { id: 'message-dialog-body' }),
      ),
    ))
  )
  dialog = mount.querySelector('#message-dialog')
  title = mount.querySelector('#message-dialog-title')
  body = mount.querySelector('#message-dialog-body')
  return { dialog, title, body }
}
