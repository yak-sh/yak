import { h, render } from 'preact'
import { Place } from '@yaks/maps/Place'
// The Contact page draws #hall-map with the hall's place from the site row.
const node = document.getElementById('hall-map')
const at = node ? [Number(node.dataset.lng), Number(node.dataset.lat)] : []
if (node && at.length == 2 && at.every(Number.isFinite)) {
  render(
    h(Place, {
      at,
      label: node.dataset.label,
      zoom: 14,
      directions: false,
      onMap(map) {
        const show = () => node.parentElement?.classList.add('ready')
        if (map.loaded()) show()
        else map.once('load', show)
      },
    }),
    node,
  )
}
