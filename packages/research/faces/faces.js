import { h, render } from 'preact'
import { useState } from 'preact/hooks'
import store from './api/client.js'
import {
  automaticPhotoRecipe,
  faceNameRecipe,
  photoGroup,
  photoTypes,
} from '@yaks/face/recipe'
import { Button } from '@yaks/ui/parts'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { useRows } from '@yaks/ux'
import { useUnnamedFaces } from '@yaks/ux/face-tagger'
import { bindUploads } from '@yaks/ux/upload'
import { db, person, photoUrl } from './data.js'
import { Avatar, crop } from './face-editor.js'
import { archiveClues } from './archive-clues.js'
import { reviewNeighbors, usePendingFaces } from './face-review.js'
import { FaceWorkspace, PersonSuggestions } from './face-workspace.js'
import { PhotoGrid } from './photo-details.js'
import { recordHref } from './navigation.js'
import {
  facePaintingCrop,
  isPainting,
  paintingOf,
  paintingsOf,
  paintingSource,
} from './portraits.js'

const api = new URL('./api/', document.baseURI)
const galleryRule = '828330ac-eb6e-4f82-97bb-d219a34b3e0d'
const sha = /^[a-f0-9]{64}$/
const legacyImage =
  /^(?:photos|documents)\/[\w./-]+\.(?:jpe?g|png|webp|gif|tiff?|avif|hei[cf])$/i
const get = (id) => document.getElementById(id)
const name = (p) =>
  [p?.first, p?.last].filter(Boolean).join(' ') || p?.doc?.title ||
  'Unnamed person'
const file = (row) => row?.face_blob || row?.image || row?.file
const blobUrl = (id) => new URL('blob/' + id, api).href
const records = () => [...db.photos, ...db.documents]
const record = (id) => records().find((row) => file(row) === id)
const title = (id) => record(id)?.doc?.title || 'Archive photo'
const photoContext = (id) => {
  const row = record(id)
  return {
    row,
    title: row?.doc.title || 'Archive photo',
    date: row?.date,
    place: row?.place,
    source: db.sources.find((source) => source.eid === row?.source)?.doc.title,
    url: blobUrl(id),
    people: [
      ...db.photoLinks.filter((link) => link.photo === row?.eid),
      ...db.documentLinks.filter((link) => link.document === row?.eid),
    ].map((link) => link.subject),
  }
}

const archiveHref = (tab, id) =>
  tab === 'tree'
    ? routes.personHref(id)
    : tab === 'research'
    ? routes.sourceHref(id)
    : recordHref(tab, id)

const clue = (label, values, source) => {
  const text = values.filter(Boolean).join(' · ').slice(0, 800)
  return text ? [{ label, text, source }] : []
}

const clues = ({ eid }) =>
  records().filter((row) => file(row) === eid).flatMap((row) => {
    const source = db.sources.find((item) => item.eid === row.source)
    return [
      ...clue('Ancestry archive record', [
        row.doc.title,
        row.doc.body,
        row.date,
        row.place,
      ], row.eid),
      ...clue(
        'Linked archive source',
        [source?.doc.title, source?.doc.body],
        source?.eid,
      ),
      ...db.photoLinks.filter((link) => link.photo === row.eid).flatMap(
        (link) => {
          const p = person(link.subject)
          return clue('Linked family member', [
            p && name(p),
            link.note,
            p?.born,
            p?.died,
            p?.birthplace,
          ], p?.eid)
        },
      ),
    ]
  })

const sourceLink = (source, image, photo) => {
  const text = db.documentTexts.find((item) => item.eid === source)
  const document = db.documents.find((item) =>
    item.eid === source || item.eid === text?.document ||
    (source && file(item) === source)
  )
  if (document) {
    return {
      title: document.doc.title,
      href: recordHref('documents', document.eid),
    }
  }
  const archive = db.sources.find((item) => item.eid === source)
  if (archive) {
    return { title: archive.doc.title, href: routes.sourceHref(archive.eid) }
  }
  const member = person(source)
  if (member) {
    return { title: name(member), href: routes.personHref(member.eid) }
  }
  const picture =
    db.photos.find((item) =>
      item.eid === source || (source && file(item) === source) ||
      (image && file(item) === image)
    ) ?? record(photo)
  const tab = db.documents.includes(picture) ? 'documents' : 'photos'
  return {
    title: picture?.doc?.title ?? 'Open source photo',
    href: picture ? recordHref(tab, picture.eid) : blobUrl(image ?? photo),
  }
}

const clueSource = ({ source, image }, photo) => ({
  ...sourceLink(source, image, photo),
  image: image && blobUrl(image),
})

const options = {
  store,
  api,
  person,
  name,
  photoUrl,
  title,
  photoContext,
  photoHref: (id) => recordHref('photos', record(id)?.eid ?? id),
  evidence: (photo, faces, metadata, active, uploads) =>
    archiveClues(
      photoContext(photo.eid),
      db,
      name,
      archiveHref,
      active,
      faces,
      metadata,
      uploads,
    ),
  openPhoto: (address) => routes.open(record(address)?.eid ?? address),
  clues,
  clueSource,
  people: () => db.people,
  portrait: {
    component: 'ancestor_person',
    property: 'photo',
    present: (eid) => !!person(eid)?.photo,
  },
  createPerson: (name) => {
    const parts = name.trim().split(/\s+/)
    const last = parts.length > 1 ? parts.pop() : ''
    return {
      ancestor_person: { first: parts.join(' '), last },
      doc: { title: name },
    }
  },
}

let editor = false
let mounted
let kit
let viewport
let routes
let routedPhoto

const root = () => get('face-photo-tagger')
const dialog = () => get('face-photo-review')
const close = () => dialog().close()
const show = (view) => {
  render(view, root())
  if (!dialog().open) dialog().showModal()
  viewport()
}
export const canReviewFaces = () => editor
export const canScan = (photo) => {
  const address = file(photo) ?? ''
  return editor &&
    (sha.test(address) || legacyImage.test(address) && !address.includes('..'))
}

export function reviewPhoto(photo) {
  if (canScan(photo)) routes.open(photo.eid, { review: 'photo' })
}

const openFace = ({ entity, face }, review, person) =>
  routes.open(record(face.photo)?.eid ?? face.photo, {
    review,
    face: entity.eid,
    person,
  })

export function reviewPerson(id) {
  if (!editor || !person(id)) return
  show(h(PersonSuggestions, {
    key: id,
    options,
    person: id,
    close,
    open: (face) => openFace(face, 'person', id),
  }))
}

export function drawPhotoGrid() {
  render(
    h(PhotoGrid, {
      store,
      photos: db.photos.filter((row) => {
        if (facePaintingCrop(row)) return false
        const source = paintingSource(row)
        return !source || !db.photos.some((item) => item.eid === source)
      }).map((row) => {
        const painting = db.portraits === 'paintings' && !isPainting(row) &&
          paintingOf(row.eid)
        return painting || isPainting(row)
          ? { ...row, display: painting?.image, painted: true }
          : row
      }),
      photoUrl,
      href: routes?.href ?? ((id) => '#photos?id=' + encodeURIComponent(id)),
    }),
    get('photoslist'),
  )
}

function PhotoView({ id, row, search }) {
  const [status, say] = useState('')
  const index = db.photos.indexOf(row)
  const document = db.documents.includes(row)
  const address = file(row) ?? id
  const original = row?.image ?? (document ? row.file : undefined)
  const originalUrl =
    original && (/^https:\/\//i.test(original) || sha.test(original) ||
        legacyImage.test(original) && !original.includes('..'))
      ? original.startsWith('documents/') ? './' + original : photoUrl(original)
      : undefined
  const legacy = legacyImage.test(address) && !address.includes('..')
  const [uploaded] = useRows(
    store,
    legacy
      ? `.attachment.name=${
        JSON.stringify(address.split('/').pop())
      } .attachment.blob .order=-created.at .limit=1`
      : '',
  )
  const eid = sha.test(address) ? address : uploaded?.attachment.blob
  const source = db.sources.find((source) => source.eid === row?.source)
  const paintedFrom = !document && paintingSource(row)
  const sourcePhoto = paintedFrom &&
    db.photos.find((item) => item.eid === paintedFrom)
  const mode = editor && search.get('review')
  const queued = mode === 'queue'
  const grouping = mode === 'unnamed'
  const selected = search.get('face') ?? undefined
  const anchor = mode === 'person' && person(search.get('person'))?.eid
  const pending = usePendingFaces(store, queued)
  const groups = useUnnamedFaces(store, 100, grouping)
  const awaiting = grouping
    ? groups.toSorted((a, b) =>
      (a.face.photo + '/' + a.entity.eid)
        .localeCompare(b.face.photo + '/' + b.entity.eid)
    )
    : pending
  const { previous, next, skip } = reviewNeighbors(awaiting, eid, selected)
  const pick = (face) => routes.open(id, { review: mode, face, person: anchor })
  const step = (target) => target ? () => openFace(target, mode) : null
  const returnToPerson = () => {
    routes.openPerson(anchor)
    reviewPerson(anchor)
  }
  const back = anchor
    ? returnToPerson
    : document && mode === 'photo'
    ? () => routes.openDocument(id)
    : null
  return h(FaceWorkspace, {
    key: id + '|' + (eid ?? ''),
    options,
    back,
    closeReview: close,
    status,
    say,
    photo: {
      eid,
      url: eid ? blobUrl(eid) : originalUrl,
      fallback: original !== eid ? originalUrl : undefined,
      alt: row?.doc.title ?? 'Archive photo',
    },
    review: mode && {
      face: selected,
      pick,
      queue: (queued || grouping) && {
        left: awaiting.length,
        previous: step(previous),
        next: step(next),
        skip: step(skip),
      },
    },
    anchorPerson: anchor,
    archive: {
      record: row ?? { doc: {} },
      source: source &&
        { title: source.doc.title, href: routes.sourceHref(source.eid) },
      people: document
        ? db.documentLinks.filter((link) => link.document === id).map((link) =>
          link.subject
        )
        : db.photoLinks.filter((link) =>
          link.photo === id || (sourcePhoto && link.photo === sourcePhoto.eid)
        ).map((link) => link.subject),
      painting: !document && isPainting(row)
        ? {
          source: sourcePhoto && {
            title: sourcePhoto.doc.title || 'Photograph',
            href: routes.href(sourcePhoto.eid),
          },
          engine: row.painting_of?.engine,
          strokes: row.painting_of?.strokes,
          note: row.painting_of?.note,
        }
        : undefined,
      paintings: !document && row && !isPainting(row)
        ? paintingsOf(id).map((item) => ({
          eid: item.eid,
          title: item.doc.title || 'Painting',
          href: routes.href(item.eid),
        }))
        : [],
      addPainting: !document && row && !isPainting(row) && editor
        ? () => {
          close()
          routes.act('photopainting', id)
        }
        : undefined,
      personHref: routes.personHref,
      previous: index >= 0 && db.photos[index - 1],
      next: index >= 0 && db.photos[index + 1],
      move: (direction) => {
        const target = index >= 0 && db.photos[index + direction]
        if (target) routes.open(target.eid)
        return !!target
      },
      act: row && ((type) => {
        close()
        routes.act(type, id)
      }),
      edit: document ? 'docedit' : 'photoedit',
      link: document ? 'doclink' : 'photolink',
    },
  })
}

export function syncPhotoRoute(search) {
  const id = search?.get('id')
  const row = records().find((row) => row.eid === id)
  if (!row && !sha.test(id ?? '')) {
    const wasOpen = routedPhoto
    routedPhoto = undefined
    if (wasOpen && dialog().open) close()
    return
  }
  routedPhoto = id
  show(h(PhotoView, { id, row, search }))
}

function Queue() {
  const pending = usePendingFaces(store)
  const unnamed = useUnnamedFaces(store)
  const strip = (label, rows, mode) =>
    h(
      'div',
      { className: 'FaceReview_Queue' },
      h('strong', null, label),
      h(
        'div',
        { className: 'FaceReview_QueueStrip' },
        rows.map((row, i) =>
          h(Button, {
            key: row.entity.eid,
            type: 'button',
            className: 'FaceReview_Tile',
            'aria-label': label + ' · ' + (i + 1) + ' · ' +
              title(row.face.photo),
            title: title(row.face.photo),
            onClick: () => openFace(row, mode),
          }, h(Avatar, { src: crop(api, row) }))
        ),
        !rows.length && h('span', null, 'None'),
      ),
    )
  return h(
    'div',
    { className: 'FaceReview_Queues' },
    strip('Unnamed groups', unnamed, 'unnamed'),
    strip('Faces to review', pending, 'queue'),
  )
}

const setup = async () => {
  const recipe = automaticPhotoRecipe(true)
  const names = faceNameRecipe()
  const needed = [...recipe, ...names].filter((row) => row.step)
    .map((row) => row.entity.eid)
  const stepIds = [...new Set([...needed, galleryRule])]
  const steps = await store.query(
    `.entity.eid=${
      stepIds.join(',')
    }&.step&.fields=step&.limit=${stepIds.length}`,
  )
  const installed = new Map(
    steps.map((row) => [row.entity.eid, row.step]),
  )
  const changed = (row) =>
    row.step && (
      installed.get(row.entity.eid)?.match !== row.step.match ||
      JSON.stringify(installed.get(row.entity.eid)?.write) !==
        JSON.stringify(row.step.write)
    )
  if (recipe.some(changed)) await store.apply(recipe)
  if (names.some(changed)) await store.apply(names)
  if (!installed.has(galleryRule)) {
    await store.apply([{
      entity: { eid: galleryRule },
      doc: { title: 'List folder uploads in Ancestry Photos' },
      step: {
        match:
          '$photo .blob !genealogy_photo; $file .attachment.group=crop-photos,recognize-photos .attachment.blob=$photo .attachment.name=$name; ![$prior .genealogy_photo.face_blob=$photo]',
        write: [{
          entity: { eid: '$photo' },
          genealogy_photo: { image: '$photo', kind: 'Photograph' },
          doc: { title: '$name' },
        }],
        when: 'write',
      },
    }])
  }
}

async function mount() {
  await kit
  const [uploads] = await Promise.all([
    store.uploads(photoGroup(false)),
    store.uploads(photoGroup(true)),
  ])
  const accept = [...photoTypes, '.heic', '.heif'].join(',')
  bindUploads(get('face-import'), {
    ...uploads,
    add: (files) => {
      const images = Array.from(files).filter((entry) => {
        const file = 'file' in entry ? entry.file : entry
        return photoTypes.includes(file.type) ||
          /\.(jpe?g|png|webp|gif|tiff?|avif|hei[cf])$/i.test(file.name)
      })
      return images.length
        ? uploads.add(images)
        : Promise.reject(new Error('Choose a folder with photos'))
    },
  }, { label: 'Import photos', accept })
  render(h(Queue), get('face-queue'))
}

export function prepareFaces(account, navigation) {
  routes = navigation
  editor = ['owner', 'editor'].includes(account?.role)
  options.writable = editor
  kit = wear({ kits, theme: themes.linen })
  const visible = globalThis.visualViewport
  viewport = () => {
    if (!dialog().open || !visible) return
    const style = dialog().style
    style.setProperty('--face-width', visible.width + 'px')
    style.setProperty('--face-height', visible.height + 'px')
    style.setProperty('--face-left', visible.offsetLeft + 'px')
    style.setProperty('--face-top', visible.offsetTop + 'px')
  }
  dialog().addEventListener('close', () => {
    if (dialog().open) return
    if (routedPhoto) routes.closed(routedPhoto)
    routedPhoto = undefined
    render(null, root())
    visible?.removeEventListener('resize', viewport)
    visible?.removeEventListener('scroll', viewport)
  })
  dialog().addEventListener('focusin', () => {
    visible?.addEventListener('resize', viewport)
    visible?.addEventListener('scroll', viewport)
    viewport()
  })
  if (!editor) return
  const tools = get('face-tools')
  const status = get('face-import-status')
  tools.hidden = false
  void setup().catch((error) => {
    status.textContent = error.message
  })
  tools.addEventListener('toggle', () => {
    if (!tools.open || mounted) return
    mounted = mount().catch((error) => {
      status.textContent = error.message
      mounted = undefined
    })
  })
}
