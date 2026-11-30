import { fitPoints, Map } from '@yaks/maps/Map'
import { h, render } from 'preact'
import { familyMap, familyRows, readFamilyPlaces } from './map/ancestry.js'
import { PlaceDetails } from './map/evidence.js'
import { nameOf } from './map/model.js'
import { yearOf } from './kit/timeline.ts'
import { trackLayers, tracksThrough } from './kit/tracks.ts'
import { datedEvents } from './map/tracks.js'
import { canvasGestures } from './canvas-gestures.js'

let option = (label, value) => new Option(label, value)
let today = () => new Date().getFullYear()

export let mountFamilyMap = (
  { root, host, app, db, parentsOf, wheel, selectPerson },
) => {
  let el = (id) => root.querySelector('#' + id)
  let layer = el('map-layer')
  let people = el('map-people')
  let scan = el('map-scan')
  let opacity = el('map-opacity')
  let places = el('map-places')
  let placeDetail = el('map-place-detail')
  let status = el('map-status')
  let files = new URL('./api/blob/', document.baseURI).href
  let state, data, model, current, drawing, initial = true, read
  let groups = []
  let tracks = []
  let events = []
  let showTracks
  let scope = () => {
    if (!people.value) return
    let ids = new Set([state.selected])
    if (people.value === 'line') {
      for (let id of ids) {
        for (let parent of parentsOf(id)) ids.add(parent.eid)
      }
    }
    return ids
  }
  let year = (value) => yearOf(value, today())
  let pickEvent = (event) => selectPerson(event.person)
  let points = []
  let pendingCenter = false

  let href = (row) => {
    let id = encodeURIComponent(row.entity.eid)
    if (row.genealogy_document) return '#documents?id=' + id
    if (row.genealogy_source) return '#research?id=' + id
    if (row.genealogy_photo) return '#photos?id=' + id
  }
  let showPersonPlaces = (id) => {
    let matching = groups.filter(({ entries }) =>
      entries.some(({ subject }) => subject === id)
    )
    let locations = matching.flatMap(({ at }) => at ? [at] : [])
    if (locations.length && drawing) fitPoints(drawing, locations, 10)
    status.textContent = !matching.length
      ? 'No family events for this person in the current view.'
      : !locations.length
      ? 'This person’s recorded places are in the Places list.'
      : ''
  }
  let choose = (id, move = false) => {
    let group = groups.find((item) => item.id === id)
    if (!group) return
    let subjects = new Set(group.entries.map(({ subject }) => subject))
    current = group.id
    if (move && group.at && drawing) fitPoints(drawing, [group.at], 11)
    if (!move && subjects.size === 1) selectPerson([...subjects][0])
    else {
      places.open = true
      renderPlaces()
    }
  }
  let button = (text, action, props = {}) =>
    h('button', { type: 'button', onClick: action, ...props }, text)
  let renderPlaces = () => {
    if (!places.open) return
    let group = groups.find(({ id }) => id === current)
    let list = (label, items) =>
      items.length
        ? h(
          'section',
          null,
          h('h4', null, label),
          h(
            'ul',
            null,
            items.map((item) =>
              h(
                'li',
                { key: item.id },
                button(
                  item.label + ' · ' + item.entries.length,
                  () => choose(item.id, true),
                ),
              )
            ),
          ),
        )
        : null
    render(
      group
        ? h(
          'section',
          { key: group.id },
          button('All places', () => {
            current = undefined
            renderPlaces()
          }),
          h('h4', null, group.label),
          ...[...new Set(group.entries.map(({ subject }) => subject))].map((
            id,
          ) =>
            button(nameOf(model.people.get(id)), () => selectPerson(id), {
              key: id,
            })
          ),
          h(PlaceDetails, { app, group, people: model.people, href, files }),
        )
        : h(
          'div',
          null,
          list('On the map', groups.filter(({ at }) => at)),
          list('Awaiting a location', groups.filter(({ at }) => !at)),
          !groups.length && h('p', null, 'No family places in this view.'),
        ),
      placeDetail,
    )
  }
  let fit = () => {
    if (!drawing) return
    if (points.length) fitPoints(drawing, points.map(({ at }) => at), 11)
    else {drawing.jumpTo({
        center: model.settings.center,
        zoom: model.settings.zoom,
      })}
  }
  let paint = () => {
    if (!model || !state) return
    let peopleInView = scope()
    let inLayer = model.groups.flatMap((group) => {
      let entries = group.entries.filter((entry) =>
        (!layer.value || entry.layers.includes(layer.value)) &&
        (!peopleInView || peopleInView.has(entry.subject))
      )
      return entries.length ? [{ ...group, entries }] : []
    })
    groups = inLayer.flatMap((group) => {
      let entries = group.entries.filter((entry) =>
        state.year === null || (year(entry.from) ?? Infinity) <= state.year
      )
      return entries.length ? [{ ...group, entries }] : []
    })
    events = datedEvents(inLayer, model.people, year)
    tracks = tracksThrough(events, state.year)
    points = groups.flatMap(({ id, at }) => at ? [{ id, at }] : [])
    let undated = groups.flatMap(({ id, at, entries }) =>
      at && !entries.some((entry) => year(entry.from)) ? [{ id, at }] : []
    )
    el('family-play').disabled = !events.length
    showTracks?.(tracks, state.selected)
    let overlay = model.overlays.find(({ id }) => id === scan.value)
    el('map-opacity-label').hidden = !overlay
    let source = el('map-scan-source')
    source.hidden = !overlay
    if (overlay) source.href = href(overlay.row)
    status.textContent = points.length
      ? ''
      : 'No located family events in this view. Check Places for unlocated records.'
    render(
      h(Map, {
        ...model.settings,
        title: model.title,
        fill: true,
        points: undated,
        overlay: overlay &&
          { ...overlay, opacity: opacity.valueAsNumber / 100 },
        onPoint: choose,
        onMap: (map) => {
          drawing = map
          mapGestures(map, wheel)
          map.once('load', () => {
            showTracks = trackLayers(map, pickEvent)
            showTracks(tracks, state.selected)
          })
          if (initial) {
            initial = false
            if (pendingCenter) showPersonPlaces(state.selected)
            else fit()
            pendingCenter = false
          }
        },
      }),
      host,
    )
    renderPlaces()
  }
  let update = (next, entered) => {
    let refocus = state && state.selected !== next.selected
    state = next
    if (data) {
      model = familyMap({ ...data, ...familyRows(db) }, files)
      paint()
      if (refocus) showPersonPlaces(state.selected)
      if (entered && drawing) requestAnimationFrame(() => drawing.resize())
    } else {
      if (refocus) pendingCenter = true
      refresh()
    }
  }
  let refresh = () => {
    if (read) return read
    status.textContent = 'Opening the map…'
    read = readFamilyPlaces(app).then((rows) => {
      let first = !data
      data = rows
      model = familyMap({ ...data, ...familyRows(db) }, files)
      if (first) {
        layer.replaceChildren(
          option(model.allLayers, ''),
          ...model.layers.map(({ id, label }) => option(label, id)),
        )
      }
      let chosen = scan.value
      scan.replaceChildren(
        option('Modern map only', ''),
        ...model.overlays.map(({ id, title }) => option(title, id)),
      )
      scan.value = model.overlays.some(({ id }) => id === chosen) ? chosen : ''
      el('map-scan-label').hidden = !model.overlays.length
      paint()
    }).catch((error) => {
      status.textContent =
        'Could not load family places. Reopen the map to retry.'
      if (error.status == null) globalThis.reportError(error)
    }).finally(() => {
      read = undefined
    })
    return read
  }
  layer.onchange = paint
  people.onchange = () => {
    paint()
    fit()
  }
  opacity.oninput = paint
  scan.onchange = () => {
    paint()
    let overlay = model?.overlays.find(({ id }) => id === scan.value)
    if (overlay && drawing) fitPoints(drawing, overlay.corners)
    else fit()
  }
  places.ontoggle = () => renderPlaces()
  return {
    update,
    refresh,
    years: () =>
      [...new Set(events.map(({ year }) => year))].sort((a, b) => a - b),
    fit,
    center: showPersonPlaces,
    zoom: (factor) =>
      drawing?.zoomTo(drawing.getZoom() + Math.log2(factor), { duration: 0 }),
  }
}
let mapGestures = (map, wheelMode) => {
  map.scrollZoom.disable()
  map.dragRotate.disable()
  map.touchZoomRotate.disableRotation()
  canvasGestures(map.getCanvasContainer(), {
    wheelMode,
    panBy: (dx, dy) => map.panBy([-dx, -dy], { duration: 0 }),
    zoomAt: (factor, x, y) => {
      let zoom = map.getZoom() + Math.log2(factor)
      let anchor = map.unproject([x, y])
      map.jumpTo({ zoom, center: map.getCenter() })
      let point = map.project(anchor)
      map.panBy([point.x - x, point.y - y], { duration: 0 })
    },
  })
}
