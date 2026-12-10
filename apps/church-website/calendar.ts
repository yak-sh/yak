// The calendar's coming events, expanded from each series and drawn into the
// pages' [data-events] placeholders, grouped by day in the church's own time
// zone (the office sets it; until then, the reader's).
import { occurrences } from '@yaks/events'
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

let DAY = 86_400_000

let el = (tag: string, text?: string, cls?: string) => {
  let e = document.createElement(tag)
  if (text) e.textContent = text
  if (cls) e.className = cls
  return e
}

let events = async () => {
  let spots = [...document.querySelectorAll<HTMLElement>('[data-events]')]
  if (!spots.length) return
  let [rows, [church]] = await Promise.all([ask('.event&?doc'), ask('.church')])
  let zone = church?.church?.zone ||
    Intl.DateTimeFormat().resolvedOptions().timeZone
  let day = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: zone,
  })
  let clock = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: zone,
  })
  let time = (iso: string) =>
    clock.format(new Date(iso)).replace(':00', '').toLowerCase()
  // 7 – 8:30 am, or 10:30 am – 12 pm across noon.
  let span = (from: string, to: string) => {
    if (!to || to == from) return time(from)
    let [a, b] = [time(from), time(to)]
    return a.slice(-2) == b.slice(-2)
      ? `${a.slice(0, -3)} – ${b}`
      : `${a} – ${b}`
  }
  rows = rows.filter((r) => !r.cancelled)
  for (let spot of spots) {
    let days = Number(spot.dataset.events) || 7
    let from = Date.now() - 2 * 3_600_000, until = from + days * DAY
    let shown = rows.flatMap((r) => {
      try {
        return occurrences(r.event, from, until).map((o) => ({ ...o, row: r }))
      } catch {
        return []
      }
    }).sort((a, b) => a.starts.localeCompare(b.starts))
    spot.replaceChildren()
    if (!shown.length) {
      spot.append(
        el(
          'p',
          `Nothing is on the calendar for the next ${days} days.`,
          'quiet',
        ),
      )
      continue
    }
    let byDay = new Map<string, typeof shown>()
    for (let o of shown) {
      let name = day.format(new Date(o.starts))
      byDay.set(name, [...byDay.get(name) ?? [], o])
    }
    for (let [name, list] of byDay) {
      let group = el('section', undefined, 'day')
      group.append(el('h3', name))
      let ul = el('ul', undefined, 'happenings')
      for (let o of list) {
        let li = el('li')
        let when = o.row.event.starts.length == 10
          ? 'All day'
          : span(o.starts, o.ends)
        li.append(el('span', when, 'when'), el('strong', o.row.doc?.title))
        let note = [o.row.event.place, o.row.doc?.body].filter(Boolean).join(
          '\n',
        )
        if (note) li.append(el('span', note, 'note'))
        ul.append(li)
      }
      group.append(ul)
      spot.append(group)
    }
  }
}

// The feed's address as people type it into a calendar.
for (let spot of document.querySelectorAll<HTMLElement>('[data-feed]')) {
  let url = here('calendar.ics').href
  spot.replaceChildren(
    Object.assign(el('a'), {
      href: url,
      textContent: url.replace(/^https?:\/\//, ''),
    }),
  )
}

events()
