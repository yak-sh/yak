import {
  eidOf,
  entryOf,
  indexById,
  linkedSubjects,
  overlayOf,
  placeGroups,
  spelling,
} from './model.js'
import { placeRows, readAll, readScans } from './store.js'
import { topicsOf } from './topics.js'

let layers = [
  { id: 'birth', label: 'Births' },
  { id: 'marriage', label: 'Marriages' },
  { id: 'home', label: 'Homes' },
  { id: 'burial', label: 'Burials' },
]

let layersOf = (label = '') => {
  let categories = [
    ['birth', /\bbirth\b|\bbirthplace\b/i],
    ['marriage', /\bmarriage\b|\bmarried\b|\bwedding\b/i],
    ['home', /\bresidence\b|\bcensus\b|\bhome\b|\bhousehold\b/i],
    ['burial', /\bburial\b|\bburied\b|\bgrave\b|\bcemetery\b/i],
  ].filter(([, pattern]) => pattern.test(label)).map(([id]) => id)
  return categories
}

let birthKey = (id, name) => id + '\n' + spelling(name)

export let familyMap = (data, files) => {
  let { places, mentions, events, people, facts, scans, familyScans } = data
  let topics = topicsOf(data.links ?? [])
  let peopleById = indexById(people)
  let eventsById = indexById(events)
  let factsById = indexById(facts)
  let family = mentions.flatMap((row) => {
    let { place, subject, from, to } = row.research_place_record
    let event = eventsById.get(eidOf(subject))?.genealogy_event
    let fact = factsById.get(eidOf(subject))?.ancestor_fact
    let person = event?.subject ?? fact?.subject ?? subject
    let label = row.doc?.title ?? event?.kind ?? fact?.field
    let categories = layersOf(event?.kind || fact?.field || label)
    if (
      !categories.length || !peopleById.has(eidOf(person)) ||
      topics(row.entity.eid).length
    ) return []
    return [{ row, place, from, to, event, person, label, categories }]
  })
  let linked = linkedSubjects(family.map(({ row }) => row), places)
  let births = new Set()
  let placesById = indexById(places)
  let groups = placeGroups(places)
  for (
    let { row, place, from, to, event, person, label, categories } of family
  ) {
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
    let person = peopleById.get(eidOf(subject))
    if (!person || !['birthplace', 'residence'].includes(field) || !value) {
      continue
    }
    let birth = field === 'birthplace'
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
    let categories = layersOf(kind)
    if (
      categories.length && peopleById.has(eidOf(subject)) &&
      !linked.has(row.entity.eid)
    ) {
      groups.add(
        undefined,
        place || undefined,
        entryOf(row, {
          label: kind,
          from: date,
          subject,
          source,
          layers: categories,
        }),
      )
    }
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

export let readFamilyPlaces = async (app) => {
  let [places, scans, links] = await Promise.all([
    placeRows(app),
    readScans(app),
    readAll(app, '.history_topic_subject&.fields=history_topic_subject'),
  ])
  return { ...places, ...scans, links }
}

export let familyRows = (db) => {
  let rows = (items, component) =>
    items.map(({ eid, doc, ...record }) => ({
      entity: { eid },
      doc,
      [component]: record,
    }))
  return {
    people: rows(db.people, 'ancestor_person'),
    events: rows(db.events, 'genealogy_event'),
    facts: rows(db.facts, 'ancestor_fact'),
  }
}
