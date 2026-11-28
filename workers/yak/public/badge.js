// The badge an app wears while its space is on the free plan: "Made with
// yaks.app" in a corner, opening in a new tab so the page and what was typed
// into it stay put. What it opens is on its own tag (`data-yak-badge`,
// page-script.ts): a published app's own page on yaks.app, where a visitor can
// open it and make their own copy (T-131901), or yaks.app itself. Woven inline beside the reporter, and only into
// a free space's pages (page-script.ts), so a kept version or a published
// release wears it without its files changing, and a space on the Plus plan
// sheds it on its next load. A site's preview (newcomer.ts `previewing`)
// wears it on every plan, saying it was made on yaks.app and is not that
// site's own (`data-yak-preview`).
//
// A paid space whose owner chose it (@yaks/platform/woven `bylineOf`) wears
// it as a line instead (`data-yak-byline`): "Website by yaks.app", centred at
// the foot of the page after its body, in grey that reads on a light page and
// a dark one, opening yaks.app's page for organizations. It sits in the
// page's flow, so it covers nothing and is never moved.
//
// It lives in a closed shadow root on an element of its own, beside <body>
// rather than in it: the page's styles cannot reach in (the host's rules are
// `!important` inside its shadow, which outranks the page's own), its styles
// cannot leak out, and an app that redraws its whole body leaves it standing.
// The sheet is a constructed one, which a page's style-src policy does not
// govern.
//
// The badge stays fixed in a clear corner, above a pinned bottom bar when
// there is room. It hides while all its spots would cover app controls.
;(() => {
  let CSS = `
:host {
  all: initial !important;
  display: block !important;
  position: fixed !important;
  z-index: 2147483647 !important;
  margin: 0 !important;
  max-width: calc(100% - 16px - env(safe-area-inset-left, 0px)
    - env(safe-area-inset-right, 0px)) !important;
  pointer-events: none !important;
}
:host([at=br]), :host([at=bl]) {
  bottom: calc(8px + env(safe-area-inset-bottom, 0px)) !important;
}
:host([at=raised]) {
  bottom: calc(var(--badge-rise) + 8px + env(safe-area-inset-bottom, 0px)) !important;
}
:host([at=tr]), :host([at=tl]) {
  top: calc(8px + env(safe-area-inset-top, 0px)) !important;
}
:host([at=br]), :host([at=tr]), :host([at=raised]) {
  right: calc(8px + env(safe-area-inset-right, 0px)) !important;
}
:host([at=bl]), :host([at=tl]) {
  left: calc(8px + env(safe-area-inset-left, 0px)) !important;
}
:host([at=hidden]) {
  display: none !important;
}
:host([at=foot]) {
  position: static !important;
  max-width: none !important;
  padding: 16px 8px calc(16px + env(safe-area-inset-bottom, 0px)) !important;
  text-align: center !important;
}
@media print {
  :host { display: none !important }
}
a {
  display: block;
  padding: 5px 9px;
  border: 1px solid #e3d3bf;
  border-radius: 999px;
  background: #fffbf5;
  color: #523828;
  box-shadow: 0 1px 3px rgb(82 56 40 / 0.18);
  font: 500 11px/1.2 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  letter-spacing: 0.01em;
  text-decoration: none;
  overflow-wrap: anywhere;
  cursor: pointer;
  pointer-events: auto;
  -webkit-tap-highlight-color: transparent;
}
@media (hover: hover) and (pointer: fine) {
  a:hover { border-color: #c9b19c }
}
a:focus-visible { outline: 2px solid #4c773e; outline-offset: 2px }
b { font-weight: 800 }
:host([at=foot]) a {
  display: inline;
  padding: 0;
  border: 0;
  background: none;
  box-shadow: none;
  color: #767676;
  font: 400 12px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  white-space: nowrap;
}
@media (hover: hover) and (pointer: fine) {
  :host([at=foot]) a:hover { text-decoration: underline }
}
:host([at=foot]) b { font-weight: 600 }
@media (prefers-color-scheme: dark) {
  a {
    border-color: #4d3d34;
    background: #2b231f;
    color: #f1e6d8;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.45);
  }
  @media (hover: hover) and (pointer: fine) {
    a:hover { border-color: #785b47 }
  }
  a:focus-visible { outline-color: #a7c080 }
}`
  // What a person presses or types into, as markup says it; a `cursor:
  // pointer` the app set says the same of anything else.
  let PRESSED = 'a[href],button,input,select,textarea,label,summary,' +
    '[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],' +
    '[role=switch],[contenteditable],[tabindex]'
  let CORNERS = ['br', 'bl', 'tr', 'tl']

  // Read while this script runs: afterwards there is no current script.
  let opens = document.currentScript?.dataset.yakBadge || 'https://yaks.app/'
  // The site a preview was rebuilt from (newcomer.ts `previewing`), which
  // the badge says this page is not.
  let preview = document.currentScript?.dataset.yakPreview
  // A paid space's line at the foot (`bylineOf`) rather than the badge.
  let byline = document.currentScript?.dataset.yakByline != null
  let host = document.createElement('yaks-badge')
  let root = host.attachShadow({ mode: 'closed' })
  if ('adoptedStyleSheets' in root) {
    let sheet = new CSSStyleSheet()
    sheet.replaceSync(CSS)
    root.adoptedStyleSheets = [sheet]
  } else {
    let style = document.createElement('style')
    style.textContent = CSS
    root.append(style)
  }
  let link = document.createElement('a')
  link.href = opens
  link.target = '_blank'
  link.rel = 'noopener'
  let name = document.createElement('b')
  name.textContent = 'yaks.app'
  if (byline) link.append('Website by ', name)
  else if (preview) {
    link.append('Preview made on ', name, ` · not ${preview}'s own site`)
  } else link.append('Made with ', name)
  root.append(link)

  let page = document.documentElement
  // The fixed or sticky element holding this one in place, if any.
  let pinned = (el) => {
    for (; el && el != document.body; el = el.parentElement) {
      let { position } = getComputedStyle(el)
      if (position == 'fixed' || position == 'sticky') return el
    }
    return null
  }
  let overlaps = (a, b) =>
    a.left < b.right && a.right > b.left &&
    a.top < b.bottom && a.bottom > b.top
  let controls = () =>
    Array.from(document.querySelectorAll(PRESSED)).flatMap((el) =>
      Array.from(el.getClientRects(), (rect) => ({ el, rect }))
    )
  let under = (box, targets) => {
    let hit = targets.find(({ el, rect }) =>
      overlaps(box, rect) &&
      getComputedStyle(el).visibility == 'visible'
    )
    if (hit) return hit.el
    // An app can mark a custom control with a pointer cursor alone.
    let { left, top, right, bottom } = box
    return [
      [left + 1, top + 1],
      [right - 1, top + 1],
      [left + 1, bottom - 1],
      [right - 1, bottom - 1],
      [(left + right) / 2, (top + bottom) / 2],
    ].map(([x, y]) => document.elementsFromPoint(x, y).find((el) => el != host))
      .find((el) => el && getComputedStyle(el).cursor == 'pointer')
  }
  let above = (bar, targets) => {
    if (!bar) return false
    let top = bar.getBoundingClientRect().top
    if (top < page.clientHeight / 2) return false
    host.style.setProperty('--badge-rise', `${page.clientHeight - top}px`)
    host.setAttribute('at', 'raised')
    let rect = link.getBoundingClientRect()
    return rect.top >= 0 && !under(rect, targets)
  }
  let place = () => {
    let targets = controls()
    for (let at of CORNERS) {
      host.setAttribute('at', at)
      let hit = under(link.getBoundingClientRect(), targets)
      if (!hit || at == 'br' && above(pinned(hit), targets)) return
    }
    host.setAttribute('at', 'hidden')
  }
  // Layout moves with the app, so the spot is chosen again a moment after it
  // does: once per burst of changes, never per frame.
  let soon
  let again = () => {
    soon ??= setTimeout(() => {
      soon = null
      place()
    }, 300)
  }
  let frame
  let scrolled = () => {
    frame ??= requestAnimationFrame(() => {
      frame = null
      place()
    })
  }
  let wear = () => {
    host.setAttribute('at', byline ? 'foot' : CORNERS[0])
    page.append(host)
    if (byline) return
    place()
    addEventListener('resize', again)
    addEventListener('load', again)
    addEventListener('scroll', scrolled, { capture: true, passive: true })
    new MutationObserver(again).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
    })
  }
  if (document.body) wear()
  else document.addEventListener('DOMContentLoaded', wear, { once: true })
})()
