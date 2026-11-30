/** A map with dated places, point layers and registered historical images. */
import {
  type ChangeEvent,
  createElement as h,
  type ReactElement,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from 'react'
import type { Map as MapLibre } from 'maplibre-gl'
import { Button } from '@yaks/ui/parts'
import type { LngLat } from './draw.ts'
import type { Overlay } from './layers.ts'
import { fitPoints, Map } from './Map.ts'
import { type Grouped, limits, shownIn, yearOf } from './timeline.ts'
import { YearSlider } from './YearSlider.ts'

type Choice = { id: string; label: string }
export type MapGroup = Choice & Grouped & { at?: LngLat; precision?: string }
export type MapImage = Overlay & { id: string; title: string; date?: string }
export type MapSettings = {
  center: LngLat
  zoom: number
  opacity: number
  historical?: boolean
}

type Props<Group extends MapGroup, Image extends MapImage> = {
  title: string
  groups: Group[]
  layers: Choice[]
  allLayers: string
  overlays: Image[]
  settings: MapSettings
  details: (group: Group) => ReactNode
  source?: (image: Image) => ReactNode
}

let Select = (
  { label, value, choices, choose }: {
    label: string
    value: string
    choices: Choice[]
    choose: (id: string) => void
  },
) =>
  h(
    'label',
    { className: 'MapExplorer_Control' },
    label,
    h(
      'select',
      {
        className: 'Field MapExplorer_Layer',
        value,
        onChange: (e: ChangeEvent<HTMLSelectElement>) =>
          choose(e.currentTarget.value),
      },
      choices.map(({ id, label }) =>
        h('option', { key: id, value: id }, label)
      ),
    ),
  )

let Images = (
  { overlays, image, choose, opacity, setOpacity, source }: {
    overlays: MapImage[]
    image?: MapImage
    choose: (id: string) => void
    opacity: number
    setOpacity: (opacity: number) => void
    source?: ReactNode
  },
) =>
  h(
    'div',
    { className: 'MapExplorer_Overlay' },
    h(Select, {
      label: 'Historical map',
      value: image?.id ?? '',
      choices: [
        { id: '', label: 'Modern map only' },
        ...overlays.map(({ id, title }) => ({ id, label: title })),
      ],
      choose,
    }),
    image && h(
      'label',
      { className: 'MapExplorer_Control' },
      'Opacity · ' + opacity + '%',
      h('input', {
        className: 'MapExplorer_Range',
        type: 'range',
        min: 0,
        max: 100,
        value: opacity,
        onInput: (e) => setOpacity(e.currentTarget.valueAsNumber),
      }),
    ),
    image && h(
      'div',
      { className: 'MapExplorer_Links' },
      h('a', { href: image.url }, 'Open map scan'),
      source,
    ),
  )

let Surface = (
  { title, settings, groups, overlay, opacity, choose, focus }: {
    title: string
    settings: MapSettings
    groups: MapGroup[]
    overlay?: MapImage
    opacity: number
    choose: (id: string) => void
    focus?: { at: LngLat }
  },
) => {
  let [map, ready] = useState<MapLibre>()
  let points = useMemo(
    () => groups.flatMap(({ id, at }) => at ? [{ id, at }] : []),
    [groups],
  )
  let visible = () => points.map(({ at }) => at)
  useEffect(() => {
    if (map && overlay) fitPoints(map, overlay.corners)
  }, [map, overlay])
  useEffect(() => {
    if (map && focus) fitPoints(map, [focus.at])
  }, [map, focus])
  let zoom = (label: string, onClick: () => void) =>
    h(Button, { className: 'MapExplorer_ZoomButton', onClick }, label)
  return h(
    'div',
    { className: 'MapExplorer_Surface' },
    h(Map, {
      title,
      center: settings.center,
      zoom: settings.zoom,
      points,
      overlay: overlay && { ...overlay, opacity: opacity / 100 },
      onPoint: choose,
      onMap: (drawing) => {
        if (!overlay) fitPoints(drawing, visible())
        ready(drawing)
      },
    }),
    map && h(
      'div',
      { className: 'MapExplorer_Zoom' },
      zoom('Zoom in', () => map.zoomIn()),
      zoom('Zoom out', () => map.zoomOut()),
      zoom('Show all pins', () => fitPoints(map, visible())),
    ),
  )
}

let PlaceList = (
  { title, groups, active, choose }: {
    title: string
    groups: MapGroup[]
    active: string
    choose: (group: MapGroup) => void
  },
) =>
  groups.length
    ? h(
      'details',
      { open: true, className: 'MapExplorer_List' },
      h('summary', {}, title + ' (' + groups.length + ')'),
      h(
        'ul',
        { className: 'MapExplorer_Places' },
        groups.map((group) =>
          h(
            'li',
            { key: group.id },
            h(
              'button',
              {
                type: 'button',
                className: 'MapExplorer_Place',
                'aria-pressed': active === group.id,
                onClick: () => choose(group),
              },
              group.label,
              group.entries.length ? ' · ' + group.entries.length : '',
            ),
          )
        ),
      ),
    )
    : null

export let MapExplorer = <Group extends MapGroup, Image extends MapImage>(
  { title, groups, layers, allLayers, overlays, settings, details, source }:
    Props<Group, Image>,
): ReactElement => {
  let [year, setYear] = useState<number | null>(null)
  let [layer, selectLayer] = useState('')
  let [image, chooseImage] = useState(
    settings.historical ? overlays[0]?.id : '',
  )
  let [opacity, setOpacity] = useState(settings.opacity)
  let [active, selectPlace] = useState('')
  let [focus, zoom] = useState<{ at: LngLat }>()
  let [search, setSearch] = useState('')
  let today = new Date().getFullYear()
  let overlay = overlays.find(({ id }) => id === image)
  let range = useMemo(() => limits(groups, overlays, today), [
    groups,
    overlays,
    today,
  ])
  let shown = useMemo(() => shownIn(groups, year, layer, today), [
    groups,
    year,
    layer,
    today,
  ])
  let selected = shown.find(({ id }) => id === active)
  let listed = shown.filter(({ label }) =>
    label.toLowerCase().includes(search.trim().toLowerCase())
  )
  let choose = (group: MapGroup) => {
    selectPlace(group.id)
    if (group.at) zoom({ at: group.at })
  }
  return h(
    'div',
    { className: 'MapExplorer' },
    h(
      'div',
      { className: 'MapExplorer_Controls' },
      range && h(YearSlider, {
        range,
        year,
        onYear: setYear,
        initial: yearOf(overlay?.date, today),
      }),
      layers.length > 0 && h(Select, {
        label: 'Place layer',
        value: layer,
        choices: [{ id: '', label: allLayers }, ...layers],
        choose: selectLayer,
      }),
      overlays.length > 0 &&
        h(Images, {
          overlays,
          image: overlay,
          choose: chooseImage,
          opacity,
          setOpacity,
          source: overlay && source?.(overlay),
        }),
    ),
    h(
      'div',
      { className: 'MapExplorer_Content' },
      h(Surface, {
        title,
        settings,
        groups: shown,
        overlay,
        opacity,
        choose: selectPlace,
        focus,
      }),
      h(
        'aside',
        { className: 'MapExplorer_Panel', 'aria-label': 'Map places' },
        selected && h(
          'section',
          {
            key: selected.id,
            className: 'MapExplorer_Details',
            'aria-label': selected.label,
          },
          h('h3', {}, selected.label),
          (selected.precision || !selected.at) && h(
            'p',
            {},
            selected.at ? selected.precision : 'Coordinates unconfirmed',
          ),
          details(selected),
        ),
        h('input', {
          className: 'Field MapExplorer_Search',
          type: 'search',
          value: search,
          placeholder: 'Find a place',
          'aria-label': 'Find a place',
          onInput: (e) => setSearch(e.currentTarget.value),
        }),
        listed.length === 0 && h('p', {}, 'No places match.'),
        h(PlaceList, {
          title: 'On the map',
          groups: listed.filter(({ at }) => at),
          active,
          choose,
        }),
        h(PlaceList, {
          title: 'Awaiting coordinates',
          groups: listed.filter(({ at }) => !at),
          active,
          choose,
        }),
      ),
    ),
  )
}
