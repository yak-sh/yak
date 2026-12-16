// A framed app reports its own address and title, and draws itself when its
// parent asks; its parent cannot read across origins.
;(() => {
  let host = globalThis.parent
  if (!host || host == globalThis) return
  let page = globalThis.document
  let tell = (origin = '*') =>
    host.postMessage(
      page
        ? { 'yak-location': location.href, 'yak-title': page.title }
        : { 'yak-location': location.href },
      origin,
    )
  // The painter its pages' Operator panes use, from the app's own `api/`,
  // which a walled draft's link serves too (@yaks/platform/draft-frame).
  let at = page?.currentScript?.dataset?.yakAt || '/'
  let painting
  let paint = () =>
    painting ??= import(
      new URL(at + 'api/_operator-page-image.js', location.href).href
    ).catch((error) => {
      painting = undefined
      throw error
    })
  let draw = async (id, origin) => {
    let seen = { 'yak-picture': id, image: null, summary: '' }
    try {
      let { pageImage, screenSummary } = await paint()
      if (!id) return
      let [image, summary] = await Promise.all([
        pageImage(page),
        screenSummary?.(page) ?? '',
      ])
      seen = { ...seen, image, summary }
    } catch (error) {
      globalThis.reportError?.(error)
    }
    if (id) host.postMessage(seen, origin == 'null' ? '*' : origin)
  }
  addEventListener('message', (event) => {
    if (event.source != host) return
    if (event.data?.['yak-location'] === true) tell(event.origin)
    let id = event.data?.['yak-picture']
    if (typeof id == 'string' && page) void draw(id, event.origin)
  })
  for (let type of ['pageshow', 'popstate', 'hashchange']) {
    addEventListener(type, () => tell())
  }
  for (let key of ['pushState', 'replaceState']) {
    let move = history[key]
    history[key] = function (...args) {
      let result = Reflect.apply(move, this, args)
      tell()
      return result
    }
  }
  // A page that names itself after it loads, as an app's views do.
  let title = page?.querySelector('title')
  if (title) {
    new MutationObserver(() => tell()).observe(title, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  }
  tell()
})()
