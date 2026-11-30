import { eidOf } from './model.js'

let PAGE = 200

export let readAll = async (app, q) => {
  let out = []
  let after = ''
  for (;;) {
    let rows = await app.query(q + '&.limit=' + PAGE + after)
    out.push(...rows)
    if (rows.length < PAGE) return out
    after = '&.after=' + rows.at(-1).entity.eid
  }
}

let recordFields =
  'doc,ancestor_person,genealogy_event,ancestor_fact,research_place,research_place_record,genealogy_document,genealogy_source,history_event,history_organization,genealogy_photo'

export let byIds = async (app, ids, fields = recordFields) => {
  let left = [...new Set(ids.filter(Boolean))]
  let rows = []
  while (left.length) {
    rows.push(
      ...await app.query(
        '.entity.eid=' + left.splice(0, 50).join(',') + '&.limit=50&.fields=' +
          fields,
      ),
    )
  }
  return rows
}

export let placeRows = async (app) => {
  let [places, mentions] = await Promise.all([
    readAll(app, '.research_place&.fields=research_place,doc.title'),
    readAll(
      app,
      '.research_place_record&.fields=research_place_record,doc.title',
    ),
  ])
  return { places, mentions }
}

export let historicalRows = async (app) => {
  let [places, history, organizations, links] = await Promise.all([
    placeRows(app),
    readAll(app, '.history_event&.fields=history_event,doc.title'),
    readAll(
      app,
      '.history_organization&.fields=history_organization,doc.title',
    ),
    readAll(app, '.history_topic_subject&.fields=history_topic_subject'),
  ])
  return { ...places, history, organizations, links }
}

export let readScans = async (app) => {
  let scans = await readAll(
    app,
    '.historical_map&.genealogy_document&.fields=historical_map,genealogy_document.file,genealogy_document.date,doc.title',
  )
  let ids = scans.map((row) => row.entity.eid)
  let familyScans = new Set()
  while (ids.length) {
    let links = await readAll(
      app,
      '.document_subject.document=' + ids.splice(0, 50).join(',') +
        '&.fields=document_subject.document',
    )
    for (let { document_subject: { document } } of links) {
      familyScans.add(eidOf(document))
    }
  }
  return { scans, familyScans }
}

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
  let sources = await byIds(app, citations.map((c) => eidOf(c.record)))
  let found = new Map(sources.map((source) => [source.entity.eid, source]))
  return {
    record: records.find((row) => row.entity.eid === id),
    subject: records.find((row) => row.entity.eid === subject),
    sources: citations.map((c) => ({ ...c, row: found.get(eidOf(c.record)) })),
  }
}
