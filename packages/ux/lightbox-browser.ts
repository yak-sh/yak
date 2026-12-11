/**
 * Pressing a picture a page shows among its attachments (@yaks/ui
 * `Attachments.Picture` with an `href`), or any link around a picture marked
 * `data-lightbox`, opens it over the page in the frame the page drew once
 * (`LightboxShell` from `@yaks/ux/lightbox`), never following the link to
 * the file. An attachment shows the picture as drawn; a marked link shows
 * the picture its `href` names, so a page can draw a small picture and open
 * a large one. The picture fits the screen; a wheel, a pinch or a double
 * press zooms it about the point under the pointer, and a zoomed picture
 * pans by dragging. The pictures it came with (its `Attachments`, or the
 * marked links in its nearest `data-lightbox-group`) are stepped between by
 * a sideways swipe, the arrow keys and the buttons at the sides. Escape, the close button, a press beside the
 * picture and the browser's back close it.
 *
 * A page without the frame, or a press with a modifier key, follows the
 * link as ever.
 *
 * @module
 */
import { layer } from './keys.ts'
import { bounded, FIT, stepped, SWIPE, type View, zoomAt } from './lightbox.ts'

let STATE = 'lightbox'
let PICTURE = 'a.Attachments_Picture[href], a[data-lightbox][href]'
let GROUP = '.Attachments, [data-lightbox-group]'

// What a picture link shows: a marked link's own address; else its image's
// address as drawn (a panel swaps in a blob for it), else the link's.
let shown = (link: HTMLAnchorElement) => {
  let image = link.querySelector('img')
  return {
    src: link.hasAttribute('data-lightbox')
      ? link.href
      : image?.currentSrc || image?.getAttribute('src') || link.href,
    alt: image?.alt || '',
  }
}

/** Open every picture attachment in `doc` over the page. */
export let lightboxes = (doc: Document): void => {
  let win = doc.defaultView
  if (!win) return
  let dialog: HTMLDialogElement | null = null
  let pictures: { src: string; alt: string }[] = []
  let at = 0
  let view: View = FIT
  let parts = () => {
    let box = dialog!
    return {
      stage: box.querySelector<HTMLElement>('.Lightbox_Stage')!,
      image: box.querySelector<HTMLImageElement>('.Lightbox_Image')!,
      prev: box.querySelector<HTMLElement>('[data-lightbox-step="-1"]'),
      next: box.querySelector<HTMLElement>('[data-lightbox-step="1"]'),
      count: box.querySelector<HTMLElement>('.Lightbox_Count'),
    }
  }
  let draw = (shift = 0, still = false) => {
    let { image } = parts()
    image.style.transition = still
      ? 'none'
      : 'transform var(--motion, .2s) var(--ease-out, ease-out)'
    image.style.transform = view.scale == 1 && !view.x && !view.y && !shift
      ? ''
      : `translate(${view.x + shift}px, ${view.y}px) scale(${view.scale})`
    image.toggleAttribute('data-zoomed', view.scale > 1)
  }
  let settle = (next: View, still = false) => {
    let { stage, image } = parts()
    view = bounded(
      next,
      image.offsetWidth,
      image.offsetHeight,
      stage.clientWidth,
      stage.clientHeight,
    )
    draw(0, still)
  }
  let show = (i: number) => {
    at = i
    view = FIT
    let { image, prev, next, count } = parts()
    image.src = pictures[i].src
    image.alt = pictures[i].alt
    dialog!.setAttribute('aria-label', pictures[i].alt || 'Picture')
    draw(0, true)
    if (prev) prev.hidden = i == 0
    if (next) next.hidden = i == pictures.length - 1
    if (count) {
      count.textContent = pictures.length > 1
        ? `${i + 1} of ${pictures.length}`
        : ''
    }
  }
  let step = (by: number) => {
    let i = stepped(at, pictures.length, by)
    if (i != at) show(i)
    else draw()
  }
  // Closed by the history going back, or the page leaving: its entry in the
  // history is gone already, so closing takes none back.
  let gone = false
  // While it is open it is the front layer, so Escape closes it and not
  // what it stands over (a panel asks its page to close on Escape).
  let off: (() => void) | undefined
  let close = (left = false) => {
    if (!dialog?.open) return
    gone = left
    dialog.close()
  }
  let bound = new WeakSet<HTMLDialogElement>()
  let bind = (box: HTMLDialogElement) => {
    if (bound.has(box)) return
    bound.add(box)
    let { stage, image } = parts()
    // Whether the pointer down on the stage has moved since, so letting go
    // is a drag or a pinch, not a press beside the picture.
    let moved = false
    box.addEventListener('close', () => {
      off?.()
      off = undefined
      if (!gone && win.history.state?.[STATE]) win.history.back()
      gone = false
      image.removeAttribute('src')
    })
    box.addEventListener('click', (event) => {
      let target = event.target as Element
      let by = target.closest('[data-lightbox-step]')
      if (by) step(Number(by.getAttribute('data-lightbox-step')))
      else if (
        target.closest('[data-lightbox-close]') ||
        target == stage && !moved
      ) box.close()
    })
    box.addEventListener('keydown', (event) => {
      if (event.key == 'ArrowLeft') step(-1)
      else if (event.key == 'ArrowRight') step(1)
      else return
      event.preventDefault()
    })
    // The point `event` is at, from the stage's middle.
    let from = (x: number, y: number) => {
      let r = stage.getBoundingClientRect()
      return [x - r.left - r.width / 2, y - r.top - r.height / 2]
    }
    stage.addEventListener('wheel', (event) => {
      event.preventDefault()
      let [px, py] = from(event.clientX, event.clientY)
      settle(zoomAt(view, Math.exp(-event.deltaY * .002), px, py), true)
    }, { passive: false })
    image.addEventListener('dblclick', (event) => {
      let [px, py] = from(event.clientX, event.clientY)
      settle(view.scale > 1 ? FIT : zoomAt(view, 2.5, px, py))
    })
    // Fingers and the pointer down on the stage, where each began and is.
    let down = new Map<number, { x: number; y: number }>()
    let start: { view: View; spread: number; x: number; y: number } | null =
      null
    let mid = () => {
      let [a, b] = [...down.values()]
      return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: a.x, y: a.y }
    }
    let spread = () => {
      let [a, b] = [...down.values()]
      return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
    }
    // Where the fingers still down begin from; none, when the last lifts.
    let begin = () => {
      if (!down.size) return void (start = null)
      let m = mid()
      start = { view, spread: spread(), x: m.x, y: m.y }
    }
    stage.addEventListener('pointerdown', (event) => {
      if (event.button != 0) return
      stage.setPointerCapture?.(event.pointerId)
      down.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (down.size == 1) moved = false
      begin()
    })
    stage.addEventListener('pointermove', (event) => {
      if (!down.has(event.pointerId) || !start) return
      down.set(event.pointerId, { x: event.clientX, y: event.clientY })
      let m = mid()
      let dx = m.x - start.x, dy = m.y - start.y
      if (Math.hypot(dx, dy) > 4) moved = true
      let panned = {
        ...start.view,
        x: start.view.x + dx,
        y: start.view.y + dy,
      }
      if (down.size > 1 && start.spread) {
        let [px, py] = from(m.x, m.y)
        settle(zoomAt(panned, spread() / start.spread, px, py), true)
      } else if (start.view.scale > 1) settle(panned, true)
      else if (pictures.length > 1) draw(dx, true)
    })
    let end = (event: PointerEvent) => {
      if (!down.delete(event.pointerId)) return
      let was = start
      if (!down.size && was && was.view.scale == 1 && view.scale == 1) {
        let dx = event.clientX - was.x
        if (Math.abs(dx) > SWIPE) step(dx < 0 ? 1 : -1)
        else draw()
      }
      begin()
    }
    stage.addEventListener('pointerup', end)
    stage.addEventListener('pointercancel', end)
  }
  let open = (link: HTMLAnchorElement) => {
    dialog = doc.querySelector<HTMLDialogElement>('dialog#lightbox')
    if (!dialog?.showModal) return false
    let links = [
      ...(link.closest(GROUP) ?? link.parentElement ?? doc)
        .querySelectorAll<HTMLAnchorElement>(PICTURE),
    ].filter((a) => a.querySelector('img'))
    if (!links.includes(link)) links = [link]
    pictures = links.map(shown)
    bind(dialog)
    show(links.indexOf(link))
    if (!win.history.state?.[STATE]) {
      win.history.pushState({ ...win.history.state, [STATE]: true }, '')
    }
    if (!dialog.open) dialog.showModal()
    // The stage takes the focus, not the close button, whose tip would open
    // over the picture and take the first Escape.
    parts().stage.focus({ preventScroll: true })
    off ??= layer(dialog, () => close(), { opener: link, shown: () => true })
    return true
  }
  doc.addEventListener('click', (event) => {
    let link = (event.target as Element | null)?.closest?.(PICTURE) as
      | HTMLAnchorElement
      | null
      | undefined
    if (
      !link || event.defaultPrevented || event.button != 0 || event.metaKey ||
      event.ctrlKey || event.shiftKey || event.altKey ||
      !link.querySelector('img')
    ) return
    if (open(link)) event.preventDefault()
  }, { capture: true })
  win.addEventListener('popstate', () => {
    if (!win.history.state?.[STATE]) close(true)
  })
  doc.addEventListener('yak-leave', () => close(true))
}
