let ref = (value) => typeof value === 'string' ? value : value?.eid
let clean = (value) => String(value ?? '').trim()
let nameKey = (value) =>
  clean(value).normalize('NFC').toLowerCase().replace(/\s+/g, ' ')

export let relatedRecords = (id, db) => {
  let links = db.documentLinks.filter((link) => link.subject === id)
  let relations = db.relations.filter((r) => r.from === id || r.to === id)
  let facts = new Set(
    db.facts.filter((f) => f.subject === id).map((f) => f.eid),
  )
  let assertions = new Set(relations.map((r) => r.eid))
  let photoIds = new Set(
    db.photoLinks.filter((l) => l.subject === id).map((l) => l.photo),
  )
  let references = new Set([
    ...db.events.filter((e) => e.subject === id).map((e) => e.source),
    ...relations.map((r) => r.source),
    ...db.photos.filter((p) => photoIds.has(p.eid)).map((p) => p.source),
    ...db.factCitations.filter((c) => facts.has(c.fact)).map((c) => c.record),
    ...db.evidence.filter((e) => assertions.has(e.relation)).flatMap((
      e,
    ) => [e.source, e.document]),
  ].filter(Boolean))
  let linked = new Set([...links.map((l) => l.document), ...references])
  let byId = new Map(db.documents.map((d) => [d.eid, d]))
  let sourceFiles = db.documents.filter((d) =>
    linked.has(d.eid) || references.has(d.source)
  )
  let documents = new Map()
  for (let file of sourceFiles) {
    let record = byId.get(file.part_of) ?? file
    documents.set(record.eid, record)
  }
  let shownSources = new Set(
    [...sourceFiles, ...documents.values()].map((d) => d.source),
  )
  let sources = db.sources.filter((s) =>
    references.has(s.eid) || shownSources.has(s.eid)
  )
  return {
    links,
    sourceFiles,
    sources,
    documents: [...documents.values()],
    sourceOnly: sources.filter((s) => !shownSources.has(s.eid)),
    annotationIds: new Set([
      ...sourceFiles.map((d) => d.eid),
      ...db.documents.filter((d) => documents.has(d.part_of)).map((d) => d.eid),
      ...documents.keys(),
    ]),
  }
}

let eventKind = (kind) => {
  let label = clean(kind)
  return /^(?:birth|born)(?: (?:certificate|record|registration))?$/i.test(
      label,
    )
    ? 'Birth'
    : /^(?:death|died)(?: (?:certificate|record|registration))?$/i.test(label)
    ? 'Death'
    : /^(?:marriage|married|wedding)(?: (?:certificate|record|registration))?$/i
        .test(label)
    ? 'Marriage'
    : /^(?:burial|baptism|residence|census|immigration|emigration|naturalization)$/i
        .test(label)
    ? label[0].toUpperCase() + label.slice(1).toLowerCase()
    : ''
}

let recordFields = (source) => {
  let indexed = source.doc?.body?.split(
    'Indexed fields (as transcribed by Ancestry):',
  )[1]
    ?.trim().split(/\n\s*\n/, 1)[0]
  return new Map([...String(indexed ?? '').matchAll(/^- (\w+):\s*(.+)$/gm)]
    .map(([, key, value]) => [key, clean(value)]))
}

let indexedEvents = (source, name, children) => {
  let fields = recordFields(source)
  let subject = fields.get('SelfName')
  if (!subject) return []
  if (nameKey(subject) === nameKey(name)) {
    return ['Birth', 'Marriage', 'Death', 'Burial', 'Baptism'].flatMap(
      (kind) => {
        let date = fields.get('Self' + kind + 'Date')
        let place = fields.get('Self' + kind + 'Place')
        let spouse = kind === 'Marriage' && fields.get('Spouse')
        return date || place
          ? [{ kind, date, place, sentence: spouse ? 'married ' + spouse : '' }]
          : []
      },
    )
  }
  let child = children.find((child) => nameKey(child) === nameKey(subject))
  let parent = ['Father', 'Mother'].some((role) =>
    nameKey(fields.get(role)) === nameKey(name)
  )
  let date = fields.get('SelfMarriageDate')
  let place = fields.get('SelfMarriagePlace')
  return child && parent && (date || place)
    ? [{ kind: 'Marriage of ' + child, date, place }]
    : []
}

export let recordEvents = ({ links, sourceFiles, sources }, name, children) => {
  let direct = new Map(sourceFiles.map((d) => [d.eid, d]))
  let events = links.flatMap(({ document, role }) => {
    let row = direct.get(document)
    let kind = eventKind(row?.kind)
    // A date on a letter, or a certificate where the person was a witness,
    // cannot supply that person's life event.
    if (
      !kind || !row.date ||
      !/^(?:subject|principal|deceased|bride|groom|resident|household member)$/i
        .test(clean(role))
    ) {
      return []
    }
    if (/^(?:bride|groom)$/i.test(role) && kind !== 'Marriage') return []
    if (/^deceased$/i.test(role) && !['Death', 'Burial'].includes(kind)) {
      return []
    }
    if (
      /^(?:resident|household member)$/i.test(role) &&
      !['Residence', 'Census'].includes(kind)
    ) return []
    return [{ kind, date: row.date }]
  })
  return [
    ...events,
    ...sources.flatMap((source) => indexedEvents(source, name, children)),
  ]
}

export let personMedia = (p, photos, links, faces, name) => {
  let keys = new Map(
    photos.flatMap((photo) =>
      [photo.eid, photo.image, photo.face_blob, photo.file]
        .filter(Boolean).map((key) => [key, photo])
    ),
  )
  let tagged = new Map()
  let add = (photo) => {
    if (photo) tagged.set(photo.eid, photo)
  }
  for (let link of links) {
    if (link.subject === p.eid) add(keys.get(ref(link.photo)))
  }
  add(keys.get(p.portraitPhoto || p.photo))
  let crops = new Map()
  for (let row of faces) {
    let address = ref(row.face?.photo)
    let photo = keys.get(address)
    if (photo) add(photo)
    else if (/^[a-f0-9]{64}$/.test(address ?? '')) {
      photo = {
        eid: address,
        image: address,
        doc: { title: 'Photo of ' + name },
      }
      add(photo)
    }
    let crop = row.portrait?.artifact
    if (crop && !crops.has(crop)) crops.set(crop, { crop, photo })
  }
  let facesByPhoto = [...crops.values()]
  let portrait = crops.get(p.photo) ??
    facesByPhoto.find(({ photo }) =>
      photo?.eid && photo.eid === p.portraitPhoto
    ) ??
    facesByPhoto[0]
  return { photos: [...tagged.values()], crops: facesByPhoto, portrait }
}

export let watchPersonFaces = (subscribe, redraw, report) => {
  let selected, stop
  let faces = []
  let generation = 0
  let read = (id) => {
    if (selected === id) return faces
    selected = id
    let active = ++generation
    stop?.()
    stop = undefined
    faces = []
    if (id) {
      stop = subscribe(
        '.identified.person=' + id +
          '&.face&?portrait&!face.photo.faces_set_aside.at&.order=-face.score',
        (rows) => {
          if (generation !== active) return
          faces = rows
          queueMicrotask(() => {
            if (generation === active) redraw()
          })
        },
      )
      stop.ready.catch((error) => {
        if (generation === active) report(error)
      })
    }
    return faces
  }
  return { read, clear: () => read(undefined) }
}
