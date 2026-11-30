// The frame both components draw: the map's box, which MapLibre fills once
// the page is running, its credits behind an ⓘ in the box's corner that
// opens on tap, and the links under it. A map is drawn on the page only:
// rendered elsewhere (a server, a test), the box stays empty and the credits
// and links still say where the place is.
import {
  createElement as h,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
} from 'react'
import type { Map as MapLibre } from 'maplibre-gl'
import { Icon } from '@yaks/ui/Icon'
// @ts-types="@yaks/ui/lucide"
import info from 'lucide/dist/esm/icons/info.mjs'
import { draw, type Drawing } from './draw.ts'
import { TILES_DEFAULT } from './providers.ts'

export type Framed = Drawing & {
  /** what a screen reader says the map shows */
  title: string
  /** links beside the credit, such as directions */
  links?: ReactNode
  fill?: boolean
  /** handed the MapLibre map once it is drawn, for layers of its own */
  onMap?: (map: MapLibre) => void
}

export let Frame = (p: Framed): ReactElement => {
  let box = useRef<HTMLDivElement>(null)
  let key = JSON.stringify([
    p.center,
    p.zoom,
    p.pins,
    p.interactive,
    p.cooperative,
    p.lang,
  ])
  useEffect(() => {
    let el = box.current
    if (!el) return
    let map: MapLibre | undefined, gone = false
    draw(el, p).then((m) => {
      if (gone) return m.remove()
      map = m
      p.onMap?.(m)
    })
    return () => {
      gone = true
      map?.remove()
    }
  }, [key])
  let provider = p.provider ?? TILES_DEFAULT
  return h(
    'figure',
    {
      className: [
        'MapFrame',
        p.fill && 'MapFrame-fill',
        p.cooperative === false && 'MapFrame-direct',
      ].filter(Boolean).join(' '),
    },
    h(
      'div',
      { className: 'MapBox' },
      h('div', {
        ref: box,
        className: 'MapView',
        role: 'img',
        'aria-label': p.title,
      }),
      h(
        'details',
        { className: 'MapCredit' },
        h(
          'summary',
          { title: 'Map credits' },
          h(Icon, { of: info }),
          h('span', { className: 'MapCredit_Name' }, 'Map credits'),
        ),
        h('span', {
          dangerouslySetInnerHTML: { __html: provider.attribution },
        }),
      ),
    ),
    p.links ? h('figcaption', null, p.links) : null,
  ) as ReactElement
}
