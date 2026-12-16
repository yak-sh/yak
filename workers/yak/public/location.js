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
  // A walled page (no origin of its own: a draft in its frame page) does for
  // its framer what the framer cannot do across the wall: draws itself,
  // outlines its screen, answers the Operator's screen calls, and says where
  // its pinned controls stand (@yaks/platform/framed-draft, from the page's
  // own `api/`, which a draft's link serves too).
  let walled = globalThis.origin == 'null'
  let at = page?.currentScript?.dataset?.yakAt || '/'
  let loading
  let load = () =>
    loading ??= import(
      new URL(at + 'api/_framed-draft.js', location.href).href
    ).catch((error) => {
      loading = undefined
      throw error
    })
  let to = (origin) => origin == 'null' ? '*' : origin
  // The picture and the outline each come back whether or not the other
  // could be made.
  let draw = async (id, origin) => {
    let seen = { 'yak-picture': id, image: null, summary: '' }
    try {
      let { pageImage, screenSummary } = await load()
      if (!id) return
      let [image, summary] = await Promise.allSettled([
        pageImage(page),
        screenSummary(page),
      ])
      for (let { reason } of [image, summary]) {
        if (reason) globalThis.reportError?.(reason)
      }
      seen = {
        ...seen,
        image: image.value ?? null,
        summary: summary.value ?? '',
      }
    } catch (error) {
      globalThis.reportError?.(error)
    }
    if (id) host.postMessage(seen, to(origin))
  }
  let answer = async (id, call, context, origin) => {
    let answered
    try {
      answered = await (await load()).answer(page, call, context)
    } catch (error) {
      globalThis.reportError?.(error)
      answered = {
        id: call?.id,
        error: 'The page could not answer this screen request.',
      }
    }
    host.postMessage({ 'yak-screen': id, answer: answered }, to(origin))
  }
  let soon
  let report = () => {
    soon ??= setTimeout(async () => {
      soon = undefined
      try {
        let { beneath } = await load()
        host.postMessage({ 'yak-beneath': beneath(page) }, '*')
      } catch (error) {
        globalThis.reportError?.(error)
      }
    }, 300)
  }
  addEventListener('message', (event) => {
    if (event.source != host) return
    if (event.data?.['yak-location'] === true) tell(event.origin)
    if (!walled || !page) return
    let id = event.data?.['yak-picture']
    if (typeof id == 'string') void draw(id, event.origin)
    let asked = event.data?.['yak-screen']
    if (typeof asked == 'string' && event.data.call) {
      void answer(asked, event.data.call, event.data.context, event.origin)
    }
  })
  if (walled && page) {
    addEventListener('load', report)
    addEventListener('resize', report)
    addEventListener('scroll', report, { capture: true, passive: true })
    new MutationObserver(report).observe(page.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    })
    report()
  }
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
