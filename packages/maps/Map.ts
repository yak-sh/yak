/**
 * A map a person moves: `<Map center={[32.58, 0.43]} zoom={12} pins={…} />`,
 * one pin for each place given, such as an app's rows made into
 * `{at, label}`. `onMap` is handed the MapLibre map once it is drawn, for
 * layers, popups and events of the app's own. On a page it moves with two
 * fingers or a modifier key, so scrolling past it scrolls the page.
 *
 * @module
 */
import { createElement as h, type ReactElement, useEffect, useRef } from 'react'
import type { Map as MapLibre } from 'maplibre-gl'
import type { LngLat, Pin } from './draw.ts'
import { Frame } from './frame.ts'
import type { Tiles } from './providers.ts'
import {
  addPoints,
  type Overlay,
  type Point,
  showOpacity,
  showOverlay,
  showPoints,
} from './layers.ts'

export { fitPoints } from './layers.ts'

export type MapProps = {
  /** where it opens: longitude east, then latitude north */
  center: LngLat
  /** how close it opens: 3 shows a country, 14 a neighbourhood */
  zoom?: number
  /** the places it pins */
  pins?: Pin[]
  /** Clickable points, which may change without moving the map. */
  points?: Point[]
  onPoint?: (id: string) => void
  /** An optional georeferenced image. */
  overlay?: Overlay
  /** what the map shows, said to a screen reader */
  title?: string
  lang?: string
  base?: string
  provider?: Tiles
  /** Fill the available space. */
  fill?: boolean
  /** Keep page scrolling available over the map. Defaults to false when it fills a workspace. */
  cooperative?: boolean
  onMap?: (map: MapLibre) => void
}

/** A map a person moves, with a pin for each place. */
export let Map = (p: MapProps): ReactElement => {
  let live = useRef<MapLibre | undefined>(undefined)
  let current = useRef(p)
  current.current = p
  let corners = p.overlay?.corners
  let url = p.overlay?.url
  useEffect(() => {
    if (live.current) showPoints(live.current, p.points ?? [])
  }, [p.points])
  useEffect(() => {
    if (live.current) {
      showOverlay(live.current, corners && url ? { url, corners } : undefined)
    }
  }, [url, corners])
  useEffect(() => {
    if (live.current) showOpacity(live.current, p.overlay?.opacity ?? 1)
  }, [url, corners, p.overlay?.opacity])
  return h(Frame, {
    center: p.center,
    zoom: p.zoom ?? 12,
    pins: p.pins,
    interactive: true,
    fill: p.fill,
    cooperative: p.cooperative ?? !p.fill,
    lang: p.lang,
    base: p.base,
    provider: p.provider,
    title: p.title ?? 'Map',
    onMap: (drawing) => {
      drawing.once('remove', () => {
        if (live.current === drawing) live.current = undefined
      })
      drawing.once('load', () => {
        let { points, overlay } = current.current
        live.current = drawing
        addPoints(drawing, (id) => current.current.onPoint?.(id))
        showPoints(drawing, points ?? [])
        showOverlay(drawing, overlay)
        showOpacity(drawing, overlay?.opacity ?? 1)
      })
      current.current.onMap?.(drawing)
    },
  }) as ReactElement
}
