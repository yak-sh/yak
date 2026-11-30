import { eidOf } from './model.js'

export let topicsOf = (links) => {
  let bySubject = new Map()
  for (let { history_topic_subject: { topic, subject } } of links) {
    let id = eidOf(subject)
    let topics = bySubject.get(id) ?? new Set()
    topics.add(eidOf(topic))
    bySubject.set(id, topics)
  }
  return (
    ...ids
  ) => [...new Set(ids.flatMap((id) => [...bySubject.get(id) ?? []]))]
}

// A mention can link a site, an event, an organization or a person to a place.
// A person's topic membership alone does not make every family residence a topic site.
export let historyScope = (
  { places, mentions, history, organizations, links },
) => {
  let topics = topicsOf(links)
  let sites = new Set(places.map((row) => row.entity.eid))
  let records = new Set(
    [...history, ...organizations].map((row) => row.entity.eid),
  )
  let main = new Set(
    history.flatMap((row) => eidOf(row.history_event?.place) ?? []),
  )
  for (let row of organizations) {
    let id = eidOf(row.history_organization?.place)
    if (id) main.add(id)
  }
  for (let id of sites) {
    if (topics(id).length) main.add(id)
  }
  let claims = mentions.filter((
    { entity, research_place_record: { place, subject } },
  ) =>
    records.has(eidOf(subject)) ||
    topics(entity.eid, eidOf(place)).length > 0 ||
    (sites.has(eidOf(subject)) && topics(eidOf(subject)).length > 0)
  )
  for (let { research_place_record: { place, subject } } of claims) {
    main.add(eidOf(place))
    if (sites.has(eidOf(subject))) main.add(eidOf(subject))
  }
  return { topics, main, claims }
}
