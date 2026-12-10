// The send-your-book page's script: its form sent through the platform's
// form door, each file by @yaks/forms' upload (./sending.ts), and its file
// fields the kit's drop zones (@yaks/ui/drop-browser).
import { upload } from '@yaks/forms/file'
import { drops, type Page } from '@yaks/ui/drop-browser'
import { sending } from './sending.ts'

drops(window as unknown as Page)

sending(document.querySelector<HTMLFormElement>('form[data-send]')!, {
  fetch: (url, init) => fetch(url, init),
  upload,
  now: Date.now,
})
