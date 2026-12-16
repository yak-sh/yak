// Shared by the classic badge and side-car scripts. Each can run by itself,
// including the pencil the home page adds after checking who is signed in.
export let cornerTools = () => {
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

  let inCorner = (piece) => {
    let key = Symbol.for('yaks.corner')
    let page = document.documentElement
    let mount = page[key] ??= corner(page)
    mount(piece)
  }

  let corner = (page) => {
    let host = document.createElement('yaks-corner')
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
@media print {
  :host { display: none !important }
}
`,
    )
    let pressed = 'a[href],button,input,select,textarea,label,summary,' +
      '[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],' +
      '[role=switch],[contenteditable],[tabindex]'
    let spots = ['br', 'bl', 'tr', 'tl']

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
      let viewport = document.scrollingElement ?? page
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
    let overlaps = (a, b) =>
      a.left < b.right && a.right > b.left &&
      a.top < b.bottom && a.bottom > b.top
    let controls = (pins) =>
      Array.from(document.querySelectorAll(pressed)).flatMap((el) => {
        let pin = pinOf(el, pins)
        return pin
          ? Array.from(el.getClientRects(), (rect) => ({ el, pin, rect }))
          : []
      })
    let under = (box, targets, pins) => {
      let hit = targets.find(({ el, rect }) =>
        overlaps(box, rect) && getComputedStyle(el).visibility == 'visible'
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
    // The corner's pieces are the page's own: where another view stands over
    // it in the same document (@yaks/web/ready's signed-in workspace, which
    // wears its own side-car), the page is inert and the corner is put away,
    // so the screen shows the one side-car. A page swapped in place of Home
    // (@yaks/ui/navigate) wears its side-car in the page itself, and the
    // corner keeps away from it too, or the screen shows two pills (T-7993).
    // The corner's own sits in a closed shadow root this query cannot see.
    let away = () =>
      !!page.querySelector('[data-site-home]')?.closest('[inert]') ||
      Array.from(page.querySelectorAll('.Sidecar'))
        .some((car) => !car.closest('[inert]'))
    let place = () => {
      if (away()) return host.setAttribute('at', 'hidden')
      let pins = new Map()
      let targets = controls(pins)
      for (let at of spots) {
        host.setAttribute('at', at)
        let hit = under(host.getBoundingClientRect(), targets, pins)
        if (!hit || at == 'br' && above(hit, targets, pins)) return
      }
      host.setAttribute('at', 'hidden')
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
      new MutationObserver((changes) => {
        let moved = changes.filter(({ target }) => target != host)
        if (moved.some(({ attributeName }) => attributeName == 'inert')) place()
        else if (moved.length) again()
      }).observe(page, { childList: true, subtree: true, attributes: true })
      place()
    }
    let mounted = false
    return (piece) => {
      if (piece.localName == 'yaks-sidecar') root.prepend(piece)
      else root.append(piece)
      if (host.isConnected) place()
      else if (!mounted) {
        mounted = true
        withBody(wear)
      }
    }
  }

  return { inCorner, shade, withBody }
}
