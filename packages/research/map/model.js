export let eidOf = (ref) => typeof ref === 'string' ? ref : ref?.eid

export let nameOf = (row) =>
  row?.doc?.title ||
  [row?.ancestor_person?.first, row?.ancestor_person?.last].filter(Boolean)
    .join(' ') ||
  row?.genealogy_event?.kind || row?.ancestor_fact?.field || 'Archive record'

export let indexById = (rows) =>
  new Map(rows.map((row) => [row.entity.eid, row]))

let at = (point) =>
  Array.isArray(point) && point.length === 2 &&
    point.every(Number.isFinite) &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 85
    ? point
    : undefined

export let spelling = (text) =>
  text?.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

let namedPlaces = (places) => {
  let names = new Map()
  for (let row of places) {
    let id = row.entity.eid
    for (
      let name of [
        row.doc?.title,
        ...(row.research_place?.recorded_as ?? []),
      ].map(spelling).filter(Boolean)
    ) {
      names.set(name, names.has(name) && names.get(name) !== id ? null : id)
    }
  }
  return names
}

let placeOf = (row) => ({
  id: row.entity.eid,
  label: nameOf(row),
  precision: row.research_place?.precision,
  at: at([row.research_place?.longitude, row.research_place?.latitude]),
  row,
  entries: [],
  layers: [],
})

export let entryOf = (
  row,
  { label = nameOf(row), from, to, subject, source, layers },
) => ({
  id: row.entity.eid,
  label,
  from,
  to,
  subject: eidOf(subject),
  source: eidOf(source),
  row,
  layers,
})

export let placeGroups = (places) => {
  let catalog = new Map(places.map((row) => [row.entity.eid, placeOf(row)]))
  let names = namedPlaces(places)
  let groups = new Map()
  let place = (id, text = 'Place not recorded') => {
    let name = spelling(text)
    let key = (catalog.has(id) ? id : names.get(name)) ?? 'text:' + name
    if (!groups.has(key)) {
      groups.set(
        key,
        catalog.get(key) ?? {
          id: key,
          label: text,
          entries: [],
          layers: [],
        },
      )
    }
    return groups.get(key)
  }
  return {
    place,
    add: (id, text, entry) => place(id, text).entries.push(entry),
    listed: () =>
      [...groups.values()].sort((a, b) => a.label.localeCompare(b.label)),
  }
}

export let linkedSubjects = (mentions, places) => {
  let known = new Set(places.map((row) => row.entity.eid))
  return new Set(
    mentions.filter(({ research_place_record: { place } }) =>
      known.has(eidOf(place))
    ).map(({ research_place_record: { subject } }) => eidOf(subject)),
  )
}

export let overlayOf = (row, files) => {
  let corners = row.historical_map?.corners
  let { file, date } = row.genealogy_document ?? {}
  if (
    !Array.isArray(corners) || corners.length !== 4 ||
    !corners.every(at) || !/^[a-f0-9]{64}$/i.test(file ?? '')
  ) return
  return {
    id: row.entity.eid,
    title: nameOf(row),
    date,
    corners,
    url: new URL(file, files).href,
    row,
  }
}
