import { InputError } from './fields.js'
import { mint, store, was } from './api/client.js'
import { fileState, photoHash, swapMedia, uploadedFile } from '/media-file.js'
import { editor, el, field } from './fields.js'
import { coarseJpeg } from './photo-quality.js'

export let website = store('/api/')
export let mime =
  'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime'

export let checkFile = (file, types = mime) => {
  if (
    !file?.size || !types.split(',').includes(file.type) ||
    file.size > 104857600
  ) {
    throw new InputError('Choose a supported file under 100 MB.')
  }
}

let graph = {
  ...website,
  mint,
  token: (value) =>
    was(
      typeof value === 'object' && value !== null
        ? JSON.stringify(value)
        : value,
    ),
}

let picker = (types) => {
  let label = field('Choose or drop a replacement file', 'file', '', {
    type: 'file',
    accept: types,
    required: true,
  })
  label.ondragover = (event) => event.preventDefault()
  label.ondrop = (event) => {
    event.preventDefault()
    if (event.dataTransfer.files.length !== 1) return
    label.querySelector('input').files = event.dataTransfer.files
  }
  return label
}

export let replace = (row, status, preview) => {
  let photo = row.lovedfirst_media.kind === 'Photo'
  let types = mime.split(',').filter((type) =>
    type.startsWith(photo ? 'image/' : 'video/')
  ).join(',')
  editor(
    'Replace file',
    [
      picker(types),
      el('p', {
        cls: 'Status',
        text:
          'The replacement appears everywhere this file is used. The previous file stays in the Media Library trash.',
      }),
    ],
    'Replace file',
    async ({ file }, progress) => {
      checkFile(file, types)
      progress.textContent = 'Uploading…'
      let coarse = file.type === 'image/jpeg' &&
        coarseJpeg(
          new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()),
        )
      let receipt = await website.upload(file)
      if (receipt.eid === photoHash(row.lovedfirst_media)) {
        throw new InputError(
          'The selected replacement is already the current file.',
        )
      }
      await swapMedia(graph, row, uploadedFile(receipt, photo), coarse)
      status.textContent = 'File replaced.'
    },
    preview,
  )
}

export let trash = (row, status) => {
  let files = row.lovedfirst_media_file.trash
  let choices = files.map(({ at }, index) =>
    (index + 1) + ' · ' + new Date(at).toLocaleString()
  )
  editor(
    'Media Library trash',
    [
      field('Previous file', 'index', choices[0], { options: choices }),
    ],
    'Restore file',
    async ({ index }) => {
      let previous = files[parseInt(index, 10) - 1]
      await swapMedia(
        graph,
        row,
        fileState(previous),
        previous.jpeg_coarse ?? false,
        previous.at,
      )
      status.textContent = 'File restored.'
    },
  )
}
