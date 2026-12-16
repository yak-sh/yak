// A framed app reports its own address and title; its parent cannot read across origins.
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
  addEventListener('message', (event) => {
    if (event.source == host && event.data?.['yak-location'] === true) {
      tell(event.origin)
    }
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
