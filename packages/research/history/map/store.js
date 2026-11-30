import { eidOf, groupsOf, overlayOf } from './model.js'

let PAGE = 200

let readAll = async (app, q) => {
  let out = []
  let after = ''
  for (;;) {
    let rows = await app.query(q + '&.limit=' + PAGE + after)
    out.push(...rows)
    if (rows.length < PAGE) return out
    after = '&.after=' + rows.at(-1).entity.eid
  }
}

export let readMap = async (app, files) => {
  let [places, mentions, history, events, people, facts, maps] = await Promise
    .all([
      readAll(app, '.research_place&.fields=research_place,doc.title'),
      readAll(
        app,
        '.research_place_record&.fields=research_place_record,doc.title',
      ),
      readAll(
        app,
        '.history_event&.fields=history_event,doc.title',
      ),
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
      readAll(
        app,
        '.historical_map&.genealogy_document&.fields=historical_map,genealogy_document,doc.title',
      ),
    ])
  return {
    groups: groupsOf({ places, mentions, history, events, people, facts }),
    overlays: maps.flatMap((row) => overlayOf(row, files) ?? []),
    people: new Map(people.map((row) => [row.entity.eid, row])),
  }
}

let byIds = (app, ids) =>
  ids.length
    ? app.query(
      '.entity.eid=' + ids.join(',') +
        '&.fields=doc,ancestor_person,genealogy_event,ancestor_fact,research_place,research_place_record,genealogy_document,genealogy_source,history_event,history_organization,genealogy_photo',
    )
    : Promise.resolve([])

export let readRecord = async (app, entry) => {
  let { id, subject, source, row } = entry
  let [records, research, facts] = await Promise.all([
    byIds(app, [...new Set([id, subject].filter(Boolean))]),
    readAll(app, '.research_citation.subject=' + id),
    row.ancestor_fact ? readAll(app, '.ancestor_fact_citation.fact=' + id) : [],
  ])
  let citations = [
    source && { record: source },
    ...research.map((row) => row.research_citation),
    ...facts.map((row) => row.ancestor_fact_citation),
  ].filter((c) => c?.record)
  let found = new Map()
  let ids = [...new Set(citations.map((c) => eidOf(c.record)))]
  while (ids.length) {
    for (let record of await byIds(app, ids.splice(0, 50))) {
      found.set(record.entity.eid, record)
    }
  }
  return {
    record: records.find((row) => row.entity.eid === id),
    subject: records.find((row) => row.entity.eid === subject),
    sources: citations.map((c) => ({ ...c, row: found.get(eidOf(c.record)) })),
  }
}
