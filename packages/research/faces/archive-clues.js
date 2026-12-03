const year = (value) => Number(String(value ?? '').match(/\b\d{4}\b/)?.[0]) || 0
const words = (value) =>
  String(value ?? '').toLowerCase().normalize('NFKD')
    .replace(/\p{Mark}/gu, '').match(/[\p{Letter}\p{Number}]+/gu)?.join(' ') ??
    ''

const matchesPlace = (a, b) => {
  const one = words(a)
  const two = words(b)
  return !!one && !!two && (' ' + one + ' ').includes(' ' + two + ' ')
}

const nearby = (a, b) => matchesPlace(a, b) || matchesPlace(b, a)
const excerpt = (value, query) => {
  const text = String(value ?? '').trim()
  const at = Math.max(0, text.toLowerCase().indexOf(query.toLowerCase()) - 80)
  return (at ? '…' : '') + text.slice(at, at + 280) +
    (text.length > at + 280 ? '…' : '')
}

export function archiveClues(
  context,
  db,
  name,
  href,
  selected,
  rows,
  metadata,
  uploads,
) {
  const { row, date, place } = context
  const clues = []
  const add = (label, values, link, source) => {
    const text = values.filter(Boolean).join('\n')
    if (text || link) clues.push({ label, text, href: link, source })
  }
  add('Photo record', [date, place, row?.doc.body], undefined, row?.eid)
  add(
    'Photo metadata',
    [
      metadata.caption && metadata.caption !== row?.doc.body &&
      metadata.caption,
      metadata.taken_at,
      metadata.people?.join(', '),
      metadata.keywords?.join(', '),
      [metadata.camera_make, metadata.camera_model].filter(Boolean).join(' '),
      metadata.latitude != null && metadata.longitude != null
        ? metadata.latitude + ', ' + metadata.longitude
        : undefined,
      row?.credit,
    ],
    undefined,
    row?.eid,
  )
  for (const note of [...db.documentTexts, ...db.documentAnnotations]) {
    if (note.document !== row?.eid || !note.doc?.body) continue
    add(
      note.doc.title || 'Writing on the photo',
      [note.doc.body],
      href('documents', note.document),
      note.eid,
    )
  }
  const original = db.sources.find((item) => item.eid === row?.source)
  if (original) {
    add(
      original.doc.title,
      [original.doc.body],
      href('research', original.eid),
      original.eid,
    )
  }
  const coSubjects = new Set([
    ...context.people,
    ...rows.filter(({ entity }) => entity.eid !== selected.entity.eid)
      .filter((face) => face.identified?.score == null)
      .map((face) => face.identified?.person),
  ])
  for (const id of coSubjects) {
    const member = db.by.get(id)
    if (member) add(name(member), ['Also in this photo'], href('tree', id), id)
  }
  const when = year(date || metadata.taken_at)
  const candidates = []
  if (when && place) {
    const events = db.events.filter((event) =>
      nearby(event.place, place) && event.subject
    )
    for (const person of db.people) {
      if (coSubjects.has(person.eid)) continue
      const born = year(person.born)
      const died = year(person.died)
      if (!born || born > when || died && died < when || when - born > 115) {
        continue
      }
      const located = events.find((event) =>
        event.subject === person.eid && Math.abs(when - year(event.date)) <= 15
      )
      const where = located?.place ??
        [person.birthplace, person.deathplace].find((value) =>
          nearby(value, place)
        )
      if (where) {
        candidates.push({
          person,
          why: name(person) + ' · about ' + (when - born) + ' in ' + when +
            ' · ' + where,
          located: !!located,
        })
      }
    }
  }
  candidates.sort((a, b) => Number(b.located) - Number(a.located))
  const people = new Map(candidates.map(({ person }) => [person.eid, person]))
  for (const id of coSubjects) {
    const member = db.by.get(id)
    if (member) people.set(id, member)
  }
  const related = new Set(uploads.map((upload) => upload.attachment.blob))
  const sameSource = (item) =>
    item.eid !== row?.eid && !!row?.source && item.source === row.source
  const sourceIds = new Set()
  const fileOf = (item) => item.face_blob || item.image || item.file
  for (const item of [...db.photos, ...db.documents]) {
    if (item.eid === row?.eid) continue
    const sameUpload = related.has(fileOf(item))
    if (!sameSource(item) && !sameUpload) continue
    const tab = db.documents.includes(item) ? 'documents' : 'photos'
    add(
      item.doc.title || 'Archive record',
      [
        sameUpload ? 'Uploaded alongside this photo' : 'From the same source',
        item.date,
        item.place,
        excerpt(item.doc.body, ''),
      ],
      href(tab, item.eid),
      item.eid,
    )
    sourceIds.add(item.eid)
    if (sourceIds.size >= 8) break
  }

  let documents = 0
  for (const document of db.documents) {
    if (document.eid === row?.eid || sourceIds.has(document.eid)) continue
    const indexed = db.documentTexts.filter((item) =>
      item.document === document.eid
    )
    const text = [
      document.doc.title,
      document.doc.body,
      ...indexed.map((item) => item.doc.body),
    ]
      .filter(Boolean).join('\n')
    const subject = db.documentLinks.find((link) =>
      link.document === document.eid && people.has(link.subject)
    )
    const detected = subject
      ? people.get(subject.subject)
      : [...people.values()].find((person) =>
        person.first && person.last &&
        text.toLowerCase().includes(name(person).toLowerCase())
      )
    if (!detected) continue
    const found = name(detected)
    add(
      document.doc.title || 'Related document',
      [found, excerpt(text, found)],
      href('documents', document.eid),
      document.eid,
    )
    if (++documents >= 6) break
  }
  return { clues, candidates: candidates.slice(0, 8) }
}
