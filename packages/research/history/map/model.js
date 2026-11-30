export let eidOf = (ref) => typeof ref === 'string' ? ref : ref?.eid

export let nameOf = (row) =>
  row?.doc?.title ||
  [row?.ancestor_person?.first, row?.ancestor_person?.last].filter(Boolean)
    .join(' ') ||
  row?.genealogy_event?.kind || row?.ancestor_fact?.field || 'Archive record'

export let at = (point) =>
  Array.isArray(point) && point.length === 2 &&
    point.every(Number.isFinite) &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 85
    ? point
    : undefined

export let yearOf = (date, today) => {
  if (!date) return undefined
  if (/^present$/i.test(date.trim())) return today
  if (/^(before|after|by)\b/i.test(date.trim())) return undefined
  let year = date.match(/\b[1-9]\d{3}\b/)?.[0]
  return year ? Number(year) : undefined
}

export let span = (from, to, today) => {
  let start = yearOf(from, today)
  let end = yearOf(to, today) ??
    yearOf(from?.match(/\b\d{4}\s*(?:[-–—]|to|and)\s*(\d{4})\b/i)?.[1]) ??
    start
  return start && end >= start ? [start, end] : undefined
}

let spelling = (text) =>
  text?.normalize('NFC').trim().replace(/\s+/g, ' ')
    .toLowerCase()

let namedPlaces = (places) => {
  let names = new Map()
  for (let row of places) {
    let id = row.entity.eid
    for (
      let name of [
        row.doc?.title,
        ...(row.research_place.recorded_as ?? []),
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
  precision: row.research_place.precision,
  at: at([row.research_place.longitude, row.research_place.latitude]),
  row,
  entries: [],
})

let entryOf = (row, label, from, to, subject, source) => ({
  id: row.entity.eid,
  label,
  from,
  to,
  subject: eidOf(subject),
  source: eidOf(source),
  row,
})

let birthKey = (id, name) => id + '\n' + spelling(name)

export let groupsOf = ({
  places,
  mentions,
  history,
  events,
  people,
  facts,
}) => {
  let groups = new Map(places.map((row) => [row.entity.eid, placeOf(row)]))
  let names = namedPlaces(places)
  let persons = new Map(people.map((row) => [row.entity.eid, row]))
  let linked = new Set(
    mentions.map((row) => eidOf(row.research_place_record.subject)),
  )
  let births = new Set()
  let unknown = 'Place not recorded'
  let put = (id, text, entry) => {
    let name = spelling(text)
    let key = id ?? names.get(name) ?? (name && 'text:' + name)
    if (!key) return
    if (!groups.has(key)) {
      groups.set(key, { id: key, label: text, entries: [] })
    }
    groups.get(key).entries.push(entry)
  }
  for (let row of mentions) {
    let { place, subject, from, to } = row.research_place_record
    if (groups.has(eidOf(place))) {
      put(
        eidOf(place),
        undefined,
        entryOf(row, row.doc?.title, from, to, subject),
      )
    }
  }
  for (let row of history) {
    let { place, from, to } = row.history_event
    if (!linked.has(row.entity.eid)) {
      let id = eidOf(place)
      put(
        groups.has(id) ? id : undefined,
        unknown,
        entryOf(row, nameOf(row), from, to),
      )
    }
  }
  for (let row of facts) {
    let { subject, field, value } = row.ancestor_fact
    let p = persons.get(eidOf(subject))
    let birth = field === 'birthplace'
    if (birth) births.add(birthKey(eidOf(subject), value))
    if (!linked.has(row.entity.eid)) {
      put(
        undefined,
        value,
        entryOf(
          row,
          birth ? 'Birth' : 'Residence',
          birth ? p?.ancestor_person.born : undefined,
          undefined,
          subject,
        ),
      )
    }
  }
  for (let row of people) {
    let { birthplace, born } = row.ancestor_person
    if (
      birthplace && !linked.has(row.entity.eid) &&
      !births.has(birthKey(row.entity.eid, birthplace))
    ) {
      put(
        undefined,
        birthplace,
        entryOf(row, 'Birth', born, undefined, row.entity.eid),
      )
    }
  }
  for (let row of events) {
    let { place, kind, date, subject, source } = row.genealogy_event
    if (!linked.has(row.entity.eid)) {
      put(
        undefined,
        place || unknown,
        entryOf(row, kind, date, undefined, subject, source),
      )
    }
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label))
}

export let inYear = (groups, year, today) =>
  year == null ? groups : groups
    .map((group) => ({
      ...group,
      entries: group.entries.filter(({ from, to }) => {
        let years = span(from, to, today)
        return years && year >= years[0] && year <= years[1]
      }),
    }))
    .filter((group) => group.entries.length)

export let limits = (groups, overlays, today) => {
  let years = groups.flatMap((group) =>
    group.entries.flatMap(({ from, to }) => span(from, to, today) ?? [])
  ).concat(overlays.flatMap(({ date }) => yearOf(date, today) ?? []))
  return years.length
    ? [
      years.reduce((a, b) => Math.min(a, b)),
      years.reduce((a, b) => Math.max(a, b)),
    ]
    : undefined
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
