/** The kit dialog for pages that draw their contents in the DOM. @module */
import css from './Modal.css' with { type: 'text' }
import dom from './ModalDOM.css' with { type: 'text' }
import { modalHead } from './modal-head.ts'

/** Fit an existing native dialog with the kit frame, card and close control. */
export let bindModal = (
  dialog: HTMLDialogElement,
  title: HTMLElement,
  close: () => void = () => dialog.close(),
): HTMLElement => {
  let doc = dialog.ownerDocument
  if (!doc.getElementById('yak-modal-sheet')) {
    let sheet = doc.createElement('style')
    sheet.id = 'yak-modal-sheet'
    sheet.textContent = css + '\n' + dom
    doc.head.prepend(sheet)
  }
  dialog.classList.add('Modal', 'Modal-dom')
  title.remove()
  let body = doc.createElement('section')
  body.className = 'Card Modal_Body'
  let head = modalHead(title, close)
  head.classList.add('Card_Head')
  let main = doc.createElement('div')
  main.className = 'Modal_Main'
  main.append(...dialog.childNodes)
  body.append(head, main)
  dialog.append(body)
  return main
}
