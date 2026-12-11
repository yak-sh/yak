/**
 * The sign-in card's passkeys in the browser (./passkeys.ts): its "Sign in
 * with a passkey" button, and the passkeys the address field's autofill
 * offers (@yaks/passkey/browser), bound on each page that has them.
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { leaving, PAGE } from '@yaks/ui/navigate'
import { bind } from '@yaks/passkey/browser'

let start = (doc: Document = document) => {
  let each = () => {
    if (!doc.querySelector('form[data-passkey]')) return
    let stop = bind(doc)
    leaving(doc).addEventListener('abort', stop, { once: true })
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
