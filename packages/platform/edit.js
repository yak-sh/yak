// yaks.app's side-car. Signed-in readers can give feedback. A member who may
// write the app also gets the yak, the pencil that turns edit
// mode on, the person's friends, the gift that adds one and the Operator's
// chat (app-sidecar.ts, at the app's
// `./api/_sidecar.js`, which carries the side-car's look). It stands in the
// fixed corner the platform's scripts share (corner.js), which moves it off
// the app's own controls.
//
// Its tag says where the Operator's chat for this app is (`data-yak-edit`),
// whether the pencil sends changes for review (`data-yak-propose`),
// where a save's time is sent (`data-yak-interaction`), and where the app's
// own `api/` is when it is not under the mount (`data-yak-api`): the home
// app's at yaks.app, whose `/api/` is the platform's.
;(() => {
  // One side-car to a document, however many copies of this script run (a
  // page naming it from two releases).
  let once = Symbol.for('yaks.sidecar')
  if (document.documentElement[once]) return
  document.documentElement[once] = true
  let script = document.currentScript
  let at = script?.dataset.yakAt || ''
  let api = script?.dataset.yakApi || at
  let editable = !!script?.dataset.yakEdit
  let propose = script?.hasAttribute('data-yak-propose')
  let ask = script?.dataset.yakEdit || script?.dataset.yakChat ||
    'https://yaks.app/'
  let report = script?.dataset.yakInteraction
  let version = () =>
    document.documentElement.dataset.yakVersion || script?.dataset.yakVersion
  let host = document.createElement('yaks-sidecar')
  // A framed app's side-car is the screen's only one: it tells the page
  // around it, which puts its own away while the frame shows (public/frames.js).
  let framer = globalThis.parent
  // The platform's embedded friends and Operator panes already sit
  // inside the app's sidecar.
  if (!api && framer && framer != globalThis) return
  let drawn = () => {
    if (!framer || framer == globalThis) return
    let tell = (origin = '*') =>
      framer.postMessage({ 'yak-sidecar': true }, origin)
    addEventListener('message', (event) => {
      if (event.source == framer && event.data?.['yak-sidecar'] === true) {
        tell(event.origin)
      }
    })
    tell()
  }
  // Read against the page: this script is served from the platform, and an
  // import from it reads a relative address against its own.
  let file = script?.dataset.yakSidecar || '_sidecar.js'
  let sidecar = new URL((api ? api + 'api/' : '/') + file, location.href).href
  withBody(() =>
    import(sidecar).then(
      async ({ appSidecar, look, prepareSidecarFold, resolveSidecarFold }) => {
        if (script?.dataset.sidecarSave && !script.dataset.sidecarPerson) {
          await resolveSidecarFold?.(script)
          if (!script.dataset.sidecarPerson) return
        }
        // Filters and textures share the page's origin. Home has the site
        // files at its root, a hosted app under its mounted editor.
        let files = new URL(
          at && api === at ? at + '_web/assets/' : '/',
          document.baseURI,
        )
        let css = look.css.replaceAll(
          'url("_ui/',
          'url("' + files.href + '_ui/',
        )
        let root = shade(host, css)
        root.append(document.createRange().createContextualFragment(look.html))
        prepareSidecarFold?.(root, script)
        if (!inCorner(host)) return
        appSidecar({
          root,
          host,
          at,
          api,
          ask,
          report,
          version,
          editable,
          propose,
        })
        if (editable || script?.dataset.yakChat) drawn()
      },
    ).catch((error) => {
      // The reporter (report.js) hears it.
      if (document.visibilityState != 'hidden') globalThis.reportError?.(error)
    })
  )
})()
