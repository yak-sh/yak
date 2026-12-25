/**
 * Asking ahead for what a press will need, before the press. A link names
 * an address to warm in `data-warm` (`WARM`); warming it is a HEAD, which
 * wakes what serves it and fills the edge's copy of a page kept there,
 * marked as a look ahead (`AHEAD`), so the server counts no visit for it.
 * The navigator (navigate.ts) warms the links of the pages it holds; a page
 * without the navigator warms its own with `warmAhead`.
 *
 * @module
 */

/** The header a page fetched ahead carries: the person has not opened it
 * yet, so the server reads it without doing what opening it does (marking
 * what it shows read, counting a view). Browsers' own prefetches say so in
 * `Sec-Purpose`, which a script cannot set. */
export let AHEAD = 'purpose'

/** Whether a request only looks ahead at a page (`AHEAD`, or a browser's
 * own prefetch), rather than a person opening it. */
/// lookingAhead(new Request('https://y.test/', { headers: { purpose: 'prefetch' } })) -> true
/// lookingAhead(new Request('https://y.test/')) -> false
export let lookingAhead = (req: Request): boolean =>
  /prefetch/.test(
    req.headers.get('sec-purpose') ?? req.headers.get(AHEAD) ?? '',
  )

/** A link's lightweight warm address, asked ahead of a press on it. */
export let WARM = 'data-warm'

/** What warming needs of the window around it. */
export type Warming = {
  fetch: typeof fetch
  location: { href: string; origin: string }
}

/** A function that warms one link's address (`WARM`), at most once in
 * `fresh` milliseconds, remembering the last `most` addresses. One of the
 * page's own origin says it looks ahead (`AHEAD`); another's can carry no
 * such header, so it goes without. */
export let warmer = (
  win: Warming,
  now: () => number,
  fresh = 10_000,
  most = 24,
): (link: Element) => void => {
  let warmed = new Map<string, number>()
  return (link) => {
    let path = link.getAttribute(WARM)
    if (!path) return
    // Against the page's `<base>`, as a press of the link resolves.
    let to = new URL(path, link.baseURI || win.location.href)
    if (to.protocol != 'https:' && to.protocol != 'http:') return
    if (now() - (warmed.get(to.href) ?? -Infinity) < fresh) return
    warmed.delete(to.href)
    warmed.set(to.href, now())
    if (warmed.size > most) warmed.delete(warmed.keys().next().value!)
    void win.fetch(to.href, {
      method: 'HEAD',
      credentials: 'include',
      keepalive: true,
      ...to.origin == win.location.origin
        ? { headers: { [AHEAD]: 'prefetch' } }
        : { mode: 'no-cors' },
    }).catch(() => {})
  }
}

/** What `warmAhead` needs of the window: the page, its events and a way to
 * hear a link come near the screen. */
export type Ahead = Warming & {
  document: Pick<Document, 'querySelectorAll'>
  addEventListener: Window['addEventListener']
  IntersectionObserver?: typeof IntersectionObserver
  performance: { now: () => number }
}

/** Warm the page's `WARM` links ahead of a press: each once it comes near
 * the screen, and again when a pointer, a finger or the keyboard comes to
 * it. For a page without the navigator whose links lead to pages the server
 * is slow to draw the first time. */
export let warmAhead = (win: Ahead): void => {
  let warm = warmer(win, () => win.performance.now())
  let Seen = win.IntersectionObserver
  if (Seen) {
    let seen = new Seen((entries) => {
      for (let e of entries) {
        if (!e.isIntersecting) continue
        warm(e.target)
        seen.unobserve(e.target)
      }
    }, { rootMargin: '50% 0px' })
    for (let link of win.document.querySelectorAll(`a[${WARM}]`)) {
      seen.observe(link)
    }
  }
  let ahead = (e: Event) => {
    let link = (e.target as Element | null)?.closest?.(`a[${WARM}]`)
    if (link) warm(link)
  }
  for (let type of ['pointerover', 'focusin', 'touchstart']) {
    win.addEventListener(type, ahead, { passive: true })
  }
}
