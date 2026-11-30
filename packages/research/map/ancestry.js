import {
  eidOf,
  entryOf,
  indexById,
  linkedSubjects,
  overlayOf,
  placeGroups,
  spelling,
} from './model.js'
import { historicalRows, readAll, readScans } from './store.js'
import { historyScope } from './topics.js'

let layers = [
  { id: 'birth', label: 'Births' },
  { id: 'marriage', label: 'Marriages' },
  { id: 'home', label: 'Homes' },
  { id: 'burial', label: 'Burials' },
  { id: 'other', label: 'Other family events and places' },
]

let layersOf = (label = '') => {
  let categories = [
    ['birth', /\bbirth\b|\bbirthplace\b/i],
    ['marriage', /\bmarriage\b|\bwedding\b/i],
    ['home', /\bresidence\b|\bcensus\b|\bhome\b|\bhousehold\b/i],
    ['burial', /\bburial\b|\bgrave\b|\bcemetery\b/i],
  ].filter(([, pattern]) => pattern.test(label)).map(([id]) => id)
  return categories.length ? categories : ['other']
}

let birthKey = (id, name) => id + '\n' + spelling(name)

export let familyMap = (data, files) => {
  let { places, mentions, events, people, facts, scans, familyScans } = data
  let { topics, main } = historyScope(data)
  let peopleById = indexById(people)
  let eventsById = indexById(events)
  let factsById = indexById(facts)
  let family = mentions.filter(
    ({ entity, research_place_record: { subject } }) => {
      let id = eidOf(subject)
      return !topics(entity.eid).length &&
        (peopleById.has(id) || eventsById.has(id) || factsById.has(id))
    },
  )
  let linked = linkedSubjects(family, places)
  let births = new Set()
  let placesById = indexById(places)
  let groups = placeGroups(places)
  for (let row of places) {
    if (!main.has(row.entity.eid)) {
      groups.place(row.entity.eid).layers = ['other']
    }
  }
  for (let row of family) {
    let { place, subject, from, to } = row.research_place_record
    let event = eventsById.get(eidOf(subject))?.genealogy_event
    let fact = factsById.get(eidOf(subject))?.ancestor_fact
    let label = row.doc?.title ?? event?.kind ?? fact?.field ??
      'Family place record'
    let categories = layersOf(event?.kind || fact?.field || label)
    let person = event?.subject ?? fact?.subject ?? subject
    if (categories.includes('birth') && placesById.has(eidOf(place))) {
      let site = placesById.get(eidOf(place))
      for (
        let name of [site.doc?.title, ...site.research_place?.recorded_as ?? []]
      ) {
        births.add(birthKey(eidOf(person), name))
      }
    }
    groups.add(
      eidOf(place),
      undefined,
      entryOf(row, {
        label,
        from: from || event?.date,
        to,
        subject: person,
        source: event?.source,
        layers: categories,
      }),
    )
  }
  for (let row of facts) {
    let { subject, field, value } = row.ancestor_fact
    let birth = field === 'birthplace'
    let person = peopleById.get(eidOf(subject))
    if (birth) births.add(birthKey(eidOf(subject), value))
    if (!linked.has(row.entity.eid) && value) {
      groups.add(
        undefined,
        value,
        entryOf(row, {
          label: birth ? 'Birth' : 'Residence',
          from: birth ? person?.ancestor_person?.born : undefined,
          subject,
          layers: [birth ? 'birth' : 'home'],
        }),
      )
    }
  }
  for (let row of people) {
    let { birthplace, born } = row.ancestor_person ?? {}
    if (birthplace && !births.has(birthKey(row.entity.eid, birthplace))) {
      groups.add(
        undefined,
        birthplace,
        entryOf(row, {
          label: 'Birth',
          from: born,
          subject: row.entity.eid,
          layers: ['birth'],
        }),
      )
    }
  }
  for (let row of events) {
    let { place, kind, date, subject, source } = row.genealogy_event ?? {}
    if (!linked.has(row.entity.eid)) {
      groups.add(
        undefined,
        place || undefined,
        entryOf(row, {
          label: kind,
          from: date,
          subject,
          source,
          layers: layersOf(kind),
        }),
      )
    }
  }
  for (let row of places) {
    let id = row.entity.eid
    if (main.has(id)) continue
    let group = groups.place(id)
    if (group.entries.length === 0) group.layers = ['other']
  }
  return {
    title: 'Family places and events',
    layers,
    allLayers: 'All family places and events',
    settings: { center: [0, 20], zoom: 2, opacity: 65 },
    groups: groups.listed(),
    overlays: scans.filter((row) => familyScans.has(row.entity.eid))
      .flatMap((row) => overlayOf(row, files) ?? []),
    people: peopleById,
  }
}

export let readFamilyMap = async (app, files) => {
  let [history, scans, events, people, facts] = await Promise.all([
    historicalRows(app),
    readScans(app),
    readAll(
      app,
      '.genealogy_event&.fields=genealogy_event.kind,genealogy_event.place,genealogy_event.date,genealogy_event.subject,genealogy_event.source',
    ),
    readAll(
      app,
      '.ancestor_person&.fields=ancestor_person.first,ancestor_person.last,ancestor_person.birthplace,ancestor_person.born',
    ),
    readAll(
      app,
      '.ancestor_fact.field=birthplace,residence&.fields=ancestor_fact',
    ),
  ])
  return familyMap({ ...history, ...scans, events, people, facts }, files)
}
