// Where a page's controls stand, and what holds each still on its screen (a
// fixed bar, a stuck header, a page that does not scroll): a control that
// stays put is one the corner stands clear of. Its buttons it never covers,
// still or not (`buttons`). The corner reads its own page;
// a walled draft reads its own for the frame page around it
// (./framed-draft.ts). Self-contained: the corner's scripts carry its source.
export let pinned = (page) => {
  let doc = page.ownerDocument
  let pressed = 'a[href],button,input,select,textarea,label,summary,' +
    '[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],' +
    '[role=switch],[contenteditable],[tabindex]'
  let button = 'button,input[type=submit],input[type=button],' +
    'input[type=image],[role=button]'

  let scrollport = (el) => {
    for (let up = el.parentElement; up && up != page; up = up.parentElement) {
      let { overflowX, overflowY } = getComputedStyle(up)
      if (
        !/^(auto|scroll|hidden|overlay)$/.test(overflowX) &&
        !/^(auto|scroll|hidden|overlay)$/.test(overflowY)
      ) continue
      let box = up.getBoundingClientRect()
      let left = box.left + up.clientLeft, top = box.top + up.clientTop
      return {
        left,
        top,
        right: left + up.clientWidth,
        bottom: top + up.clientHeight,
      }
    }
    return {
      left: 0,
      top: 0,
      right: page.clientWidth,
      bottom: page.clientHeight,
    }
  }
  let stuck = (el, style) => {
    let box = el.getBoundingClientRect()
    let port = scrollport(el)
    return ['top', 'bottom', 'left', 'right'].some((side, i) => {
      let length = style[side]
      let span = i < 2 ? port.bottom - port.top : port.right - port.left
      let inset = parseFloat(length) * (length.endsWith('%') ? span / 100 : 1)
      let offset = (box[side] - port[side]) * (i % 2 ? -1 : 1)
      return Math.abs(offset - inset) < 1
    })
  }
  let scrollable = /^(auto|scroll|overlay)$/
  let still = (el) => {
    let viewport = doc.scrollingElement ?? page
    if (
      viewport.scrollHeight > viewport.clientHeight ||
      viewport.scrollWidth > viewport.clientWidth
    ) return false
    for (let up = el.parentElement; up && up != page; up = up.parentElement) {
      let { overflowX, overflowY } = getComputedStyle(up)
      if (
        scrollable.test(overflowX) && up.scrollWidth > up.clientWidth ||
        scrollable.test(overflowY) && up.scrollHeight > up.clientHeight
      ) return false
    }
    return true
  }
  let pinOf = (el, pins) => {
    if (!el || el == page) return null
    if (pins.has(el)) return pins.get(el)
    let style = getComputedStyle(el)
    let pin = style.position == 'fixed' ||
        style.position == 'sticky' && stuck(el, style) ||
        style.position == 'absolute' && still(el)
      ? el
      : pinOf(el.parentElement, pins)
    pins.set(el, pin)
    return pin
  }
  let controls = (pins) =>
    Array.from(doc.querySelectorAll(pressed)).flatMap((el) => {
      // On a page with nothing to scroll, a button in the flow stays put too.
      let pin = pinOf(el, pins) ??
        (el.matches(button) && still(el) ? el : null)
      return pin
        ? Array.from(el.getClientRects(), (rect) => ({ el, pin, rect }))
        : []
    })
  let buttons = () => Array.from(doc.querySelectorAll(button))
  return { pinOf, controls, buttons }
}

// Shared by the classic badge and side-car scripts. Each can run by itself,
// including the pencil the home page adds after checking who is signed in.
export let cornerTools = () => {
  let BENEATH = Symbol.for('yaks.corner.beneath')
  let BENEATH_CHANGED = 'yaks-corner-beneath'
  let withBody = (run) => {
    if (document.body) run()
    else document.addEventListener('DOMContentLoaded', run, { once: true })
  }

  let shade = (host, css) => {
    let root = host.attachShadow({ mode: 'closed' })
    if ('adoptedStyleSheets' in root) {
      let sheet = new CSSStyleSheet()
      sheet.replaceSync(css)
      root.adoptedStyleSheets = [sheet]
    } else {
      let style = document.createElement('style')
      style.textContent = css
      root.append(style)
    }
    return root
  }

  // A page yaks.app shows as a preview beside its own (the frames
  // @yaks/operator/app-canvas-view names `preview-live` and `preview-draft`)
  // wears no corner: the page around it has its own.
  let previewed = globalThis.parent != globalThis &&
    /^preview-(live|draft)$/.test(globalThis.name)

  // One corner to a document, and one of each piece in it (one side-car, one
  // badge), however many copies of the scripts run: a page swapped in place
  // runs a newer release's copy of a script beside the one already running.
  // The piece already there stays, as edit.js's guard keeps the first
  // side-car. Answers whether `piece` went in.
  let inCorner = (piece) => {
    if (previewed) return false
    let key = Symbol.for('yaks.corner')
    let page = document.documentElement
    let mount = page[key] ??= corner(page)
    return mount(piece)
  }

  let corner = (page) => {
    let host = document.createElement('yaks-corner')
    host.setAttribute('data-yak-preserve', '')
    let root = shade(
      host,
      `
:host {
  all: initial !important;
  visibility: inherit !important;
  position: fixed !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: flex-end !important;
  gap: 8px !important;
  max-width: calc(100% - 16px - env(safe-area-inset-left, 0px)
    - env(safe-area-inset-right, 0px)) !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
}
:host([at=br]), :host([at=bl]), :host([at=raised]) {
  bottom: calc(8px + env(safe-area-inset-bottom, 0px)) !important;
}
:host([at=raised]) {
  bottom: calc(var(--yaks-corner-rise) + 8px + env(safe-area-inset-bottom, 0px)) !important;
}
:host([at=tr]), :host([at=tl]) {
  top: calc(8px + env(safe-area-inset-top, 0px)) !important;
  flex-direction: column-reverse !important;
  --yaks-corner-stack: column-reverse !important;
  --sidecar-shift: none !important;
  --yaks-corner-panel: calc(100% + .75rem) 0 auto auto !important;
}
:host([at=br]), :host([at=tr]), :host([at=raised]) {
  right: calc(8px + env(safe-area-inset-right, 0px)) !important;
}
:host([at=bl]), :host([at=tl]) {
  left: calc(8px + env(safe-area-inset-left, 0px)) !important;
  align-items: flex-start !important;
  --yaks-corner-panel: auto auto calc(100% + .75rem) 0 !important;
}
:host([at=tl]) {
  --yaks-corner-panel: calc(100% + .75rem) auto auto 0 !important;
}
:host([at=hidden]) { display: none !important }
:host([aside]) { visibility: hidden !important }
@media print {
  :host { display: none !important }
}
`,
    )
    let spots = ['br', 'bl', 'tr', 'tl']
    let { pinOf, controls, buttons } = pinned(page)
    let overlaps = (a, b) =>
      a.left < b.right && a.right > b.left &&
      a.top < b.bottom && a.bottom > b.top
    let under = (box, targets, pins) => {
      let hit = targets.find(({ el, rect }) =>
        overlaps(box, rect) &&
        (!el || getComputedStyle(el).visibility == 'visible')
      )
      if (hit) return hit.pin
      // An app can mark a custom control with a pointer cursor alone. The
      // shadow's own controls are retargeted to its host by this hit test.
      let { left, top, right, bottom } = box
      return [
        [left + 1, top + 1],
        [right - 1, top + 1],
        [left + 1, bottom - 1],
        [right - 1, bottom - 1],
        [(left + right) / 2, (top + bottom) / 2],
      ].map(([x, y]) =>
        document.elementsFromPoint(x, y).find((el) => el != host)
      )
        .map((el) =>
          el && getComputedStyle(el).cursor == 'pointer' && pinOf(el, pins)
        )
        .find(Boolean)
    }
    let above = (bar, targets, pins) => {
      let top = bar.getBoundingClientRect().top
      if (top < page.clientHeight / 2) return false
      host.style.setProperty(
        '--yaks-corner-rise',
        `${page.clientHeight - top}px`,
      )
      host.setAttribute('at', 'raised')
      let rect = host.getBoundingClientRect()
      return rect.top >= 0 && !under(rect, targets, pins)
    }
    // A screen shows one side-car. The corner's pieces are the page's own:
    // where another view stands over it in the same document
    // (@yaks/web/ready's signed-in workspace), the page is inert and the
    // corner is put away. Where the page wears yaks.app's side-car itself
    // (@yaks/platform/sidecar-view `SIDECAR`, drawn by the page or swapped in
    // by @yaks/ui/navigate), the corner keeps away from it too. An app's own
    // use of the kit's Sidecar is the app's, and leaves the corner be.
    let away = () =>
      !!page.querySelector('[data-site-home]')?.closest('[inert]') ||
      Array.from(page.querySelectorAll('#sidecar'))
        .some((car) => !car.closest('[inert]'))
    // The controls of a page the corner's page shows in a frame filling it,
    // as that page tells them (@yaks/platform/draft-frame): each one's box
    // and the box of what holds it still, in this page's coordinates.
    let framed = () =>
      (page[BENEATH] ?? []).map(({ rect, pin }) => ({
        rect,
        pin: { getBoundingClientRect: () => pin },
      }))
    // A button in the page's flow (an app's Send under its message box)
    // scrolls under any corner. While one is there the corner is unseen and
    // takes no press, so it never jumps about as the page scrolls. A piece
    // marked `data-open` is in use, and stays.
    let aside = () => {
      let box = host.getBoundingClientRect()
      host.toggleAttribute(
        'aside',
        !root.querySelector('[data-open]') &&
          buttons().some((el) =>
            Array.from(el.getClientRects()).some((rect) =>
              overlaps(box, rect)
            ) &&
            getComputedStyle(el).visibility == 'visible'
          ),
      )
    }
    let looking
    let look = () => {
      looking ??= requestAnimationFrame(() => {
        looking = null
        aside()
      })
    }

    let gone = false
    let stand = () => {
      gone = away()
      if (gone) return host.setAttribute('at', 'hidden')
      let pins = new Map()
      let targets = [...controls(pins), ...framed()]
      for (let at of spots) {
        host.setAttribute('at', at)
        let hit = under(host.getBoundingClientRect(), targets, pins)
        if (!hit || at == 'br' && above(hit, targets, pins)) return
      }
      host.setAttribute('at', 'hidden')
    }
    let place = () => {
      stand()
      aside()
    }

    let soon
    let again = () => {
      soon ??= setTimeout(() => {
        soon = null
        place()
      }, 300)
    }
    let wear = () => {
      page.append(host)
      addEventListener('resize', again)
      addEventListener('load', again)
      addEventListener(BENEATH_CHANGED, again)
      addEventListener('scroll', look, { capture: true, passive: true })
      // What grows the page (a message box, a picture) moves its buttons,
      // and a folded pill opening again reaches further over them.
      if (globalThis.ResizeObserver) {
        let sized = new ResizeObserver(look)
        sized.observe(document.body)
        sized.observe(host)
      }
      new MutationObserver(aside).observe(root, {
        subtree: true,
        attributeFilter: ['data-open'],
      })
      // Keep the current spot clear before paint, including when a button
      // appears during an animation frame without resizing the page. Finding
      // a new spot can still wait for the page to settle.
      new MutationObserver((changes) => {
        if (changes.every(({ target }) => target == host)) return
        if (away() != gone) place()
        else {
          if (!gone) aside()
          again()
        }
      }).observe(page, { childList: true, subtree: true, attributes: true })
      place()
    }
    let mounted = false
    return (piece) => {
      if (root.querySelector(piece.localName)) return false
      if (piece.localName == 'yaks-sidecar') root.prepend(piece)
      else root.append(piece)
      if (host.isConnected) place()
      else if (!mounted) {
        mounted = true
        withBody(wear)
      }
      return true
    }
  }

  return { inCorner, previewed, shade, withBody }
}
