import { h, render } from 'preact'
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
import { useReviewFaces, useUnnamedFaces } from '@yaks/ux/face-tagger'
import { bindUploads } from '@yaks/ux/upload'
import { db, person, photoUrl } from './data.js'
import { Avatar, crop } from './face-editor.js'
import { FaceWorkspace, PersonSuggestions } from './face-workspace.js'
import { PhotoGrid } from './photo-details.js'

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

const options = {
  store,
  api,
  person,
  name,
  photoUrl,
  title,
  openPhoto: (address) => {
    const photo = db.photos.find((row) => file(row) === address)
    if (photo && routes) routes.open(photo.eid)
    else photoView(address)
  },
  clues,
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
const photoView = (
  id,
  firstFace,
  anchorPerson,
  afterReview,
  label = title(id),
) =>
  show(
    h(FaceWorkspace, {
      key: id + '|' + (firstFace ?? ''),
      options,
      photo: { eid: id, url: blobUrl(id), alt: label },
      firstFace,
      anchorPerson,
      afterReview,
      back: anchorPerson ? () => reviewPerson(anchorPerson) : undefined,
      close,
    }),
  )

export const canReviewFaces = () => editor
export const canScan = (photo) => {
  const address = file(photo) ?? ''
  return editor &&
    (sha.test(address) || legacyImage.test(address) && !address.includes('..'))
}

export async function reviewPhoto(photo) {
  if (!canScan(photo)) return
  const address = file(photo)
  if (sha.test(address)) {
    photoView(address)
    return
  }
  const name = address.split('/').pop()
  const [uploaded] = await store.query(
    `.attachment.name=${
      JSON.stringify(name)
    } .attachment.blob .order=-created.at .limit=1`,
  )
  if (!uploaded) {
    throw Error('This archived image is waiting for its face scan.')
  }
  photoView(
    uploaded.attachment.blob,
    undefined,
    undefined,
    undefined,
    photo.doc.title,
  )
}

export function reviewPerson(id) {
  if (!editor || !person(id)) return
  show(h(PersonSuggestions, {
    key: id,
    options,
    person: id,
    close,
    open: ({ entity, face }) =>
      photoView(face.photo, entity.eid, id, () => reviewPerson(id)),
  }))
}

export function drawPhotoGrid() {
  render(
    h(PhotoGrid, {
      store,
      photos: db.photos,
      photoUrl,
      href: routes?.href ?? ((id) => '#photos?id=' + encodeURIComponent(id)),
    }),
    get('photoslist'),
  )
}

export function syncPhotoRoute(id) {
  if (!routes) return
  const index = db.photos.findIndex((photo) => photo.eid === id)
  const row = db.photos[index]
  if (!row) {
    if (routedPhoto && dialog().open) close()
    routedPhoto = undefined
    return
  }
  if (routedPhoto === id && dialog().open) return
  routedPhoto = id
  const address = file(row)
  const eid = sha.test(address ?? '') ? address : undefined
  const original = row.image
  const originalUrl =
    original && (/^https:\/\//i.test(original) || sha.test(original) ||
        legacyImage.test(original) && !original.includes('..'))
      ? photoUrl(original)
      : undefined
  const url = eid ? blobUrl(eid) : originalUrl
  const source = db.sources.find((source) => source.eid === row.source)
  show(h(FaceWorkspace, {
    key: id,
    options,
    close,
    photo: {
      eid,
      url,
      fallback: original !== eid ? originalUrl : undefined,
      alt: row.doc.title,
    },
    archive: {
      record: row,
      source: source &&
        { title: source.doc.title, href: routes.sourceHref(source.eid) },
      people: db.photoLinks.filter((link) => link.photo === id).map((link) =>
        link.subject
      ),
      personHref: routes.personHref,
      previous: db.photos[index - 1],
      next: db.photos[index + 1],
      move: (direction) => {
        const target = db.photos[index + direction]
        if (target) routes.open(target.eid)
        return !!target
      },
      act: (type) => {
        close()
        routes.act(type, id)
      },
    },
  }))
}

function Queue() {
  const pending = useReviewFaces(
    store,
    '.face .portrait !identified .limit=100',
  )
  const unnamed = useUnnamedFaces(store)
  const strip = (label, rows) =>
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
            onClick: () => photoView(row.face.photo, row.entity.eid),
          }, h(Avatar, { src: crop(api, row) }))
        ),
        !rows.length && h('span', null, 'None'),
      ),
    )
  return h(
    'div',
    { className: 'FaceReview_Queues' },
    strip('Faces to review', pending),
    strip('Unnamed people', unnamed),
  )
}

const setup = async () => {
  const recipe = automaticPhotoRecipe()
  const names = faceNameRecipe()
  const needed = [...recipe, ...names].filter((row) => row.step)
    .map((row) => row.entity.eid)
  const steps = await store.query(
    `.entity.eid=${[...needed, galleryRule].join(',')} .step`,
  )
  const installed = new Map(
    steps.map((row) => [row.entity.eid, row.step.match]),
  )
  const changed = (row) =>
    row.step && installed.get(row.entity.eid) !== row.step.match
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
