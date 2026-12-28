/** A map with dated places, point layers and registered historical images. */
import {
  type ChangeEvent,
  createElement as h,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Map as MapLibre } from 'maplibre-gl'
import {
  AppShell,
  Button,
  checked,
  Field,
  IconButton,
  Surface as Paint,
} from '@yaks/ui/parts'
// @ts-types="@yaks/ui/lucide"
import layersIcon from 'lucide/dist/esm/icons/layers.mjs'
// @ts-types="@yaks/ui/lucide"
import listIcon from 'lucide/dist/esm/icons/list.mjs'
// @ts-types="@yaks/ui/lucide"
import minus from 'lucide/dist/esm/icons/minus.mjs'
// @ts-types="@yaks/ui/lucide"
import plus from 'lucide/dist/esm/icons/plus.mjs'
// @ts-types="@yaks/ui/lucide"
import scan from 'lucide/dist/esm/icons/scan.mjs'
import type { LngLat } from './draw.ts'
import type { Overlay } from './layers.ts'
import { fitPoints, Map as MapView } from './Map.ts'
import { type Grouped, limits, shownIn, yearOf } from './timeline.ts'
import { YearSlider } from './YearSlider.ts'
import { type TrackEvent, trackLayers, tracksThrough } from './tracks.ts'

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
  fill?: boolean
  groups: Group[]
  layers: Choice[]
  allLayers: string
  overlays: Image[]
  settings: MapSettings
  details: (group: Group) => ReactNode
  source?: (image: Image) => ReactNode
  events?: (groups: Group[]) => TrackEvent[]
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
      h('a', checked({ href: image.url }), 'Open map scan'),
      source,
    ),
  )

let Surface = (
  {
    title,
    settings,
    groups,
    overlay,
    opacity,
    choose,
    focus,
    children,
    fill,
    tracks,
    tracksEnabled,
    person,
  }: {
    title: string
    settings: MapSettings
    groups: MapGroup[]
    overlay?: MapImage
    opacity: number
    choose: (id: string) => void
    focus?: { at: LngLat }
    children: ReactNode
    fill: boolean
    tracksEnabled: boolean
    tracks?: ReturnType<typeof tracksThrough>
    person?: string
  },
) => {
  let [map, ready] = useState<MapLibre>()
  let [showTracks, setTrackLayer] = useState<ReturnType<typeof trackLayers>>()
  let pick = useRef(choose)
  pick.current = choose
  useEffect(() => {
    showTracks?.(tracks ?? [], person)
  }, [showTracks, tracks, person])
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
  return h(
    AppShell.Canvas,
    { 'aria-label': title },
    h(MapView, {
      title,
      fill: true,
      cooperative: !fill,
      center: settings.center,
      zoom: settings.zoom,
      points: tracks ? [] : points,
      overlay: overlay && { ...overlay, opacity: opacity / 100 },
      onPoint: choose,
      onMap: (drawing) => {
        if (!overlay) fitPoints(drawing, visible())
        if (tracksEnabled) {
          drawing.once('load', () => {
            let show = trackLayers(
              drawing,
              (event) => pick.current(event.placeId),
            )
            setTrackLayer(() => show)
          })
        }
        ready(drawing)
      },
    }),
    children,
    map && h(
      AppShell.Float,
      { as: Paint.Raised, mod: 'bottom-start', className: 'MapExplorer_Tools' },
      h(IconButton, {
        of: plus,
        label: 'Zoom in',
        onClick: () => map.zoomIn(),
      }),
      h(IconButton, {
        of: minus,
        label: 'Zoom out',
        onClick: () => map.zoomOut(),
      }),
      h(IconButton, {
        of: scan,
        label: 'Show all pins',
        onClick: () => fitPoints(map, visible()),
      }),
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
  {
    title,
    groups,
    layers,
    allLayers,
    overlays,
    settings,
    details,
    source,
    events,
    fill = false,
  }: Props<Group, Image>,
): ReactElement => {
  let [year, setYear] = useState<number | null>(null)
  let [layer, selectLayer] = useState('')
  let [person, choosePerson] = useState('')
  let [playing, play] = useState(false)
  let [image, chooseImage] = useState(
    settings.historical ? overlays[0]?.id : '',
  )
  let [opacity, setOpacity] = useState(settings.opacity)
  let [active, selectPlace] = useState('')
  let [focus, zoom] = useState<{ at: LngLat }>()
  let [search, setSearch] = useState('')
  let [panel, showPanel] = useState<'filters' | 'places' | null>(null)
  let panelId = useId()
  let today = new Date().getFullYear()
  let overlay = overlays.find(({ id }) => id === image)
  let range = useMemo(() => limits(groups, overlays, today), [
    groups,
    overlays,
    today,
  ])
  let dated = useMemo(
    () => events?.(shownIn(groups, null, layer, today)) ?? [],
    [events, groups, layer, today],
  )
  let people = useMemo(
    () =>
      [...new Map(dated.map(({ person, name }) => [person, name]))]
        .map(([id, label]) => ({ id, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [dated],
  )
  let chosen = people.some(({ id }) => id === person) ? person : ''
  let trackMode = !!dated.length && (chosen || person === '*')
  let tracks = useMemo(
    () =>
      trackMode
        ? tracksThrough(dated, year, chosen ? new Set([chosen]) : undefined)
        : undefined,
    [dated, year, chosen, trackMode],
  )
  useEffect(() => {
    if (!playing || !tracks) return
    let years = [
      ...new Set(
        dated.filter((event) => !chosen || event.person === chosen)
          .map((event) => event.year),
      ),
    ].sort((a, b) => a - b)
    let next = year === null
      ? years[0]
      : years.find((candidate) => candidate > year)
    if (next === undefined) return play(false)
    let timer = setTimeout(() => setYear(next), 650)
    return () => clearTimeout(timer)
  }, [chosen, dated, playing, tracks, year])
  let shown = useMemo(() => {
    if (!tracks) return shownIn(groups, year, layer, today)
    let ids = new Set(
      tracks.flatMap(({ events }) => events.map(({ placeId }) => placeId)),
    )
    return shownIn(groups, null, layer, today).filter(({ id }) => ids.has(id))
  }, [groups, year, layer, today, tracks])
  let selected = shown.find(({ id }) => id === active)
  let listed = shown.filter(({ label }) =>
    label.toLowerCase().includes(search.trim().toLowerCase())
  )
  let choose = (group: MapGroup) => {
    selectPlace(group.id)
    if (group.at) zoom({ at: group.at })
  }
  let toggle = (next: typeof panel) => showPanel(panel === next ? null : next)
  let filters = range || layers.length > 0 || overlays.length > 0
  let count = shown.filter(({ at }) => at).length
  return h(
    AppShell,
    {
      mod: 'fill',
      className: fill ? 'MapExplorer' : 'MapExplorer MapExplorer-embedded',
    },
    h(
      AppShell.Body,
      {},
      h(Surface, {
        title,
        fill,
        settings,
        groups: shown,
        tracks,
        tracksEnabled: !!events,
        person: chosen,
        overlay,
        opacity,
        choose: (id) => {
          selectPlace(id)
          showPanel('places')
        },
        focus,
        children: h(
          AppShell.Float,
          { as: Paint.Raised, className: 'MapExplorer_Tools' },
          filters && h(IconButton, {
            of: layersIcon,
            label: 'Map filters',
            'aria-controls': panelId + '-filters',
            'aria-expanded': panel === 'filters',
            onClick: () => toggle('filters'),
          }),
          h(IconButton, {
            of: listIcon,
            label: 'Map places',
            'aria-controls': panelId + '-places',
            'aria-expanded': panel === 'places',
            onClick: () => toggle('places'),
          }),
        ),
      }),
      filters && h(
        AppShell.Panel,
        {
          mod: 'end',
          id: panelId + '-filters',
          hidden: panel !== 'filters',
          className: 'MapExplorer_Panel',
          'aria-label': 'Map filters',
        },
        range && h(YearSlider, {
          range,
          year,
          onYear: (year) => {
            play(false)
            setYear(year)
          },
          initial: yearOf(overlay?.date, today),
        }),
        people.length > 0 && h(Select, {
          label: 'People’s routes',
          value: trackMode ? person : '',
          choices: [
            { id: '', label: 'Show places' },
            { id: '*', label: 'Everyone’s routes' },
            ...people,
          ],
          choose: (person) => {
            play(false)
            choosePerson(person)
          },
        }),
        tracks && h(Button, {
          type: 'button',
          onClick: () => {
            if (!playing) setYear(null)
            play(!playing)
          },
        }, playing ? 'Pause' : 'Play routes'),
        layers.length > 0 && h(Select, {
          label: 'Place layer',
          value: layer,
          choices: [{ id: '', label: allLayers }, ...layers],
          choose: selectLayer,
        }),
        overlays.length > 0 && h(Images, {
          overlays,
          image: overlay,
          choose: chooseImage,
          opacity,
          setOpacity,
          source: overlay && source?.(overlay),
        }),
      ),
      h(
        AppShell.Panel,
        {
          mod: 'end',
          id: panelId + '-places',
          hidden: panel !== 'places',
          className: 'MapExplorer_Panel',
          'aria-label': 'Map places',
        },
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
        h(Field, {
          className: 'MapExplorer_Search',
          type: 'search',
          value: search,
          placeholder: 'Find a place',
          'aria-label': 'Find a place',
          onInput: (e: Event) =>
            setSearch((e.currentTarget as HTMLInputElement).value),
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
    h(
      AppShell.Status,
      {},
      h('span', {}, `${count} ${count === 1 ? 'pin' : 'pins'}`),
      h('span', {}, year ?? 'All years'),
    ),
  )
}
