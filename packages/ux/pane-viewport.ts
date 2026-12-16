/** The part of the window a floating pane can occupy. A keyboard can
 * shorten the window, shorten its visual viewport or overlay both. */
type Keyboard = EventTarget & { boundingRect: DOMRectReadOnly }

let keyboard = (win: Window) =>
  (win.navigator as Navigator & { virtualKeyboard?: Keyboard })
    ?.virtualKeyboard

let visible = (win: Window) => {
  let view = win.visualViewport
  let top = view?.offsetTop ?? 0
  let bottom = top + (view?.height ?? win.innerHeight)
  let keys = keyboard(win)?.boundingRect
  if (keys?.height) bottom = Math.min(bottom, keys.top)
  return { top, bottom }
}

/** Focus only where the field or its frame fits without scrolling. */
export let paneVisible = (el: HTMLElement): boolean => {
  let win = el.ownerDocument.defaultView
  if (!win?.innerHeight || !el.getBoundingClientRect) return true
  let box = el.getBoundingClientRect()
  let { top, bottom } = visible(win)
  return box.height > 0 && box.top >= top && box.bottom <= bottom
}

/** Keep the pane and its tabs together on screen. Size the sidecar, not
 * the page behind it, including when the field is inside another frame. */
export let bindPaneViewport = (root: HTMLElement): () => void => {
  let win = root.ownerDocument.defaultView
  if (!win || !win.visualViewport && !keyboard(win)) return () => {}
  let panes = root.querySelector<HTMLElement>('.Sidecar_Panes')
  let bar = root.querySelector<HTMLElement>('.Sidecar_Bar')
  let clear = () => {
    root.style.removeProperty('--viewport-height')
    root.style.removeProperty('--sidecar-shift')
  }
  let fit = () => {
    if (
      !root.hasAttribute('data-open') || (win.visualViewport?.scale ?? 1) != 1
    ) {
      return clear()
    }
    let { top, bottom } = visible(win)
    if (bottom - top >= win.innerHeight) return clear()
    // A hosted app can place its pill at the top with the pane below.
    let below = panes && bar && panes.getBoundingClientRect?.().top >
        bar.getBoundingClientRect?.().top
    let shift = below ? top : bottom - win.innerHeight
    root.style.setProperty('--sidecar-shift', `0 ${shift}px`)
    root.style.setProperty('--viewport-height', `${bottom - top}px`)
  }
  let events: [EventTarget | undefined | null, string][] = [
    [root, 'sidecar'],
    [win, 'resize'],
    [win.visualViewport, 'resize'],
    [win.visualViewport, 'scroll'],
    [keyboard(win), 'geometrychange'],
  ]
  for (let [from, type] of events) from?.addEventListener(type, fit)
  fit()
  return () => {
    for (let [from, type] of events) from?.removeEventListener(type, fit)
    clear()
  }
}
