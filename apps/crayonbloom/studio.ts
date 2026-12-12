/** The studio's page script: the studio (studio/run.ts), run in this
 * browser's document with its draft desk. */
import { photoPicker } from '@yaks/print/photo-client'
import { recovery } from './recovery.ts'
import { run } from './studio/run.ts'

let { router } = await import(
  new URL('./api/client.js', document.baseURI).href
)

await run({
  document,
  location,
  routes: router({
    legacy: (fragment: string) =>
      /^(?:new(?:\/|$)|book\/)/.test(fragment)
        ? 'studio/' + fragment
        : undefined,
  }),
  fetch,
  FormData,
  photoPicker,
  recovery,
})
