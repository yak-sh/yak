import { el } from './dom.js'
import { safeUrl, title } from './model.js'

export let fileUrl = ({ house_file: file }) =>
  file.blob ? `./api/blob/${file.blob}` : safeUrl(file.url)

export let imageUrl = (row) => {
  let file = row.house_file, url = fileUrl(row)
  if (!url || (!file.blob && !/^https?:/.test(url))) return ''
  if (file.mime) return /^image\//i.test(file.mime) ? url : ''
  return /\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(
      new URL(url, 'https://local.invalid').pathname,
    )
    ? url
    : ''
}

let sizesFor = (row, src, widths) =>
  row.house_file.blob &&
    /^image\/(jpeg|png|webp|gif|avif)$/.test(row.house_file.mime)
    ? widths.map((width) => `${src}?width=${width} ${width}w`).join(', ')
    : null

export let preview = (row, className, fallback, sizes) => {
  let src = row && imageUrl(row)
  let widths = sizes ? [360, 480, 640, 960] : [240]
  let srcset = src && sizesFor(row, src, widths)
  return src
    ? el('img', {
      src: srcset ? `${src}?width=${widths[0]}` : src,
      srcset: sizes && srcset || null,
      sizes: sizes && srcset ? sizes : null,
      alt: title(row),
      class: className,
      loading: 'lazy',
      decoding: 'async',
      onError: (event) => event.currentTarget.replaceWith(fallback()),
    })
    : fallback()
}

export let fileMark = (row) => {
  let file = row.house_file
  let path = new URL(fileUrl(row) || '.', 'https://local.invalid').pathname
  if (file.mime === 'application/pdf' || /\.pdf$/i.test(path)) return 'PDF'
  if (
    file.blob || (file.mime && file.mime !== 'text/html') ||
    /\.(docx?|xlsx?|pptx?|odt|ods|txt|rtf|csv|zip)$/i.test(path)
  ) return '▤'
  return '↗'
}
