// Wheel and trackpad handling shared by the family tree and map. Each canvas
// keeps its own coordinate system and implements the two camera operations.
export let canvasGestures = (
  canvas,
  { zoomAt, panBy, wheelMode, embed = false, pinching = () => false },
) => {
  let scale = null
  let cancel = (e) => e.preventDefault()
  let origin = (e, rect) => [
    Number.isFinite(e.clientX) ? e.clientX - rect.left : rect.width / 2,
    Number.isFinite(e.clientY) ? e.clientY - rect.top : rect.height / 2,
  ]
  canvas.addEventListener('gesturestart', (e) => {
    cancel(e)
    scale = 1
  }, { passive: false })
  canvas.addEventListener('gesturechange', (e) => {
    cancel(e)
    if (scale === null || !Number.isFinite(e.scale) || e.scale <= 0) return
    let factor = e.scale / scale
    scale = e.scale
    if (!pinching()) {
      zoomAt(factor, ...origin(e, canvas.getBoundingClientRect()))
    }
  }, { passive: false })
  canvas.addEventListener('gestureend', (e) => {
    cancel(e)
    scale = null
  }, { passive: false })
  canvas.addEventListener('wheel', (e) => {
    let modified = e.ctrlKey || e.metaKey
    if (embed && !modified) return
    cancel(e)
    let mode = wheelMode()
    let rect = canvas.getBoundingClientRect()
    let unit = (size) => e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size : 1
    let dx = e.deltaX * unit(rect.width)
    let dy = e.deltaY * unit(rect.height)
    if (modified || mode === 'zoom' || (mode === 'auto' && detent(e))) {
      if (scale === null && dy) {
        let amount = e.deltaMode === 2 ? Math.sign(dy) * 100 : dy
        zoomAt(
          Math.exp(-amount * (e.ctrlKey ? 0.01 : 0.0022)),
          ...origin(e, rect),
        )
      }
    } else if (e.shiftKey && !dx) {
      panBy(-dy, 0)
    } else {
      panBy(-dx, -dy)
    }
  }, { passive: false })
}

// Conventional wheels often report whole lines or legacy detents.
let detent = (e) => {
  if (e.shiftKey || e.deltaX || !e.deltaY) return false
  if (e.deltaMode === 1 || e.deltaMode === 2) return true
  let px = Math.abs(e.deltaY), legacy = Math.abs(e.wheelDeltaY)
  return px >= 100 && legacy >= 120 && legacy % 120 === 0 &&
    (px === legacy || px * 6 === legacy * 5)
}
