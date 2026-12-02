import { me, syncStatus } from './client.js'
import { media } from './media.js'
import { news } from './news.js'
import { facebook } from './facebook.js'
import { fundraisers } from './fundraisers.js'
import { pageError } from './fields.js'

let { modalHead } = await import(
  new URL('api/_client-modal.js', document.baseURI).href
)

for (let id of ['editor', 'fundraiser-sales']) {
  let dialog = document.getElementById(id)
  modalHead(
    document.getElementById(dialog.getAttribute('aria-labelledby')),
    () => dialog.close(),
  )
}

let access = document.querySelector('#access')
let pages = { news, media, fundraisers, facebook }
let started = new Set()
let show = () => {
  let name = location.hash.slice(1)
  let page = Object.hasOwn(pages, name) ? name : 'news'
  for (let id of Object.keys(pages)) {
    document.querySelector('#' + id).hidden = id !== page
    let tab = document.querySelector('.Tabs_Link[href="#' + id + '"]')
    if (id === page) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  }
  if (!started.has(page)) {
    started.add(page)
    pages[page]()
  }
}

me().then((who) => {
  if (!who.person || !who.writes) {
    access.textContent = 'Website Admin is available to owners and editors.'
    return
  }
  access.hidden = true
  syncStatus(document.querySelector('#sync'))
  addEventListener('hashchange', show)
  show()
}).catch((error) => {
  pageError(
    access,
    error,
    'Website Admin could not open. Reload the page to try again.',
  )
})
