import { h, render } from 'preact'
import type { MapProps } from '@yaks/maps/Map'

type MapInstance = Parameters<NonNullable<MapProps['onMap']>>[0]

const overview = document.querySelector<HTMLElement>('#school-map-overview')!
const open = document.querySelector<HTMLButtonElement>('#map-explore')!
const close = document.querySelector<HTMLButtonElement>('#map-close')!
const dialog = document.querySelector<HTMLDialogElement>('#map-dialog')!
const target = document.querySelector<HTMLElement>('#map-explorer')!
const status = document.querySelector<HTMLElement>('#map-status')!
const plus = document.querySelector<HTMLButtonElement>('#map-zoom-in')!
const minus = document.querySelector<HTMLButtonElement>('#map-zoom-out')!
const at = overview.dataset.place!.split(',').map(Number) as [number, number]
const zoom = Number(overview.dataset.zoom)
const label = document.querySelector('#map-dialog-title')!.textContent!.trim()
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let map: MapInstance | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let opening = 0

open.hidden = false
overview.dataset.explore = ''

async function showMap() {
  if (dialog.open) return
  let visit = ++opening
  dialog.showModal()
  status.hidden = true
  timer = setTimeout(() => {
    status.hidden = Boolean(map)
  }, 4500)
  let { Map: InteractiveMap } = await import('@yaks/maps/Map').catch(
    (error) => {
      console.error(error)
      if (visit === opening && dialog.open) status.hidden = false
      return { Map: null }
    },
  )
  if (!InteractiveMap || visit !== opening || !dialog.open) return
  render(
    h(InteractiveMap, {
      center: at,
      zoom,
      title: label,
      pins: [{ at, label }],
      fill: true,
      onMap(instance) {
        map = instance
        status.hidden = true
        clearTimeout(timer)
        instance.getCanvas().setAttribute('aria-describedby', 'map-keys')
        plus.disabled = minus.disabled = false
        requestAnimationFrame(() => {
          if (map === instance) instance.resize()
        })
      },
    }),
    target,
  )
}

open.addEventListener('click', showMap)
overview.addEventListener('click', (event) => {
  if (
    event.target instanceof Element &&
    !event.target.closest('a,button,summary,details,[role="button"]')
  ) showMap()
})
close.addEventListener('click', () => dialog.close())
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return
  const r = dialog.getBoundingClientRect()
  if (
    event.clientX < r.left || event.clientX > r.right ||
    event.clientY < r.top || event.clientY > r.bottom
  ) dialog.close()
})
dialog.addEventListener('close', () => {
  clearTimeout(timer)
  map = undefined
  plus.disabled = minus.disabled = true
  render(null, target)
  open.focus({ preventScroll: true })
})
plus.addEventListener(
  'click',
  () => map?.zoomIn({ duration: reducedMotion.matches ? 0 : 200 }),
)
minus.addEventListener(
  'click',
  () => map?.zoomOut({ duration: reducedMotion.matches ? 0 : 200 }),
)
