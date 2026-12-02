import { query as adminQuery, videoCover } from './api/client.js'
import { mediaQuery, photoHash, uploadedFile } from '/media-file.js'
import { checkFile, mime, replace, trash, website } from './replace-file.js'
import { lowResolution } from './photo-quality.js'

let { apply, subscribe, upload } = website
import {
  actionError,
  button,
  clearActionError,
  editor,
  el,
  field,
  https,
  InputError,
  pageError,
  patch,
} from './fields.js'

let sections = [
  'School life',
  'Opening day',
  'Facebook updates',
  'Gardens & farm',
  'Films',
  'Campus history',
  'From the foundation',
]
let hash = (value) => /^[0-9a-f]{64}$/.test(value ?? '')
let galleryPath = (path) =>
  /^(?:(?:media|archive)\/[\w./-]+|api\/blob\/[0-9a-f]{64}(?:\/(?:[0-9a-f]{64}|[0-9a-f-]{36}))?(?:\?width=(?:360|960))?)$/
      .test(path ?? '')
    ? '../' + path
    : ''
let src = (item, thumb = false) =>
  hash(item.admin_blob)
    ? './api/blob/' + item.admin_blob
    : hash(item.blob_hash)
    ? '../api/blob/' + item.blob_hash +
      (thumb && item.kind === 'Photo' ? '?width=480' : '')
    : galleryPath(thumb ? item.thumb || item.asset : item.asset)
let preview = (item) => {
  let file = view(item)
  let hash = photoHash(item)
  if (!hash) return file
  let meta = el('p', { cls: 'Card_Info' })
  website.metadata(hash).then((details) => {
    meta.textContent = [
      details?.taken_at ? 'Taken ' + details.taken_at.slice(0, 10) : '',
      [details?.camera_make, details?.camera_model].filter(Boolean).join(' '),
    ].filter(Boolean).join(' · ')
  }).catch((error) => {
    pageError(
      meta,
      error,
      'File details could not load. Reopen the editor to try again.',
    )
  })
  return el('div', {}, ...(file ? [file] : []), meta)
}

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
  if (item.kind === 'Film') {
    let cover = videoCover(address, item.title, {
      controls: !thumb,
      width: thumb ? 360 : 640,
    })
    cover.classList.add(cls)
    return cover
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
    throw new InputError('Enter a title and credit.')
  }
  if (changes.source && !https(changes.source)) {
    throw new InputError('Use an https:// address for the original page.')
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
    preview(item),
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
      checkFile(file)
      let kind = file.type.startsWith('image/') ? 'Photo' : 'Film'
      if (kind === 'Photo' && !changes.alt) {
        throw new InputError(
          'Describe what’s visible in the photo.',
        )
      }
      progress.textContent = 'Uploading…'
      let saved = await upload(file)
      if (
        rows().some(({ lovedfirst_media: item }) =>
          photoHash(item) === saved.eid
        )
      ) {
        throw new InputError('This file is already in the library.')
      }
      await apply(patch('$media', 'lovedfirst_media', {
        ...changes,
        kind,
        section: kind === 'Film' ? 'Films' : changes.section,
        ...uploadedFile(saved, kind === 'Photo'),
        position: Date.now(),
      }))
      status.textContent = 'Upload added to the gallery.'
    },
  )

let gallerySwitch = (row) => {
  let item = row.lovedfirst_media
  let control = el('input', {
    type: 'checkbox',
    checked: !item.gallery_hidden,
  })
  control.setAttribute('role', 'switch')
  control.setAttribute('aria-label', 'Show in gallery: ' + item.title)
  control.onchange = async () => {
    let checked = control.checked
    clearActionError(control)
    control.disabled = true
    try {
      await apply(patch(row.entity.eid, 'lovedfirst_media', {
        gallery_hidden: !checked,
      }))
    } catch (error) {
      control.checked = !checked
      actionError(
        control,
        error,
        'The gallery could not be updated. Try again.',
      )
    } finally {
      control.disabled = false
    }
  }
  return el('label', { cls: 'Gallery_Switch' }, control, 'Show in gallery')
}

let mediaInfo = (item, low = false) =>
  [item.kind, item.section, low ? 'Low resolution' : ''].filter(Boolean).join(
    ' · ',
  )

export let mediaCard = (row, status) => {
  let item = row.lovedfirst_media
  let preview = view(item, true)
  return el(
    'article',
    { cls: 'Card Card_Media' },
    ...(preview ? [preview] : []),
    el('p', { cls: 'Card_Info', text: mediaInfo(item) }),
    el('h2', { cls: 'Card_Title', text: item.title }),
    gallerySwitch(row),
    el(
      'div',
      { cls: 'Card_Actions' },
      button('Edit', () => edit(row, status)),
      ...(['Photo', 'Film'].includes(item.kind)
        ? [button('Replace file', () => replace(row, status, view(item)))]
        : []),
      ...(row.lovedfirst_media_file?.trash?.length
        ? [button('Trash', () => trash(row, status))]
        : []),
    ),
  )
}

let dimensions = async (rows, read, address) => {
  let hashes = [
    ...new Set(
      rows.map(({ lovedfirst_media: item }) =>
        item.kind === 'Photo' ? address(item) : undefined
      ).filter(Boolean),
    ),
  ]
  let slices = []
  for (let at = 0; at < hashes.length; at += 64) {
    slices.push(
      read(
        '.entity.eid=' + hashes.slice(at, at + 64).join(',') + '&?image&?blob',
      ),
    )
  }
  return (await Promise.all(slices)).flat()
}

export let media = () => {
  let rows = []
  let status = document.querySelector('#media-status')
  let filter = document.querySelector('#filter')
  let entries = document.querySelector('#entries')
  let quality = el('input', { type: 'checkbox' })
  filter.closest('label').after(
    el('label', { cls: 'Gallery_Switch' }, quality, 'Low resolution only'),
  )
  let sizes = new Map()
  let low = ({ lovedfirst_media: item, lovedfirst_media_file: history }) => {
    let file = sizes.get(item.admin_blob ?? photoHash(item))
    return item.kind === 'Photo' &&
      lowResolution(file?.image, file?.blob?.bytes, history?.jpeg_coarse)
  }
  let draw = () => {
    let search = filter.value.trim().toLowerCase()
    let found = 0
    for (let [i, row] of rows.entries()) {
      let item = row.lovedfirst_media
      let small = low(row)
      let match = (!quality.checked || small) && [
        item.title,
        item.section,
        item.kind,
      ]
        .join(' ').toLowerCase().includes(search)
      let card = entries.children[i]
      card.hidden = !match
      let info = card.querySelector('.Card_Info')
      let text = mediaInfo(item, small)
      if (info.textContent !== text) info.textContent = text
      if (match) found++
    }
    status.textContent = rows.length
      ? found + ' of ' + rows.length + ' items'
      : 'No media yet.'
  }
  filter.addEventListener('input', draw)
  quality.addEventListener('change', draw)
  document.querySelector('#new-media').onclick = () => add(() => rows, status)
  status.textContent = 'Loading media…'
  return subscribe(
    mediaQuery + '&.order=-lovedfirst_media.position&.limit=1000',
    (next) => {
      rows = next
      entries.replaceChildren(...rows.map((row) => mediaCard(row, status)))
      draw()
      Promise.all([
        dimensions(
          next,
          website.query,
          (item) => item.admin_blob ? undefined : photoHash(item),
        ),
        dimensions(next, adminQuery, (item) => item.admin_blob),
      ]).then((groups) => {
        if (rows !== next) return
        sizes = new Map(groups.flat().map((row) => [row.entity.eid, row]))
        draw()
      }).catch((error) => {
        pageError(
          status,
          error,
          'Photo sizes could not load. Reload the page to try again.',
        )
      })
    },
  ).ready.catch((error) => {
    pageError(
      status,
      error,
      'Media could not load. Reload the page to try again.',
    )
  })
}
