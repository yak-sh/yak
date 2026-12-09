// The send-your-book page's script: its form sent through the platform's
// form door, each file by @yaks/forms' upload (./sending.ts).
import { upload } from '@yaks/forms/file'
import { sending } from './sending.ts'

sending(document.querySelector<HTMLFormElement>('form[data-send]')!, {
  fetch: (url, init) => fetch(url, init),
  upload,
  now: Date.now,
})
