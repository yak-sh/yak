// The studio page's script: the desk, started in this page with the browser's
// own. recovery.js is served beside the page and reaches the platform's draft
// desk from there, so its address is resolved as the page runs.
import { start } from './desk.ts'

let [{ recovery }, { router }] = await Promise.all([
  import(new URL('./recovery.js', document.baseURI).href),
  import(new URL('./api/client.js', document.baseURI).href),
])

await start(document.querySelector('#desk')!, {
  fetch: (url, init) => fetch(url, init),
  location,
  routes: router({
    legacy: (fragment: string) =>
      /^(?:new(?:\/|$)|book\/)/.test(fragment)
        ? 'studio/' + fragment
        : undefined,
  }),
  recovery,
})
