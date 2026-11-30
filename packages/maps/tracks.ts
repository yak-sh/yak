import type {
  GeoJSONSource,
  Map as MapLibre,
  MapLayerMouseEvent,
} from 'maplibre-gl'
import type { LngLat } from './draw.ts'

export type TrackEvent = {
  id: string
  person: string
  name: string
  label: string
  place: string
  placeId: string
  year: number
  at: LngLat
}
type Track = { person: string; color: string; events: TrackEvent[] }

let palette = [
  '#176856',
  '#933754',
  '#295c9a',
  '#915721',
  '#71539e',
  '#197488',
  '#985b15',
  '#65731c',
  '#a43733',
  '#365186',
  '#744468',
  '#447444',
]
let colorOf = (person: string) =>
  palette[
    Array.from(person).reduce(
      (hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0,
      0,
    ) % palette.length
  ]

/** A path plays forward by revealing the events recorded through the chosen year. */
export let tracksThrough = (
  events: TrackEvent[],
  year: number | null,
  people?: ReadonlySet<string>,
): Track[] => {
  let grouped = new Map<string, TrackEvent[]>()
  for (let event of events) {
    if (
      (year !== null && event.year > year) ||
      (people && !people.has(event.person))
    ) continue
    let track = grouped.get(event.person) ?? []
    if (!track.length) grouped.set(event.person, track)
    track.push(event)
  }
  return [...grouped.entries()].map(([person, track]) => ({
    person,
    color: colorOf(person),
    events: track.sort((a, b) => a.year - b.year || a.id.localeCompare(b.id)),
  }))
}

let source = 'yaks-map-tracks'
let lines = source + '-lines'
let dots = source + '-dots'
let labels = source + '-labels'

let features = (
  tracks: Track[],
  focused?: string,
): Parameters<GeoJSONSource['setData']>[0] => ({
  type: 'FeatureCollection',
  features: tracks.flatMap(({ color, events, person }) => {
    let properties = { color, active: person === focused }
    let at = events.map(({ at }) => at)
    let path = at.length >= 2
      ? [{
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: at },
        properties,
      }]
      : []
    return [
      ...path,
      ...events.map((event) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: event.at },
        properties: {
          ...properties,
          id: event.id,
          text: event.year + ' ' + event.label,
        },
      })),
    ]
  }),
})

/** Draw accessible-by-list event dots, short map labels and a pointer tooltip. */
export let trackLayers = (
  map: MapLibre,
  pick: (event: TrackEvent) => void,
): (tracks: Track[], focused?: string) => void => {
  let events = new Map<string, TrackEvent>()
  let tooltip = document.createElement('div')
  Object.assign(tooltip.style, {
    position: 'absolute',
    zIndex: '1',
    pointerEvents: 'none',
    maxWidth: 'min(240px, 70%)',
    border: '1px solid var(--border, #ccd4ce)',
    borderRadius: '8px',
    padding: '6px 9px',
    background: 'var(--surface, #fffdf8)',
    color: 'var(--text, #243a35)',
    font: '12px/1.4 system-ui, sans-serif',
    whiteSpace: 'pre-line',
  })
  tooltip.hidden = true
  tooltip.setAttribute('aria-hidden', 'true')
  map.getContainer().append(tooltip)
  map.addSource(source, { type: 'geojson', data: features([]) })
  map.addLayer({
    id: lines,
    source,
    type: 'line',
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['case', ['get', 'active'], 3.5, 1.65],
      'line-opacity': ['case', ['get', 'active'], 0.94, 0.56],
    },
  })
  map.addLayer({
    id: dots,
    source,
    type: 'circle',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-color': ['get', 'color'],
      'circle-radius': ['case', ['get', 'active'], 6.5, 4.5],
      'circle-stroke-color': '#fffdf8',
      'circle-stroke-width': 1.25,
    },
  })
  map.addLayer({
    id: labels,
    source,
    type: 'symbol',
    filter: ['==', ['geometry-type'], 'Point'],
    layout: {
      'text-field': ['get', 'text'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 0.8],
      'symbol-sort-key': ['case', ['get', 'active'], 0, 1],
    },
    paint: {
      'text-color': ['get', 'color'],
      'text-halo-color': '#fffdf8',
      'text-halo-width': 1.25,
    },
  })
  let eventOf = (e: MapLayerMouseEvent) =>
    events.get(e.features?.[0]?.properties.id)
  map.on('click', dots, (e) => {
    let event = eventOf(e)
    if (event) pick(event)
  })
  let hide = () => {
    tooltip.hidden = true
    map.getCanvas().style.cursor = ''
  }
  map.on('mousemove', dots, (e) => {
    let event = eventOf(e)
    if (!event) return hide()
    tooltip.textContent = event.name + '\n' + event.year + ' · ' + event.label +
      '\n' + event.place
    tooltip.hidden = false
    let { clientWidth, clientHeight } = map.getContainer()
    tooltip.style.left = Math.max(
      0,
      Math.min(e.point.x + 12, clientWidth - tooltip.offsetWidth - 6),
    ) + 'px'
    tooltip.style.top = Math.max(
      0,
      Math.min(e.point.y + 12, clientHeight - tooltip.offsetHeight - 6),
    ) + 'px'
    map.getCanvas().style.cursor = 'pointer'
  })
  map.on('mouseleave', dots, hide)
  map.once('remove', () => tooltip.remove())
  return (tracks, focused) => {
    events = new Map(
      tracks.flatMap(({ events }) => events.map((event) => [event.id, event])),
    )
    hide()
    map.getSource<GeoJSONSource>(source)?.setData(features(tracks, focused))
  }
}
