import { subscribe } from './api/client.js'

let section = document.querySelector('#news-updates')
let list = document.querySelector('#news-posts')
let date = new Intl.DateTimeFormat('en', {
  dateStyle: 'long',
  timeZone: 'Africa/Kampala',
})

let el = (tag, text, className) => {
  let node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

let link = (label, address, local = false) => {
  let url
  try {
    url = local ? new URL(address, document.baseURI) : new URL(address)
  } catch {
    return []
  }
  if (url.protocol !== 'https:' || (local && url.origin !== location.origin)) {
    return []
  }
  let node = el('a', label, 'anchor')
  node.href = url.href
  if (url.origin !== location.origin) {
    node.target = '_blank'
    node.rel = 'noopener'
  }
  return [node]
}

let asset = ({ blob, film, alt }) => {
  if (!/^[0-9a-f]{64}$/.test(blob ?? '')) return []
  let path = './api/blob/' + blob
  if (film) {
    let video = el('video', '', 'FacebookNews_Photo')
    video.src = path
    video.preload = 'none'
    video.controls = true
    video.setAttribute('aria-label', 'Video from the Facebook post')
    return [video]
  }
  let img = el('img', '', 'FacebookNews_Photo')
  img.src = path + '?width=640'
  img.alt = alt || 'Photo from the Facebook post'
  img.loading = 'lazy'
  img.decoding = 'async'
  return [img]
}

let updates = []

let article = (post) => {
  let node = el('article', '', 'FacebookNews_Post')
  if (post.pinned) node.append(el('p', 'Pinned', 'FacebookNews_Label'))
  if (post.title) node.append(el('h3', post.title))
  if (post.at) {
    let when = el('time', date.format(new Date(post.at)), 'FacebookNews_Date')
    when.dateTime = post.at
    node.append(when)
  }
  for (let text of (post.text ?? '').split(/\n{2,}/).filter(Boolean)) {
    node.append(el('p', text, 'FacebookNews_Message'))
  }
  let images = (post.media ?? []).flatMap(asset)
  if (images.length) {
    let group = el('div', '', 'FacebookNews_Photos')
    group.append(...images)
    node.append(group)
  }
  let links = [
    ...(post.links ?? []).flatMap(({ label, address }) =>
      link(label, address, true)
    ),
    ...link('View on Facebook', post.permalink),
  ]
  if (links.length) {
    let actions = el('div', '', 'actions')
    actions.append(...links)
    node.append(actions)
  }
  return node
}

let draw = () => {
  let posts = updates.filter((post) => !post.hidden).sort((a, b) =>
    Number(!!b.pinned) - Number(!!a.pinned) ||
    (b.at ?? '').localeCompare(a.at ?? '') ||
    (a.archive_order ?? 0) - (b.archive_order ?? 0) ||
    b.eid.localeCompare(a.eid)
  )
  list.replaceChildren(...posts.map(article))
  section.hidden = !posts.length
}

let failed = () => {
  list.replaceChildren(
    el('p', 'Updates could not load. Reload the page to try again.'),
  )
  section.hidden = false
}

subscribe('.website_news&.website_news.hidden!=true&.limit=1000', (rows) => {
  updates = rows.map((row) => ({ ...row.website_news, eid: row.entity.eid }))
  draw()
}).ready.catch(failed)
