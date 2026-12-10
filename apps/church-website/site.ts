// The site's live parts, drawn from the church's rows into the placeholders
// the pages leave for them: the header and footer, the banner, the page
// words, the sermons and each sign-up form. The calendar is calendar.ts.
import { h, render } from 'preact'
import { useState } from 'preact/hooks'
import { kit, stylesheet, themes } from '@yaks/ui'
import { Submit, submitAt } from '@yaks/ux'
import { type Door, fill } from '@yaks/forms/fill'
import { client } from '@yaks/client'
import { desk, draftDoc, type Drafts } from '@yaks/draft'
import { loadVocab } from '@yaks/vocab'
import {
  addressLines,
  blocks,
  channelHome,
  mapLink,
  named,
  onAir,
  telLink,
} from './lib.js'
import { store } from '@yaks/store'

// Rows arrive as the store answers them, of any shape the vocabulary allows.
// deno-lint-ignore no-explicit-any
type Row = Record<string, any> & { entity: { eid: string } }

let root = document.documentElement.dataset.root ?? ''
let here = (path: string) => new URL(root + path, document.baseURI)
// The site's store, through its /api door. A read the store refuses or
// fails shows nothing rather than a broken page.
let api = store({ fetch: (path, init) => fetch(here('api' + path), init) })
let ask = (q: string): Promise<Row[]> => api.query<Row>(q).catch(() => [])

let el = (tag: string, text?: string | null, cls?: string) => {
  let e = document.createElement(tag)
  if (text) e.textContent = text
  if (cls) e.className = cls
  return e
}
let link = (text: string, href: string, cls?: string) => {
  let a = el('a', text, cls) as HTMLAnchorElement
  a.href = href
  if (/^https?:/.test(href)) a.rel = 'noopener'
  return a
}
let lines = (parent: HTMLElement, items: (string | Node | null)[]) => {
  items.filter(Boolean).forEach((item, i) => {
    if (i) parent.append(el('br'))
    parent.append(item as string | Node)
  })
  return parent
}

let church: Record<string, string> = {}
let zone = () => church.zone || Intl.DateTimeFormat().resolvedOptions().timeZone
let today = () => new Date().toLocaleDateString('en-CA', { timeZone: zone() })

// The pages every header lists; Give joins them once the office sets a link.
let NAV: [string, string][] = [
  ['Visit', 'visit'],
  ['About', 'about'],
  ['Events', 'events'],
  ['Sermons', 'sermons'],
  ['Contact', 'contact'],
]

let navLinks = () => {
  let page = location.pathname.replace(/\.html$/, '').split('/').pop()
  let as = NAV.map(([text, to]) => {
    let a = link(text, here(to).href)
    if (to == page) a.setAttribute('aria-current', 'page')
    return a
  })
  if (church.give) as.push(link('Give', church.give, 'give'))
  return as
}

let header = () => {
  let top = document.querySelector<HTMLElement>('[data-top]')
  if (!top) return
  let brand = link('', here('').href, 'brand')
  let icon = el('img') as HTMLImageElement
  icon.src = here('icon.svg').href
  icon.alt = ''
  icon.width = icon.height = 40
  brand.append(icon, el('span', named(church)))
  let bar = el('nav', undefined, 'bar')
  bar.setAttribute('aria-label', 'Main')
  bar.append(...navLinks())
  let menu = el('details', undefined, 'menu')
  let nav = el('nav')
  nav.setAttribute('aria-label', 'Main menu')
  nav.append(...navLinks())
  menu.append(el('summary', 'Menu'), nav)
  top.replaceChildren(brand, bar, menu)
}

let footer = () => {
  let foot = document.querySelector<HTMLElement>('[data-foot]')
  if (!foot) return
  let cols = el('div', undefined, 'foot-cols')
  let meet = el('section')
  meet.append(el('h2', named(church)))
  if (church.services) meet.append(el('p', church.services))
  let place = addressLines(church), map = mapLink(church)
  if (place.length) {
    meet.append(
      lines(el('p'), [map ? lines(link('', map), place) : place.join(', ')]),
    )
  }
  let touch = el('section')
  touch.append(el('h2', 'Get in touch'))
  let tel = telLink(church.phone)
  touch.append(lines(el('p'), [
    church.phone && tel ? link(church.phone, tel) : null,
    church.email ? link(church.email, `mailto:${church.email}`) : null,
  ]))
  if (church.hours) touch.append(el('p', church.hours))
  touch.append(
    el('p').appendChild(link('Send us a message', here('contact').href))
      .parentElement!,
  )
  let more = el('section')
  more.append(el('h2', 'Find your way'))
  let ul = el('ul', undefined, 'plain')
  let items: [string, string][] = [
    ['Plan a visit', here('visit').href],
    ['Events', here('events').href],
    ['Prayer requests', here('prayer').href],
    ['Sermons', here('sermons').href],
  ]
  if (church.give) items.push(['Give online', church.give])
  let tube = channelHome(church.youtube)
  if (tube) items.push(['YouTube', tube])
  if (church.facebook) items.push(['Facebook', church.facebook])
  for (let [text, href] of items) {
    ul.append(el('li').appendChild(link(text, href)).parentElement!)
  }
  more.append(ul)
  cols.append(meet, touch, more)
  foot.replaceChildren(cols)
}

// The home page's headline and the details pages repeat: name, tagline,
// service times, address and phone, each into [data-church="<property>"].
let details = () => {
  for (let spot of document.querySelectorAll<HTMLElement>('[data-church]')) {
    let key = spot.dataset.church!
    let value = key == 'name'
      ? named(church)
      : key == 'address'
      ? addressLines(church).join(', ')
      : church[key]
    if (key == 'address' && value && mapLink(church)) {
      spot.replaceChildren(link(value, mapLink(church)!))
    } else if (key == 'phone' && value && telLink(value)) {
      spot.replaceChildren(link(value, telLink(value)!))
    } else if (key == 'email' && value) {
      spot.replaceChildren(link(value, `mailto:${value}`))
    } else spot.textContent = value ?? ''
    spot.closest<HTMLElement>('[data-needs]')?.toggleAttribute('hidden', !value)
  }
  for (let spot of document.querySelectorAll<HTMLElement>('[data-needs]')) {
    spot.hidden = !church[spot.dataset.needs!]
  }
  let tube = channelHome(church.youtube)
  for (let a of document.querySelectorAll<HTMLAnchorElement>('[data-watch]')) {
    a.hidden = !tube
    if (tube) a.href = a.dataset.watch == 'live' ? `${tube}/streams` : tube
  }
  for (let a of document.querySelectorAll<HTMLAnchorElement>('[data-give]')) {
    a.hidden = !church.give
    if (church.give) a.href = church.give
  }
  let photo = document.querySelector<HTMLImageElement>('[data-photo]')
  if (photo && church.photo) {
    photo.src = here(`api/blob/${church.photo}`).href
    photo.hidden = false
  }
  let title = document.querySelector('title')
  if (title) {
    let page = title.dataset.page
    title.textContent = page ? `${page} · ${named(church)}` : named(church)
  }
}

// The office's own words for a part of the site, into [data-page="<name>"]:
// its heading into the nearest h1 or h2 marked data-heading, its text as
// paragraphs. A part with no words yet is left out.
let pages = async () => {
  let spots = [...document.querySelectorAll<HTMLElement>('[data-page]')]
  if (!spots.length) return
  let rows = await ask('.site_page&?doc')
  for (let spot of spots) {
    let row = rows.find((r) => r.site_page.name == spot.dataset.page)
    let section = spot.closest<HTMLElement>('[data-section]') ?? spot
    if (!row?.doc?.body?.trim()) {
      section.hidden = true
      continue
    }
    let heading = section.querySelector('[data-heading]')
    if (heading && row.doc.title) heading.textContent = row.doc.title
    spot.replaceChildren(
      ...blocks(row.doc.body).map((b) => {
        if (b.tag == 'ul') {
          let ul = el('ul')
          ul.append(...(b.items ?? []).map((i: string) => el('li', i)))
          return ul
        }
        let e = el(b.tag, b.text)
        if (b.tag == 'p') e.style.whiteSpace = 'pre-line'
        return e
      }),
    )
    section.hidden = false
  }
}

let dated = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

// Sermons, newest first; `data-sermons="1"` shows only the latest. A sermon
// whose Sunday has not come yet is listed before its stream goes live, so it
// leads the list as coming up, beside the latest one already preached.
let sermons = async () => {
  let spots = [...document.querySelectorAll<HTMLElement>('[data-sermons]')]
  if (!spots.length) return
  let rows = (await ask('.sermon&?doc'))
    .sort((a, b) => b.sermon.preached.localeCompare(a.sermon.preached))
  let ahead = (r: Row) => r.sermon.preached > today()
  for (let spot of spots) {
    let limit = Number(spot.dataset.sermons) || rows.length
    let shown = [
      ...rows.filter(ahead).reverse(),
      ...rows.filter((r) => !ahead(r)).slice(0, limit),
    ]
    if (!shown.length) {
      let section = spot.closest<HTMLElement>('[data-section]')
      if (section && limit == 1) section.hidden = true
      spot.replaceChildren(
        el('p', 'Sermons will be listed here as they are posted.', 'quiet'),
      )
      continue
    }
    let ul = el('ul', undefined, 'sermons')
    for (let r of shown) {
      let li = el('li')
      let a = link(r.doc?.title ?? 'Sermon', r.sermon.video, 'title')
      let when = dated.format(new Date(r.sermon.preached + 'T12:00:00Z'))
      let by = [
        ahead(r) ? `Coming up on Sunday, ${when}` : when,
        r.sermon.speaker,
        r.sermon.series,
      ].filter(Boolean).join(' · ')
      li.append(a, el('span', by, 'note'))
      if (r.doc?.body) li.append(el('p', r.doc.body))
      ul.append(li)
    }
    spot.replaceChildren(ul)
  }
}

// A notice across the top of every page while today falls between a banner's
// `starts` and `ends`: whole days in church time when they are dates, exact
// moments when they are times. The newest start wins if several are on.
let banner = async () => {
  let rows = (await ask('.banner&?doc'))
    .filter((r) => r.doc?.title && onAir(r.banner, today()))
    .sort((a, b) =>
      (b.banner.starts ?? '').localeCompare(a.banner.starts ?? '')
    )
  let row = rows[0]
  if (!row) return
  let bar = el('aside', undefined, 'banner')
  bar.setAttribute('role', 'status')
  bar.append(
    row.banner.link
      ? link(row.doc.title, row.banner.link)
      : el('span', row.doc.title),
  )
  document.body.prepend(bar)
}

// The kit's look for the parts a form is drawn with, under the site's colors.
let dressed = false
let dress = async () => {
  if (dressed) return
  dressed = true
  let parts = ['base', 'Body', 'Button', 'Card', 'Check', 'Field', 'Form']
    .concat(['Loading', 'Notice'])
    .filter((name) => kit[name])
  let css = await stylesheet({
    kits: { base: Object.fromEntries(parts.map((n) => [n, kit[n]])) },
    theme: themes.linen,
  })
  document.head.prepend(el('style', css))
}

let Mount = ({ at, drafts }: { at: string; drafts: Drafts }) => {
  let [e, setE] = useState<Row>({ entity: { eid: submitAt(at) } })
  return h(
    Submit<Door>,
    fill({ at, e, onChange: (b: Row) => setE(b), drafts }),
  )
}

// Each sign-up form is `form` and `question` rows in this app, drawn where a
// page says `<div data-form="alias">` and taken at its ./api/form door.
let forms = () => {
  let spots = [...document.querySelectorAll<HTMLElement>('[data-form]')]
  if (!spots.length) return
  dress()
  let box = client(loadVocab([draftDoc]), [], {
    vault: false,
    wireVault: false,
  })
  // Public visitors have no account; the desk keeps their pending answers
  // on this device, at the form's resolved URL, until they send them.
  let drafts = desk(box, { by: () => undefined, stash: localStorage })
  for (let spot of spots) {
    let at = here(`api/form/${spot.dataset.form}`).pathname
    spot.replaceChildren()
    render(h(Mount, { at, drafts }), spot)
  }
}

// The office's owners and editors are shown the way to the office page, and
// told what is still to set while the church has no name.
let office = async () => {
  let me: { role?: string } = await fetch(here('api/me')).then((r) =>
    r.ok ? r.json() : {}
  )
    .catch(() => ({}))
  if (me.role != 'owner' && me.role != 'editor') return
  let note = el('aside', undefined, 'office-note')
  note.append(
    el(
      'span',
      church.name
        ? 'You can change this site’s words, events and details in '
        : 'Set your church’s name, service times and address in ',
    ),
    link('the office', here('office').href),
    el('span', '.'),
  )
  document.body.append(note)
}

let start = async () => {
  church = (await ask('.church'))[0]?.church ?? {}
  header()
  footer()
  details()
  banner()
  sermons()
  office()
}

start()
pages()
forms()
