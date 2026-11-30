import { fitPoints, Map as Basemap } from '@yaks/maps/Map'
import { YearSlider } from '@yaks/maps/YearSlider'
import { Button, Notice } from '@yaks/ui/parts'
import { h } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { inYear, limits, nameOf } from './model.js'
import { readMap, readRecord } from './store.js'

let useRead = (read, from) => {
  let [state, set] = useState({})
  useEffect(() => {
    let current = true
    read().then((value) => {
      if (current) set({ value })
    }).catch((error) => {
      if (current) set({ error: error.message })
      if (error.status == null) globalThis.reportError(error)
    })
    return () => {
      current = false
    }
  }, from)
  return state
}

let note = (text) => text && h('p', { class: 'ArchiveMap_Note' }, text)

let recordLink = (row, href, title) => {
  let to = row && href(row)
  return to && h('a', { href: to }, title ?? nameOf(row))
}

let original = (row, files) => {
  let file = row?.genealogy_document?.file
  if (/^[a-f0-9]{64}$/i.test(file ?? '')) {
    return h('a', { href: new URL(file, files).href }, 'Open original')
  }
}

let Evidence = ({ app, entry, href, files }) => {
  let { value, error } = useRead(() => readRecord(app, entry), [app, entry.id])
  if (error) return h(Notice, { mod: 'negative', role: 'alert' }, error)
  if (!value) return h('p', { role: 'status' }, 'Opening record…')
  let { record, subject, sources } = value
  let event = record?.genealogy_event
  let fact = record?.ancestor_fact
  return h(
    'div',
    { class: 'ArchiveMap_Evidence' },
    note(record?.doc?.body || event?.detail || (fact && fact.value)),
    (event?.certainty || fact?.confidence) &&
      note(event?.certainty || fact?.confidence),
    h(
      'div',
      { class: 'ArchiveMap_Links' },
      recordLink(subject, href),
      subject?.entity.eid !== record?.entity.eid &&
        recordLink(record, href, 'Open archive record'),
      original(record, files),
    ),
    sources.length
      ? h(
        'ul',
        { class: 'ArchiveMap_Sources' },
        sources.map((source, i) =>
          h(
            'li',
            { key: i },
            recordLink(source.row, href) || nameOf(source.row),
            source.locator && ' · ' + source.locator,
            source.stance && ' · ' + source.stance,
            source.note && note(source.note),
          )
        ),
      )
      : h('p', {}, 'No separate citation recorded.'),
  )
}

let Place = ({ app, group, people, href, files }) => {
  let row = group.row
  let parent = row?.research_place.parent
  return h(
    'section',
    { class: 'ArchiveMap_Details', 'aria-label': group.label },
    h('h3', {}, group.label),
    note(group.at ? group.precision : 'Coordinates unconfirmed'),
    row &&
      h(
        'details',
        { open: group.entries.length === 0 },
        h('summary', {}, 'Place record and sources'),
        h(RecordBody, { app, entry: { id: group.id, row }, href, files }),
      ),
    parent &&
      h(
        'p',
        {},
        recordLink(
          {
            entity: { eid: typeof parent === 'string' ? parent : parent.eid },
            research_place: {},
          },
          href,
          'Open surrounding place',
        ),
      ),
    group.entries.map((entry) => {
      let person = people.get(entry.subject)
      let label = [entry.label, person && nameOf(person)].filter(Boolean).join(
        ' · ',
      )
      let date = [entry.from, entry.to].filter(Boolean).join(' – ')
      return h(
        'details',
        {
          key: entry.id,
          class: 'ArchiveMap_Record',
          open: group.entries.length === 1,
        },
        h('summary', {}, label || 'Archive record', date && ' · ' + date),
        h(RecordBody, { app, entry, href, files }),
      )
    }),
  )
}

let RecordBody = (props) => {
  let [opened, open] = useState(false)
  let root = useRef(null)
  useEffect(() => {
    let details = root.current.parentElement
    let toggle = () => {
      if (details.open) open(true)
    }
    details.addEventListener('toggle', toggle)
    toggle()
    return () => details.removeEventListener('toggle', toggle)
  }, [])
  return h('div', { ref: root }, opened && h(Evidence, props))
}

let MapSurface = ({ groups, overlay, opacity, choose, zoomRequested }) => {
  let [map, ready] = useState(null)
  let center = useRef(overlay?.corners[0] ?? [0, 20])
  let points = useMemo(
    () => groups.flatMap(({ id, at }) => at ? [{ id, at }] : []),
    [groups],
  )
  let visible = () => points.map(({ at }) => at)
  useEffect(() => {
    if (map && overlay) fitPoints(map, overlay.corners)
  }, [map, overlay])
  useEffect(() => {
    if (map && zoomRequested) fitPoints(map, [zoomRequested.at])
  }, [map, zoomRequested])
  return h(
    'div',
    { class: 'ArchiveMap_Surface' },
    h(Basemap, {
      title: 'Map of places in the archive',
      center: center.current,
      zoom: 2,
      points,
      overlay: overlay && { ...overlay, opacity: opacity / 100 },
      onPoint: choose,
      onMap: (drawing) => {
        if (!overlay) fitPoints(drawing, visible())
        ready(drawing)
      },
    }),
    map &&
      h(
        'div',
        { class: 'ArchiveMap_Zoom' },
        h(
          Button,
          { className: 'ArchiveMap_ZoomButton', onClick: () => map.zoomIn() },
          'Zoom in',
        ),
        h(
          Button,
          { className: 'ArchiveMap_ZoomButton', onClick: () => map.zoomOut() },
          'Zoom out',
        ),
        h(Button, {
          className: 'ArchiveMap_ZoomButton',
          onClick: () => fitPoints(map, visible()),
        }, 'Show all pins'),
      ),
  )
}

let Overlay = ({ overlays, overlay, choose, opacity, setOpacity, href }) =>
  h(
    'div',
    { class: 'ArchiveMap_Overlay' },
    h(
      'label',
      { class: 'ArchiveMap_Control' },
      'Historical map',
      h(
        'select',
        {
          class: 'Field ArchiveMap_Layer',
          value: overlay?.id ?? '',
          onChange: (e) => choose(e.currentTarget.value),
        },
        h('option', { value: '' }, 'Modern map only'),
        overlays.map((layer) =>
          h('option', { key: layer.id, value: layer.id }, layer.title)
        ),
      ),
    ),
    overlay &&
      h(
        'label',
        { class: 'ArchiveMap_Control' },
        'Opacity · ' + opacity + '%',
        h('input', {
          class: 'ArchiveMap_Range',
          type: 'range',
          min: 0,
          max: 100,
          value: opacity,
          onInput: (e) => setOpacity(e.currentTarget.valueAsNumber),
        }),
      ),
    overlay &&
      h(
        'div',
        { class: 'ArchiveMap_Links' },
        h('a', { href: overlay.url }, 'Open map scan'),
        recordLink(overlay.row, href, 'Map source record'),
      ),
  )

let PlaceList = ({ title, groups, active, choose }) =>
  groups.length
    ? h(
      'details',
      { open: true, class: 'ArchiveMap_List' },
      h('summary', {}, title + ' (' + groups.length + ')'),
      h(
        'ul',
        { class: 'ArchiveMap_Places' },
        groups.map((place) =>
          h(
            'li',
            { key: place.id },
            h(
              'button',
              {
                type: 'button',
                class: 'ArchiveMap_Place',
                'aria-pressed': active === place.id,
                onClick: () => choose(place),
              },
              place.label,
              place.entries.length ? ' · ' + place.entries.length : '',
            ),
          )
        ),
      ),
    )
    : null

let View = ({ app, files, href, groups, overlays, people }) => {
  let [year, setYear] = useState(null)
  let [layer, selectLayer] = useState(overlays[0]?.id)
  let [opacity, setOpacity] = useState(65)
  let [active, selectPlace] = useState('')
  let [zoomRequested, zoom] = useState(null)
  let [search, setSearch] = useState('')
  let today = new Date().getFullYear()
  let overlay = overlays.find(({ id }) => id === layer)
  let range = limits(groups, overlays, today)
  let shown = useMemo(() => inYear(groups, year, today), [groups, year, today])
  let selected = shown.find(({ id }) => id === active)
  let listed = shown.filter(({ label }) =>
    label.toLowerCase().includes(search.trim().toLowerCase())
  )
  let choose = (place) => {
    selectPlace(place.id)
    if (place.at) zoom({ at: place.at })
  }
  return h(
    'div',
    { class: 'ArchiveMap' },
    h(
      'div',
      { class: 'ArchiveMap_Controls' },
      range &&
        h(YearSlider, {
          range,
          year,
          onYear: setYear,
          initial: Number(overlay?.date) || undefined,
        }),
      overlays.length > 0 &&
        h(Overlay, {
          overlays,
          overlay,
          choose: selectLayer,
          opacity,
          setOpacity,
          href,
        }),
    ),
    h(
      'div',
      { class: 'ArchiveMap_Content' },
      h(MapSurface, {
        groups: shown,
        overlay,
        opacity,
        choose: selectPlace,
        zoomRequested,
      }),
      h(
        'aside',
        { class: 'ArchiveMap_Panel', 'aria-label': 'Archive places' },
        selected &&
          h(Place, {
            key: selected.id,
            app,
            group: selected,
            people,
            href,
            files,
          }),
        h('input', {
          class: 'Field ArchiveMap_Search',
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

export let ArchiveMap = ({ app, files, href }) => {
  let { value, error } = useRead(() => readMap(app, files), [app, files])
  if (error) return h(Notice, { mod: 'negative', role: 'alert' }, error)
  if (!value) return h('p', { role: 'status' }, 'Opening the archive map…')
  return h(View, { ...value, app, files, href })
}
