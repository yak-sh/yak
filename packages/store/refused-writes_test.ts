import { mint } from '@yaks/graph'
import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { review } from './refused-writes.ts'

test('closing unsaved changes keeps the edited correction on reopen', () => {
  let { document } = parseHTML('<html><head></head><body></body></html>')
  let panel = review(document, {
    pending: () => [{
      key: 'write',
      state: 'refused',
      sent: {
        entities: [{ entity: { eid: mint() }, doc: { title: 'Original' } }],
      },
    }],
    forget: () => Promise.resolve(),
  }, () => Promise.resolve())
  let dialog = document.querySelector('dialog')!
  Object.defineProperty(dialog, 'open', {
    get: () => dialog.hasAttribute('open'),
  })
  dialog.showModal = () => dialog.setAttribute('open', '')
  dialog.close = () => dialog.removeAttribute('open')

  panel.open()
  let input = dialog.querySelector('textarea')!
  input.value = 'Correction in progress'
  dialog.querySelector<HTMLButtonElement>('button[aria-label=Close]')!.click()
  equal(dialog.open, false)

  panel.open()
  equal(dialog.querySelector('textarea')?.value, 'Correction in progress')
  panel.close()
})
