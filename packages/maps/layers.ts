import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl'
import type { LngLat } from './draw.ts'
import { themeOf } from './theme.ts'

/** A clickable point, identified by the record or place the app opens. */
export type Point = { id: string; at: LngLat }

/** An image registered to the map, using clockwise corners from the top left.
 * Opacity ranges from 0 (transparent) to 1 (opaque). */
export type Overlay = {
  url: string
  corners: [LngLat, LngLat, LngLat, LngLat]
  opacity?: number
}

let pins = 'yaks-map-points'
let image = 'yaks-map-overlay'

let dots = (points: Point[]): Parameters<GeoJSONSource['setData']>[0] => ({
  type: 'FeatureCollection',
  features: points.map(({ id, at }) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: at },
    properties: { id },
  })),
})

export let addPoints = (map: MapLibre, choose: (id: string) => void) => {
  let theme = themeOf(map.getContainer())
  map.addSource(pins, { type: 'geojson', data: dots([]) })
  map.addLayer({
    id: pins,
    type: 'circle',
    source: pins,
    paint: {
      'circle-radius': 7,
      'circle-color': theme.accent,
      'circle-stroke-color': theme.bg,
      'circle-stroke-width': 2,
    },
  })
  map.on('click', pins, (e) => {
    let id: unknown = e.features?.[0]?.properties?.id
    if (typeof id === 'string') choose(id)
  })
  map.on('mouseenter', pins, () => {
    map.getCanvas().style.cursor = 'pointer'
  })
  map.on('mouseleave', pins, () => {
    map.getCanvas().style.cursor = ''
  })
}

export let showPoints = (map: MapLibre, points: Point[]) =>
  map.getSource<GeoJSONSource>(pins)?.setData(dots(points))

export let showOverlay = (
  map: MapLibre,
  overlay?: Omit<Overlay, 'opacity'>,
) => {
  if (map.getLayer(image)) map.removeLayer(image)
  if (map.getSource(image)) map.removeSource(image)
  if (!overlay) return
  map.addSource(image, {
    type: 'image',
    url: overlay.url,
    coordinates: overlay.corners,
  })
  map.addLayer({
    id: image,
    type: 'raster',
    source: image,
    paint: { 'raster-fade-duration': 0 },
  }, pins)
}

export let showOpacity = (map: MapLibre, opacity: number) => {
  if (map.getLayer(image)) {
    map.setPaintProperty(image, 'raster-opacity', opacity)
  }
}

let boundsOf = (points: LngLat[]): [LngLat, LngLat] | undefined =>
  points.reduce<[LngLat, LngLat] | undefined>((bounds, [lng, lat]) =>
    bounds
      ? [
        [Math.min(bounds[0][0], lng), Math.min(bounds[0][1], lat)],
        [Math.max(bounds[1][0], lng), Math.max(bounds[1][1], lat)],
      ]
      : [[lng, lat], [lng, lat]], undefined)

/** Fit a set of points without zooming in beyond the given limit. */
export let fitPoints = (
  map: MapLibre,
  points: LngLat[],
  maxZoom = 16,
): void => {
  let bounds = boundsOf(points)
  if (bounds) map.fitBounds(bounds, { padding: 30, maxZoom, duration: 0 })
}
