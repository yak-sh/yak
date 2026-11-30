import {
  eidOf,
  entryOf,
  indexById,
  linkedSubjects,
  nameOf,
  overlayOf,
  placeGroups,
} from './model.js'
import { byIds, historicalRows, readAll, readScans } from './store.js'
import { historyScope } from './topics.js'

export let historyMap = (data, files) => {
  let {
    places,
    history,
    organizations,
    topics: rows,
    people,
    scans,
    familyScans,
  } = data
  let { topics, main, claims } = historyScope(data)
  let sites = indexById(places)
  let groups = placeGroups(places)
  let linked = linkedSubjects(claims, places)
  for (let row of places) {
    let id = row.entity.eid
    if (main.has(id)) groups.place(id).layers = topics(id)
  }
  for (let row of claims) {
    let { place, subject, from, to } = row.research_place_record
    let layers = topics(row.entity.eid, eidOf(place), eidOf(subject))
    groups.add(
      eidOf(place),
      undefined,
      entryOf(row, { from, to, subject, layers }),
    )
    // Keep an unlocated site in the same topic as its precisely located context.
    if (sites.has(eidOf(subject))) {
      let site = groups.place(eidOf(subject))
      site.layers = [...new Set([...site.layers, ...layers])]
    }
  }
  for (let row of [...history, ...organizations]) {
    if (linked.has(row.entity.eid) && !row.history_event) continue
    let { place, from, to } = row.history_event ?? row.history_organization
    if (place || row.history_event) {
      groups.add(
        eidOf(place),
        undefined,
        entryOf(row, {
          from,
          to,
          layers: topics(row.entity.eid, eidOf(place)),
        }),
      )
    }
  }
  let layers = rows.map((row) => ({ id: row.entity.eid, label: nameOf(row) }))
    .sort((a, b) => a.label.localeCompare(b.label))
  return {
    title: 'History topics and places',
    layers,
    allLayers: 'All history topics',
    settings: { center: [0, 20], zoom: 2, opacity: 65, historical: true },
    groups: groups.listed(),
    overlays: scans.filter((row) =>
      topics(row.entity.eid).length || !familyScans.has(row.entity.eid)
    ).flatMap((row) => overlayOf(row, files) ?? []),
    people: indexById(people),
  }
}

export let readHistoryMap = async (app, files) => {
  let [rows, scans, topics] = await Promise.all([
    historicalRows(app),
    readScans(app),
    readAll(app, '.history_topic&.fields=doc.title'),
  ])
  let subjects = historyScope(rows).claims.map(({ research_place_record }) =>
    eidOf(research_place_record.subject)
  )
  let people = await byIds(
    app,
    subjects,
    'ancestor_person.first,ancestor_person.last',
  )
  return historyMap({ ...rows, ...scans, topics, people }, files)
}
