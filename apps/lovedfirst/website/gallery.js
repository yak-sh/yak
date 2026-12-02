import { subscribe, videoCover } from './api/client.js'
const target = document.querySelector('#gallery-items')
const groups = [
  [
    'Facebook updates',
    'facebook-updates',
    'Photos from Loved First’s Facebook Page.',
  ],
  ['School life', 'school-life', 'Scenes from the school in use.'],
  [
    'Opening day',
    'opening-day',
    'A community celebration on January 31, 2026.',
  ],
  [
    'Gardens & farm',
    'gardens',
    'The gardens and farm that help support school meals.',
  ],
  [
    'Films',
    'films',
    'Four films from the Loved First archive. The links open the foundation’s original film pages.',
  ],
  [
    'Campus history',
    'campus-history',
    'Earlier construction and campus improvements. These are archive photographs, not a current building status.',
  ],
  [
    'From the foundation',
    'publications',
    'Reports, newsletters and community events.',
  ],
]
const el = (tag, txt, cls) => {
  const e = document.createElement(tag)
  if (txt) e.textContent = txt
  if (cls) e.className = cls
  return e
}
const path = (r, small = false) =>
  r.admin_blob && /^[0-9a-f]{64}$/.test(r.admin_blob)
    ? `/website-admin/gallery-media/${r.admin_blob}`
    : r.blob_hash && /^[0-9a-f]{64}$/.test(r.blob_hash)
    ? `api/blob/${r.blob_hash}`
    : (small ? r.thumb || r.asset : r.asset) || ''

const photoVariant = (src) =>
  /^(?:\.\/)?api\/blob\/|^\/website-admin\/gallery-media\//.test(src)
const sizedPhoto = (src, width) => {
  if (!photoVariant(src)) return src
  const url = new URL(src, document.baseURI)
  url.searchParams.set('width', String(width))
  return url.href
}
const densitySet = (src, widths) =>
  widths.map((width, i) => `${sizedPhoto(src, width)} ${i + 1}x`).join(', ')

const thumbnail = (src, alt) => {
  const img = el('img')
  img.alt = alt
  img.width = 400
  img.height = 300
  img.style.height = 'auto'
  img.loading = 'lazy'
  img.decoding = 'async'
  if (!photoVariant(src)) {
    img.src = src
    return img
  }
  const picture = el('picture')
  const phone = el('source')
  phone.media = '(max-width: 480px)'
  phone.srcset = densitySet(src, [240, 480, 640])
  img.srcset = densitySet(src, [360, 640, 960])
  img.src = sizedPhoto(src, 360)
  picture.append(phone, img)
  return picture
}
const external = (v) => {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' ? u.href : ''
  } catch {
    return ''
  }
}
const modal = document.querySelector('#viewer')
let trigger
modal.querySelector('button').onclick = () => modal.close()
modal.addEventListener('close', () => {
  modal.querySelector('img').removeAttribute('src')
  trigger?.focus()
})
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.close()
})
function openPhoto(r, b) {
  trigger = b
  const img = modal.querySelector('img')
  const width = matchMedia('(max-width: 615px)').matches ? 960 : 1600
  img.src = sizedPhoto(path(r) || path(r, true), width)
  img.decoding = 'async'
  img.alt = r.alt || r.title
  modal.querySelector('h2').textContent = r.title
  modal.querySelector('.view-caption').textContent = r.caption || ''
  modal.querySelector('.view-credit').textContent = r.credit
    ? `Credit: ${r.credit}`
    : ''
  modal.showModal()
}
function caption(r) {
  const figure = el('figcaption', r.title)
  if (!r.at) return figure
  const date = el(
    'time',
    new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeZone: 'Africa/Kampala',
    }).format(new Date(r.at)),
  )
  date.dateTime = r.at
  figure.append(' · ', date)
  if (r.caption) figure.append(el('p', r.caption))
  const url = external(r.source)
  if (url) {
    const link = el('a', 'View on Facebook')
    link.href = url
    figure.append(link)
  }
  return figure
}
function card(r) {
  const figure = el('figure', null, 'media-card')
  const src = path(r, true)
  if (src && r.kind === 'Photo') {
    const b = el('button')
    b.type = 'button'
    b.setAttribute('aria-label', `Enlarge photo: ${r.title}`)
    b.append(thumbnail(src, r.alt || r.title))
    b.onclick = () => openPhoto(r, b)
    figure.append(b, caption(r))
  } else if (src && r.kind === 'Film') {
    figure.append(videoCover(src, r.title, { controls: true }), caption(r))
  } else {
    const a = el('a', r.title, 'document')
    const url = external(r.source || r.original)
    if (!url) return null
    a.href = url
    if (
      r.kind === 'Film' &&
      r.original?.endsWith('/school-opening-music-video-2026.mp4')
    ) figure.id = 'opening-film'
    a.append(
      el(
        'span',
        r.kind === 'Film' ? 'Watch on the original site ↗' : 'View original ↗',
      ),
    )
    figure.append(a)
  }
  return figure
}
function draw(rows) {
  target.replaceChildren()
  for (const [name, id, note] of groups) {
    const s = el('section')
    s.id = id
    if (id === 'facebook-updates' && !rows.some((r) => r.section === name)) {
      continue
    }
    const h = el('h2', id === 'campus-history' ? 'Construction' : name)
    h.id = id + '-title'
    s.setAttribute('aria-labelledby', h.id)
    s.append(h, el('p', note))
    const grid = el('div', null, 'grid')
    if (id === 'publications') {
      const a = el('a', 'Browse reports, newsletters and past events', 'anchor')
      a.href = 'news#publications'
      s.append(a)
      target.append(s)
      continue
    }
    for (const r of rows.filter((r) => r.section === name)) {
      const c = card(r)
      if (c) grid.append(c)
    }
    if (grid.childElementCount) s.append(grid)
    else s.append(el('p', 'No media in this section yet.'))
    target.append(s)
  }
  if (location.hash) {
    const name = location.hash.slice(1)
    requestAnimationFrame(() => document.getElementById(name)?.scrollIntoView())
  }
}
subscribe(
  '.lovedfirst_media&.lovedfirst_media.gallery_hidden!=true&.order=lovedfirst_media.position&.limit=1000',
  (rows) => {
    draw(rows.map((x) => x.lovedfirst_media))
  },
).ready.catch(() => {
  target.replaceChildren(
    el('p', 'The gallery could not load. Reload the page to try again.'),
  )
})
