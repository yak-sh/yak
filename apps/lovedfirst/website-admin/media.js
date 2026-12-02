import { apply, subscribe, upload } from './api/client.js'
import { button, editor, el, field, https, patch, why } from './fields.js'

let sections = [
  'School life',
  'Opening day',
  'Facebook updates',
  'Gardens & farm',
  'Films',
  'Campus history',
  'From the foundation',
]
let mime =
  'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime'
let hash = (value) => /^[0-9a-f]{64}$/.test(value ?? '')
let legacy = (path) =>
  /^(media|archive)\/[\w./-]+$/.test(path ?? '') ? '../' + path : ''
let src = (item, thumb = false) =>
  hash(item.admin_blob)
    ? './api/blob/' + item.admin_blob
    : hash(item.blob_hash)
    ? '../api/blob/' + item.blob_hash +
      (thumb && item.kind === 'Photo' ? '?width=480' : '')
    : legacy(thumb ? item.thumb || item.asset : item.asset)
let view = (item, thumb = false) => {
  let address = src(item, thumb)
  if (!address) return
  let cls = thumb ? 'Card_Thumb' : 'Editor_Preview'
  if (item.kind === 'Photo') {
    return el('img', {
      cls,
      src: address,
      alt: item.alt || item.title,
      loading: 'lazy',
      decoding: 'async',
    })
  }
  if (item.kind === 'Film' && !thumb) {
    let video = el('video', {
      cls,
      src: address,
      controls: true,
      preload: 'none',
    })
    video.setAttribute('aria-label', item.title)
    return video
  }
}

let details = (item = {}) => [
  field('Title', 'title', item.title, {
    required: true,
    placeholder: 'Short title',
    maxLength: 100,
  }),
  field('Credit', 'credit', item.credit, {
    required: true,
    placeholder: 'Photographer or organization',
    maxLength: 150,
  }),
  field('Gallery section', 'section', item.section ?? sections[0], {
    options: sections,
  }),
  field('Original page', 'source', item.source, {
    type: 'url',
    placeholder: 'https://…',
  }),
  field('Photo description', 'alt', item.alt, {
    area: true,
    rows: 2,
    placeholder: 'Describe the photo without naming children',
    maxLength: 260,
  }),
  field('Caption', 'caption', item.caption, {
    area: true,
    rows: 3,
    placeholder: 'Date, context or a transcript',
    maxLength: 2000,
  }),
]

let checked = (changes) => {
  if (!changes.title || !changes.credit) {
    throw new Error('Enter a title and credit.')
  }
  if (changes.source && !https(changes.source)) {
    throw new Error('Use an https:// address for the original page.')
  }
  return changes
}

let edit = (row, status) => {
  let item = row.lovedfirst_media
  editor(
    'Edit media',
    details(item),
    'Save',
    async (values) => {
      let changes = checked(values)
      await apply(patch(row.entity.eid, 'lovedfirst_media', changes))
      status.textContent = 'Media details saved.'
    },
    view(item),
  )
}

let resized = async (file) => {
  if (!file.type.startsWith('image/')) return file
  let bitmap = await createImageBitmap(file)
  let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  let canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d', { alpha: false }).drawImage(
    bitmap,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  bitmap.close()
  return await new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error('The photo could not be opened.')),
      'image/jpeg',
      .86,
    )
  )
}

let add = (rows, status) =>
  editor(
    'Add a photo or film',
    [
      field('Photo or film', 'file', '', {
        type: 'file',
        accept: mime,
        required: true,
      }),
      ...details(),
    ],
    'Upload',
    async ({ file, ...form }, progress) => {
      let changes = checked(form)
      if (!mime.split(',').includes(file.type) || file.size > 104857600) {
        throw new Error('Choose a photo or video under 100 MB.')
      }
      let kind = file.type.startsWith('image/') ? 'Photo' : 'Film'
      if (kind === 'Photo' && !changes.alt) {
        throw new Error(
          'Describe what’s visible in the photo.',
        )
      }
      progress.textContent = 'Uploading…'
      let bytes = await resized(file)
      let ext = { 'video/webm': 'webm', 'video/quicktime': 'mov' }[file.type] ??
        'mp4'
      let saved = await upload(bytes, {
        name: kind === 'Photo' ? 'school-photo.jpg' : 'school-film.' + ext,
      })
      if (
        rows().some(({ lovedfirst_media: item }) =>
          item.admin_blob === saved.eid
        )
      ) {
        throw new Error('This file is already in the library.')
      }
      await apply(patch('$media', 'lovedfirst_media', {
        ...changes,
        kind,
        section: kind === 'Film' ? 'Films' : changes.section,
        admin_blob: saved.eid,
        position: Date.now(),
      }))
      status.textContent = 'Upload added to the gallery.'
    },
  )

let gallerySwitch = (row, status) => {
  let item = row.lovedfirst_media
  let control = el('input', {
    type: 'checkbox',
    checked: !item.gallery_hidden,
  })
  control.setAttribute('role', 'switch')
  control.setAttribute('aria-label', 'Show in gallery: ' + item.title)
  control.onchange = async () => {
    let checked = control.checked
    control.disabled = true
    try {
      await apply(patch(row.entity.eid, 'lovedfirst_media', {
        gallery_hidden: !checked,
      }))
    } catch (error) {
      control.checked = !checked
      status.textContent = why(
        error,
        'Could not update the gallery. Try again.',
      )
    } finally {
      control.disabled = false
    }
  }
  return el('label', { cls: 'Gallery_Switch' }, control, 'Show in gallery')
}

export let mediaCard = (row, status) => {
  let item = row.lovedfirst_media
  let preview = view(item, true)
  return el(
    'article',
    { cls: 'Card Card_Media' },
    ...(preview ? [preview] : []),
    el('p', {
      cls: 'Card_Info',
      text: [item.kind, item.section].filter(Boolean).join(' · '),
    }),
    el('h2', { cls: 'Card_Title', text: item.title }),
    gallerySwitch(row, status),
    el(
      'div',
      { cls: 'Card_Actions' },
      button('Edit', () => edit(row, status)),
    ),
  )
}

export let media = () => {
  let rows = []
  let status = document.querySelector('#media-status')
  let filter = document.querySelector('#filter')
  let entries = document.querySelector('#entries')
  let draw = () => {
    let search = filter.value.trim().toLowerCase()
    let found = rows.filter(({ lovedfirst_media: item }) =>
      [
        item.title,
        item.section,
        item.kind,
      ]
        .join(' ').toLowerCase().includes(search)
    )
    entries.replaceChildren(...found.map((row) => mediaCard(row, status)))
    status.textContent = rows.length
      ? found.length + ' of ' + rows.length + ' items'
      : 'No media yet.'
  }
  filter.addEventListener('input', draw)
  document.querySelector('#new-media').onclick = () => add(() => rows, status)
  status.textContent = 'Loading media…'
  return subscribe(
    '.lovedfirst_media&.order=-lovedfirst_media.position&.limit=1000',
    (next) => {
      rows = next
      draw()
    },
  ).ready.catch((error) => {
    status.textContent = why(
      error,
      'Could not load media. Reload to try again.',
    )
  })
}
