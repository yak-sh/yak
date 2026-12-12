// The upload pages share the kit’s file picker. The PDF form sends through
// the platform’s form door. A custom book posts directly to PrintBound.
import { upload } from '@yaks/forms/file'
import { drops, type Page } from '@yaks/ui/drop-browser'
import { sending } from './sending.ts'

drops(window as unknown as Page)

let form = document.querySelector<HTMLFormElement>('form[data-send]')
if (form) {
  sending(form, {
    fetch: (url, init) => fetch(url, init),
    upload,
    now: Date.now,
  })
}
