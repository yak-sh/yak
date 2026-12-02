import { query, videoCover } from './api/client.js'
import { filmDate, filmPage, mediaPath } from './film-links.js'

let title = document.querySelector('#film-title')
let date = document.querySelector('#film-date')
let caption = document.querySelector('#film-caption')
let player = document.querySelector('#film-player')
let status = document.querySelector('#film-status')
let page = new URL(location.href)
page.hash = 'main'
document.querySelector('#film-skip').href = page.href

let show = async (slug) => {
  let [row] = filmPage(slug)
    ? await query(
      `.lovedfirst_media.kind=Film&.lovedfirst_media.slug=${slug}&.limit=1`,
    )
    : []
  let film = row?.lovedfirst_media
  let src = film && mediaPath(film)
  if (!src) {
    status.textContent = 'This film is unavailable.'
    return
  }
  title.textContent = film.title
  document.title = `${film.title} | Loved First`
  if (film.at) {
    date.dateTime = film.at
    date.textContent = filmDate(film.at)
  }
  caption.textContent = film.caption ?? ''
  player.append(videoCover(src, film.title, { controls: true, width: 960 }))
  status.hidden = true
}

show(page.searchParams.get('film')).catch(() => {
  status.textContent = 'The film could not load. Reload the page to try again.'
})
