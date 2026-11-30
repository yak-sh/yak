import { router } from './api/client.js'

let byId = (id) => document.getElementById(id)
let access = byId('access')
let signIn = byId('sign-in')
let controls = byId('controls')
let grid = byId('photos')
let status = byId('album-status')
let more = byId('more')
let profile = byId('profile')
let guest = byId('guest')
let dialog = byId('photo')
let image = byId('photo-image')
let tag = byId('tag')
let tagger = byId('tagger')
let previous = byId('previous')
let next = byId('next')
let filters = [...document.querySelectorAll('[data-filter]')]
let sizes =
  '(max-width: 570px) 46vw, (max-width: 930px) 30vw, (max-width: 1440px) 22vw, 320px'
let state = {
  photos: [],
  next: null,
  filter: null,
  at: -1,
  photo: null,
  neighbors: null,
  generation: 0,
}
let clearTagger = () => {}
let routes = router({ base: document.baseURI })
let filterPath = () => state.filter === 'mine' ? 'mine' : ''
let photoPath = (id) => 'view/' + id + (state.filter === 'mine' ? '?mine' : '')

let photoURL = (photo, width = '') =>
  'file/' + photo.id + '/' + photo.blob + '/' + photo.representation +
  (width ? '?width=' + width : '')
let node = (tag, css) =>
  Object.assign(document.createElement(tag), { className: css })

let card = (photo, offset) => {
  let button = node('button', 'Album_Card')
  Object.assign(button, {
    type: 'button',
    ariaLabel: photo.mine
      ? 'Open a photo of you'
      : 'Open wedding photo ' + (offset + 1),
  })
  if (photo.mine) button.dataset.mine = ''
  let image = node('img', 'Album_Print')
  Object.assign(image, {
    alt: '',
    loading: 'lazy',
    decoding: 'async',
    src: photoURL(photo, 480),
    sizes,
    srcset: [240, 360, 480, 640, 960].map((width) =>
      photoURL(photo, width) + ' ' + width + 'w'
    ).join(', '),
  })
  let label = node('span', 'Album_Caption')
  if (photo.mine) label.textContent = 'Your photo'
  else label.setAttribute('aria-hidden', 'true')
  button.append(image, label)
  button.addEventListener(
    'click',
    () => routes.go(photoPath(photo.id), { keepScroll: true }),
  )
  return button
}

let signInAt = async () => {
  let who = await fetch('../api/who').then((r) => r.json())
  if (who.signIn) {
    signIn.href = who.signIn
    signIn.hidden = false
  }
}

let load = async (reset = false) => {
  let generation = ++state.generation
  more.disabled = true
  if (reset) status.textContent = 'Opening the album…'
  let query = new URLSearchParams()
  if (!reset && state.next) query.set('after', state.next)
  if (state.filter === 'mine') query.set('mine', '')
  try {
    let response = await fetch('catalog?' + query)
    if (generation !== state.generation) return
    if (response.status === 401 || response.status === 403) {
      status.textContent = ''
      access.hidden = false
      byId('access-message').textContent = response.status === 401
        ? 'Sign in to open the wedding album. If you’re a guest, open your original wedding invitation link first.'
        : 'Open your original wedding invitation link to view the album with this account.'
      if (response.status === 401) await signInAt()
      return
    }
    if (!response.ok) throw new Error('The album could not load.')
    let data = await response.json()
    if (generation !== state.generation) return
    access.hidden = true
    controls.hidden = false
    state.editor = data.editor
    if (reset) {
      let placeholder = guest.options[0]
      guest.replaceChildren(
        placeholder,
        ...data.choices.map((person) => new Option(person.name, person.id)),
      )
      profile.hidden = !data.choices.length
      state.photos = []
      grid.replaceChildren()
    }
    let offset = state.photos.length
    state.photos.push(...data.photos)
    state.next = data.next
    grid.append(...data.photos.map((photo, i) => card(photo, offset + i)))
    more.hidden = !state.next
    status.textContent = state.photos.length
      ? ''
      : state.filter === 'all'
      ? 'The album is empty.'
      : data.person
      ? 'You haven’t been tagged in any photos yet.'
      : 'Choose your name to see photos you’ve been tagged in.'
  } catch {
    if (generation === state.generation) {
      status.textContent = 'The album could not load. Try again.'
      more.hidden = false
    }
  } finally {
    if (generation === state.generation) more.disabled = false
  }
}

let hideTags = () => {
  clearTagger()
  clearTagger = () => {}
  tagger.hidden = true
  tagger.replaceChildren()
  image.hidden = false
  tag.setAttribute('aria-expanded', 'false')
}

let openPhoto = (photo, at, neighbors = null) => {
  hideTags()
  state.at = at
  state.photo = photo
  state.neighbors = neighbors
  image.srcset = [640, 960, 1600, 2048].map((width) =>
    photoURL(photo, width) + ' ' + width + 'w'
  ).join(', ')
  image.sizes = '(max-width: 620px) 95vw, 1150px'
  image.src = photoURL(photo, 1600)
  image.alt = photo.mine ? 'Wedding photo you appear in' : 'Wedding photo'
  byId('full').href = photoURL(photo)
  byId('download').href = photoURL(photo) + '?download'
  byId('download').download = photo.name
  tag.hidden = !state.editor
  previous.disabled = neighbors ? !neighbors.previous : at === 0
  next.disabled = neighbors
    ? !neighbors.next
    : at >= state.photos.length - 1 && !state.next
  if (!dialog.open) dialog.showModal()
}

let step = async (by) => {
  if (state.neighbors) {
    let id = by < 0 ? state.neighbors.previous : state.neighbors.next
    if (id) routes.go(photoPath(id), { keepScroll: true })
    return
  }
  let at = state.at + by
  if (by > 0 && at === state.photos.length && state.next) await load()
  let photo = state.photos[at]
  if (dialog.open && photo) {
    routes.go(photoPath(photo.id), { keepScroll: true })
  }
}

let turn = 0
let show = async ({ path, search }) => {
  let showing = ++turn
  let [view, id] = path.split('/')
  let filter = view === 'mine' || search.has('mine') ? 'mine' : 'all'
  if (state.filter !== filter) {
    state.filter = filter
    for (let option of filters) {
      option.setAttribute(
        'aria-pressed',
        String(option.dataset.filter === filter),
      )
    }
    await load(true)
  }
  if (showing !== turn) return
  if (view !== 'view' || !id) {
    state.photo = null
    if (dialog.open) dialog.close()
    return
  }
  let at = state.photos.findIndex((photo) => photo.id === id)
  if (at >= 0) return openPhoto(state.photos[at], at)
  let query = new URLSearchParams({ id })
  if (filter === 'mine') query.set('mine', '')
  let response = await fetch('catalog?' + query)
  if (showing !== turn || !response.ok) return
  let { photo, editor, previous, next } = await response.json()
  if (showing !== turn) return
  state.editor = editor
  openPhoto(photo, at, { previous, next })
}

for (let filter of filters) {
  filter.addEventListener('click', () => {
    routes.go(filter.dataset.filter === 'mine' ? 'mine' : '')
  })
}
more.addEventListener('click', () => void load(!state.photos.length))
profile.addEventListener('submit', async (event) => {
  event.preventDefault()
  let response = await fetch('profile', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ guest: guest.value }),
  }).catch(() => null)
  if (response?.ok) await load(true)
  else status.textContent = 'Your name could not be linked. Try again.'
})
dialog.querySelector('.Photo_Close').addEventListener(
  'click',
  () => dialog.close(),
)
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close()
})
dialog.addEventListener('close', () => {
  if (dialog.open) return
  hideTags()
  image.removeAttribute('src')
  image.removeAttribute('srcset')
  if (state.photo) routes.go(filterPath(), { replace: true })
})
previous.addEventListener('click', () => void step(-1))
next.addEventListener('click', () => void step(1))
dialog.addEventListener('keydown', (event) => {
  if (!tagger.hidden) return
  if (event.key === 'ArrowLeft') void step(-1)
  if (event.key === 'ArrowRight') void step(1)
})
tag.addEventListener('click', async () => {
  if (!tagger.hidden) return hideTags()
  let photo = state.photo
  tag.disabled = true
  try {
    let entry = byId('tag-entry').content.querySelector('script').getAttribute(
      'src',
    )
    let { showTags } = await import(new URL(entry, document.baseURI).href)
    if (!dialog.open || photo !== state.photo) return
    tagger.hidden = false
    tag.setAttribute('aria-expanded', 'true')
    image.hidden = true
    let unmount = await showTags(tagger, {
      eid: photo.blob,
      url: photoURL(photo, 1280),
      alt: image.alt,
    })
    if (dialog.open && photo === state.photo && !tagger.hidden) {
      clearTagger = unmount
    } else unmount()
  } catch {
    tagger.hidden = false
    tagger.textContent =
      'Face tags could not load. Close this photo and try again.'
  } finally {
    tag.disabled = false
  }
})
routes.start((route) =>
  show(route).catch((error) => {
    globalThis.reportError(error)
    status.textContent = 'The album could not load. Try again.'
  })
)
