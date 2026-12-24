// The site's pure core: the store's rows and a request's path go in, a
// response's status, headers and body come out. worker.js does the I/O.
import { marked } from 'marked'

class Raw {
  constructor(s) {
    this.s = s
  }
}
const raw = (s) => new Raw(s)
const entity = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => entity[c])
const show = (v) =>
  v == null || v === false || v === true
    ? ''
    : v instanceof Raw
    ? v.s
    : Array.isArray(v)
    ? v.map(show).join('')
    : esc(v)
const html = (parts, ...vals) =>
  raw(parts.reduce((out, part, i) => out + show(vals[i - 1]) + part))

marked.use({
  renderer: {
    html: ({ text }) => esc(text),
    table(token) {
      let plain = this.constructor.prototype.table.call(this, token)
      return `<div class="scroll" tabindex="0" role="region" aria-label="Table">${
        plain.replaceAll('<th>', '<th scope="col">')
      }</div>`
    },
  },
})
const md = (text) => text ? raw(marked.parse(text, { async: false })) : ''

// Words

const eidOf = (ref) => ref?.eid ?? ref ?? null
const slugify = (s) =>
  String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(
    /^-|-$/g,
    '',
  )
const sorted = (rows, key) =>
  [...rows].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)
const byOrd = (rows, comp) =>
  sorted(
    rows,
    (r) =>
      String(r[comp].ord ?? 999999).padStart(8, '0') + (r.doc?.title ?? ''),
  )
const grouped = (rows, group) => {
  let groups = new Map()
  for (let row of rows) {
    let name = group(row) ?? ''
    groups.set(name, [...groups.get(name) ?? [], row])
  }
  return [...groups]
}
const KINDS = {
  regular: 'regular meeting',
  special: 'special meeting',
  emergency: 'emergency meeting',
  hearing: 'public hearing',
}
const kindOf = (m) =>
  KINDS[m.meeting.kind] ??
    (m.meeting.kind ? `${m.meeting.kind} meeting` : 'meeting')
const isNoticed = (m) => m.meeting.kind && m.meeting.kind != 'regular'

const clockIn = (zone) => {
  let fmt = (opts) =>
    new Intl.DateTimeFormat('en-US', { timeZone: zone, ...opts })
  let dayFmt = fmt({
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
  let timeFmt = fmt({ hour: 'numeric', minute: '2-digit' })
  let keyFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return {
    day: (at) => dayFmt.format(new Date(at)),
    time: (at) => timeFmt.format(new Date(at)),
    key: (at) => keyFmt.format(new Date(at)),
  }
}

// `n` business days after a day key: weekends skip, and a holiday only makes
// the legal date later, so this errs toward early.
export const businessDaysAfter = (key, n) => {
  let at = new Date(key + 'T12:00:00Z')
  while (n > 0) {
    at.setUTCDate(at.getUTCDate() + 1)
    if (at.getUTCDay() % 6) n--
  }
  return at.toISOString().slice(0, 10)
}
const longDay = (key) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
    .format(new Date(key + 'T12:00:00Z'))

// The rows, sorted into what the pages ask for.
export const digest = (
  rows,
  { base = '/', now = new Date(), path = '' } = {},
) => {
  let of = (comp) => rows.filter((r) => r[comp])
  let site = of('site')[0] ?? { doc: { title: 'Township' }, site: {} }
  let x = {
    base,
    now,
    path,
    site,
    clock: clockIn(site.site.zone || 'America/Detroit'),
    pages: byOrd(of('page'), 'page'),
    boards: byOrd(of('board'), 'board'),
    meetings: sorted(
      of('meeting'),
      (m) => new Date(m.meeting.starts).getTime() || 0,
    ),
    documents: byOrd(of('document'), 'document'),
    postings: byOrd(of('posting'), 'posting'),
    officials: byOrd(of('official'), 'official'),
    links: byOrd(of('link'), 'link'),
    events: sorted(of('event'), (e) => new Date(eventAt(e)).getTime() || 0),
    moved: of('moved'),
    byEid: new Map(rows.map((r) => [r.entity.eid, r])),
  }
  x.docsOf = new Map()
  for (let d of x.documents) {
    let m = eidOf(d.document.meeting)
    if (m) x.docsOf.set(m, [...x.docsOf.get(m) ?? [], d])
  }
  return x
}
// The platform's event: an all-day one starts on a date, YYYY-MM-DD, with no time.
const allDay = (e) => /^\d{4}-\d{2}-\d{2}$/.test(e.event.starts ?? '')
const eventAt = (e) =>
  allDay(e) ? `${e.event.starts}T12:00:00Z` : e.event.starts
const boardOf = (x, m) => x.byEid.get(eidOf(m.meeting.board))
const boardName = (x, m) => boardOf(x, m)?.doc?.title ?? 'Public'
const isPast = (x, m) => new Date(m.meeting.starts) < x.now
const meetingSlug = (x, m) =>
  [
    x.clock.key(m.meeting.starts),
    boardOf(x, m)?.board.short || slugify(boardName(x, m)),
    m.meeting.kind == 'regular' ? '' : m.meeting.kind,
  ].filter(Boolean).join('-')
const meetingHref = (x, m) => `meetings/${meetingSlug(x, m)}`
const placeOf = (x, m) =>
  m.meeting.place || boardOf(x, m)?.board.place ||
  [x.site.doc.title + ' Hall', x.site.site.street].filter(Boolean).join(', ')

// Parts

const docHref = (d) =>
  d.document.path || (d.document.blob ? `api/blob/${d.document.blob}` : '#')
const sizeOf = (bytes) =>
  !bytes
    ? ''
    : bytes > 1048576
    ? `${(bytes / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`
const docFacts = (d) => {
  let p = d.document
  return [
    p.format || (p.path ?? '').split('.').pop().toUpperCase() || null,
    p.pages && `${p.pages} ${p.pages == 1 ? 'page' : 'pages'}`,
    sizeOf(p.bytes),
    p.scanned && 'scanned image',
  ].filter(Boolean).join(', ')
}
const docLink = (d, label = d.doc?.title) =>
  html`<a href="${docHref(d)}">${label}</a>
  ${docFacts(d) ? html`<span class="muted">(${docFacts(d)})</span>` : ''}${
    d.document.scanned
      ? html`
        <a href="accessibility"
          aria-label="Request an accessible copy of ${label}">Request an accessible copy</a>
      `
      : ''
  }${
    d.unapproved
      ? html`
        <span class="tag">Proposed, not yet approved</span>
      `
      : ''
  }`
const when = (x, at) =>
  html`<time datetime="${at}">${x.clock.day(at)} at ${x.clock.time(at)}</time>`
const dayOnly = (x, at) =>
  html`<time datetime="${at}">${x.clock.day(at)}</time>`
const tel = (n) =>
  n ? html`<a href="tel:${n.replace(/[^0-9+]/g, '')}">${n}</a>` : ''
const mail = (a) => a ? html`<a href="mailto:${a}">${a}</a>` : ''

const noticeOf = (x, m, tag = 'h3') => {
  let s = x.site.site
  let cancelled = !!m.cancelled
  let title = `${cancelled ? 'Cancelled: ' : 'Notice of '}${kindOf(m)}, ${
    boardName(x, m)
  }`
  let posted = m.meeting.posted ?? m.created?.at
  return html`<div class="notice urgent">
    ${raw(`<${tag}>`)}<a href="${meetingHref(x, m)}">${title}</a>${
    raw(`</${tag}>`)
  }
    <dl class="oma">
      <dt>Body</dt><dd>${boardName(x, m)}</dd>
      <dt>Date</dt><dd>${dayOnly(x, m.meeting.starts)}</dd>
      <dt>Time</dt><dd>${x.clock.time(m.meeting.starts)}</dd>
      <dt>Place</dt><dd>${placeOf(x, m)}</dd>
      ${
    s.street || s.phone
      ? html`
        <dt>Contact</dt>
        <dd>${x.site.doc.title}${s.street ? `, ${s.street}` : ''}${s.city
          ? `, ${s.city}`
          : ''}${s.phone ? html`, ${tel(s.phone)}` : ''}</dd>
      `
      : ''
  }
      ${
    posted
      ? html`
        <dt>Posted</dt>
        <dd>${when(x, posted)}</dd>
      `
      : ''
  }
    </dl>
    ${md(m.doc?.body)}
  </div>`
}

const postingOf = (x, p, tag = 'h3') => {
  let d = x.byEid.get(eidOf(p.posting.document))
  return html`<div class="notice${p.posting.urgent ? ' urgent' : ''}">
    ${raw(`<${tag}>`)}${p.doc?.title}${raw(`</${tag}>`)}
    ${md(p.doc?.body)}
    ${
    p.posting.url
      ? html`<p><a href="${p.posting.url}">More about ${p.doc?.title}</a></p>`
      : ''
  }
    ${d ? html`<p>${docLink(d)}</p>` : ''}
    ${
    p.posting.posted
      ? html`<p class="muted">Posted ${when(x, p.posting.posted)}</p>`
      : ''
  }
  </div>`
}
const standing = (x) =>
  x.postings.filter((p) =>
    !p.posting.until || new Date(p.posting.until) > x.now
  )
const urgentFirst = (
  rows,
) => [
  ...rows.filter((p) => p.posting.urgent),
  ...rows.filter((p) => !p.posting.urgent),
]
const noticedAhead = (x) =>
  x.meetings.filter((m) => !isPast(x, m) && (isNoticed(m) || m.cancelled))

const meetingRow = (x, m) => {
  let docs = x.docsOf.get(m.entity.eid) ?? []
  return html`<li>
    <span class="what"><a href="${meetingHref(x, m)}">${boardName(x, m)}${
    m.meeting.kind == 'regular' ? ' meeting' : `, ${kindOf(m)}`
  }</a>${
    m.cancelled
      ? html`
        <span class="tag">Cancelled</span>
      `
      : ''
  }</span>
    <span class="when">${when(x, m.meeting.starts)}</span>
    ${
    docs.length
      ? html`<span class="also">${
        docs.map((d, i) =>
          html`${i ? ' · ' : ''}<a href="${docHref(d)}">${
            d.document.kind == 'minutes'
              ? 'Minutes'
              : d.document.kind == 'agenda'
              ? 'Agenda'
              : d.doc?.title
          }</a>${d.unapproved ? ' (proposed)' : ''}`
        )
      }</span>`
      : ''
  }
  </li>`
}
const eventRow = (x, e) =>
  html`<li>
  <span class="what">${e.doc?.title}</span>
  <span class="when">${
    allDay(e)
      ? html`<time datetime="${e.event.starts}">${
        longDay(e.event.starts)
      }</time>`
      : when(x, e.event.starts)
  }</span>
  ${e.event.place ? html`<span class="also">${e.event.place}</span>` : ''}
</li>`

const docList = (x, rows, { head = 'h2' } = {}) =>
  grouped(rows, (d) => d.document.group).map(([name, ds]) =>
    html`${
      name ? raw(`<${head}>${esc(name)}</${head}>`) : ''
    }<ul class="rows many">${
      ds.map((d) =>
        html`<li>${docLink(d)}${
          d.doc?.body ? html`<span class="also">${d.doc.body}</span>` : ''
        }</li>`
      )
    }</ul>`
  )
const linkList = (rows, { head = 'h2' } = {}) =>
  grouped(rows, (l) => l.link.group).map(([name, ls]) =>
    html`${
      name ? raw(`<${head}>${esc(name)}</${head}>`) : ''
    }<ul class="rows many">${
      ls.map((l) =>
        html`<li><a href="${l.web?.url ?? '#'}">${l.doc?.title}</a>${
          l.link.note ? html`<span class="also">${l.link.note}</span>` : ''
        }</li>`
      )
    }</ul>`
  )

// The page around a route's content.

const navOf = (x) => [
  { href: './', label: 'Home', on: x.path == '' },
  { href: 'meetings', label: 'Meetings', on: x.path.startsWith('meetings') },
  { href: 'calendar', label: 'Calendar', on: x.path == 'calendar' },
  ...x.pages.filter((p) => p.page.nav).map((p) => ({
    href: p.page.slug,
    label: p.page.label || p.doc?.title,
    on: x.path == p.page.slug,
  })),
  { href: 'documents', label: 'Documents', on: x.path == 'documents' },
  { href: 'contact', label: 'Contact', on: x.path == 'contact' },
]
const shell = (x, title, body) => {
  let { doc, site: s } = x.site
  let full = (s.preview ? 'Preview: ' : '') +
    (x.path ? `${title} | ${doc.title}` : doc.title)
  let about = s.preview
    ? `A preview of a rebuilt website for ${doc.title}. It is not the township's website.`
    : `Official website of ${doc.title}${
      s.place ? `, ${s.place}` : ''
    }: meetings, notices, documents and contacts.`
  return `<!doctype html>${
    html`
      <html lang="en">
        <head>
      <meta charset="utf-8">
      <base href="${x.base}">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>${full}</title>
      <meta name="description" content="${about}">
      ${s.preview
        ? raw('<meta name="robots" content="noindex, nofollow, noarchive">')
        : ''}
      <meta name="apple-mobile-web-app-title" content="${doc.title}">
      <link rel="stylesheet" href="styles.css">
      <link rel="stylesheet" href="theme.css">
        </head>
        <body>
      <a class="skip" href="${x.path}${x.search ??
        ''}#main">Skip to main content</a>
      ${s.preview
        ? html`
          <div class="preview" role="region" aria-label="Preview notice">
            <p><strong>Preview.</strong> This is not ${doc
              .title}'s website, and the township did not make it.${s.official
              ? html`
                The township's website is <a href="${s.official}">${s.official
                  .replace(/^https?:\/\/|\/$/g, '')}</a>.
              `
              : ''} <a href="about-this-preview">About this preview</a></p>
          </div>
        `
        : ''}
      <header class="top"><div class="wrap mast">
        <a class="name" href="./">${s.mark
          ? html`<img src="${s.mark}" alt="" width="${s.mark_w}" height="${s.mark_h}">`
          : ''}<span>${doc.title}${s.place
          ? html`<small>${s.place}</small>`
          : ''}</span></a>
        <form class="find" role="search" aria-label="Site" action="search" method="get">
          <label for="find">Search this site</label>
          <input id="find" type="search" name="q" placeholder="Search this site" autocomplete="off">
          <button type="submit">Search</button>
        </form>
      </div></header>
      <nav class="main" aria-label="Main"><ul>${navOf(x).map((n) =>
        html`<li><a href="${n.href}"${
          n.on ? raw(' aria-current="page"') : ''
        }>${n.label}</a></li>`
      )}</ul></nav>
      <main id="main" class="wrap" tabindex="-1">${body}</main>
      <footer class="bottom"><div class="wrap">
        <address><strong>${doc.title}</strong><br>
        ${s.street ? html`${s.street}<br>` : ''}${s.mailing
          ? html`${s.mailing}<br>`
          : ''}${s.city ? html`${s.city}<br>` : ''}
        ${s.phone ? html`Phone ${tel(s.phone)}<br>` : ''}${s.fax
          ? html`Fax ${s.fax}<br>`
          : ''}${s.email ? mail(s.email) : ''}</address>
        <p><a href="contact">Contact and officials</a> · <a href="accessibility">Accessibility</a>${s
            .preview
          ? html`
            <br>A preview, not the township's website. <a
              href="about-this-preview">About this preview</a>
          `
          : ''}</p>
      </div></footer>
        </body>
      </html>
    `.s
  }`
}

// Routes

const glance = (s) => {
  const address = (line) => html`${line}${s.city ? html`<br>${s.city}` : ''}`
  return html`<dl class="glance">
    ${
    s.street || s.city
      ? html`
        <div>
          <dt>Street address</dt>
          <dd>${s.map
            ? html`<a href="${s.map}">${s.street || s.city}</a>`
            : s.street || s.city}${s.street && s.city
            ? html`<br>${s.city}`
            : ''}</dd>
        </div>
      `
      : ''
  }
    ${
    s.mailing
      ? html`
        <div>
          <dt>Mailing address</dt>
          <dd>${address(s.mailing)}</dd>
        </div>
      `
      : ''
  }
    <div><dt>Contact</dt><dd>${
    s.phone ? html`${tel(s.phone)}<br>` : ''
  }<a href="contact">Officials directory</a></dd></div>
    ${
    s.email
      ? html`
        <div>
          <dt>Email</dt>
          <dd>${mail(s.email)}</dd>
        </div>
      `
      : ''
  }
    ${
    s.hours
      ? html`
        <div>
          <dt>Hours</dt>
          <dd>${s.hours}</dd>
        </div>
      `
      : ''
  }
  </dl>`
}

const home = (x) => {
  let { doc, site: s } = x.site
  let ahead = noticedAhead(x)
  let up = x.meetings.filter((m) => !isPast(x, m))
  let items = sorted([
    ...up.map((m) => ({ at: m.meeting.starts, row: meetingRow(x, m) })),
    ...x.events.filter((e) =>
      allDay(e)
        ? e.event.starts >= x.clock.key(x.now)
        : new Date(e.event.ends ?? e.event.starts) > x.now
    )
      .map((e) => ({ at: eventAt(e), row: eventRow(x, e) })),
  ], (i) => new Date(i.at).getTime()).slice(0, 6)
  let minutes = x.documents.filter((d) =>
    d.document.kind == 'minutes' && d.document.on
  )
  let recent = sorted(minutes, (d) => -new Date(d.document.on).getTime()).slice(
    0,
    4,
  )
  let featured = x.links.filter((l) => l.link.featured)
  let posts = standing(x)
  let urgent = posts.filter((p) => p.posting.urgent)
  let calm = posts.filter((p) => !p.posting.urgent)
  return shell(
    x,
    doc.title,
    html`
      <div class="lead${s.photo ? ' has-photo' : ''}">
        <h1>${doc.title}</h1>
        ${s.photo
          ? html`
            <img src="${s.photo}" alt="${s.photo_alt ?? ''}" width="${s
              .photo_w}"
              height="${s.photo_h}">
          `
          : ''}
        <div class="prose">${md(doc.body)}${glance(s)}</div>
      </div>
      ${ahead.length
        ? html`<section class="sec now" aria-labelledby="public-notices">
    <h2 id="public-notices">Public meeting notices</h2>${
          ahead.map((m) => noticeOf(x, m))
        }
  </section>`
        : ''}
      ${urgent.length
        ? html`<section class="sec now" aria-labelledby="important">
    <h2 id="important">Important now</h2>${urgent.map((p) => postingOf(x, p))}
  </section>`
        : ''}
      ${featured.length
        ? html`
          <section class="sec online" aria-labelledby="tasks">
            <h2 id="tasks">Do it online</h2>
            <ul class="tasks">${featured.map((l) =>
              html`<li><a href="${l.web?.url ?? '#'}">${l.doc?.title}${
                l.link.note ? html`<small>${l.link.note}</small>` : ''
              }</a></li>`
            )}</ul>
          </section>
        `
        : ''}
      <div class="cols">
        <div>
          <section class="sec" aria-labelledby="upcoming"><h2 id="upcoming">Coming up</h2>
            ${items.length
              ? html`<ul class="rows">${items.map((i) => i.row)}</ul>`
              : html`<p>Nothing is scheduled yet.</p>`}
            <p><a href="calendar">Calendar</a> · <a href="meetings">All meetings</a></p>
          </section>
          ${recent.length
            ? html`
              <section class="sec minutes" aria-labelledby="minutes">
                <h2 id="minutes">Latest minutes</h2>
                <ul class="rows">${recent.map((d) => {
                  let m = x.byEid.get(eidOf(d.document.meeting))
                  return html`<li><a href="${docHref(d)}">${
                    x.clock.day(d.document.on)
                  }</a>
            <span class="also">${
                    m ? `${boardName(x, m)} minutes` : d.doc?.title
                  }${d.unapproved ? ', proposed' : ''}</span></li>`
                })}</ul>
              </section>
            `
            : ''}
        </div>
        <section class="sec note"
          aria-labelledby="notices"><h2 id="notices">Notices</h2>
          ${calm.length
            ? html`<div class="board">${calm.map((p) => postingOf(x, p))}</div>`
            : urgent.length
            ? ''
            : html`<p>No notices right now.</p>`}
          <p><a href="notices">All notices</a></p>
        </section>
      </div>
    `,
  )
}

const notices = (x) => {
  let live = new Set(standing(x))
  return shell(
    x,
    'Notices',
    html`<h1>Notices</h1>
  ${noticedAhead(x).map((m) => noticeOf(x, m, 'h2'))}
  ${
      urgentFirst(x.postings.filter((p) => live.has(p))).map((p) =>
        postingOf(x, p, 'h2')
      )
    }
  ${
      x.postings.some((p) => !live.has(p))
        ? html`<h2>Past notices</h2>
    ${x.postings.filter((p) => !live.has(p)).map((p) => postingOf(x, p, 'h3'))}`
        : ''
    }`,
  )
}

const meetings = (x, query) => {
  let short = query.get('board')
  let board = x.boards.find((b) => b.board.short == short)
  let shown = board
    ? x.meetings.filter((m) => eidOf(m.meeting.board) == board.entity.eid)
    : x.meetings
  let ahead = shown.filter((m) => !isPast(x, m))
  let past = shown.filter((m) => isPast(x, m)).reverse()
  let schedules = (board ? [board] : x.boards).filter((b) => b.doc?.body)
  return shell(
    x,
    board ? `${board.doc.title} meetings` : 'Meetings',
    html`
      <h1>${board ? `${board.doc.title} meetings` : 'Meetings'}</h1>
      ${x.boards.length > 1
        ? html`<ul class="filters" aria-label="Show meetings of">
    <li><a href="meetings"${
          board ? '' : raw(' aria-current="page"')
        }>All</a></li>
    ${
          x.boards.map((b) =>
            html`<li><a href="meetings?board=${b.board.short}"${
              b == board ? raw(' aria-current="page"') : ''
            }>${b.doc?.title}</a></li>`
          )
        }
  </ul>`
        : ''}
      <div class="schedules">${schedules.map((b) =>
        html`<div class="prose"><h2>${b.doc.title}</h2>${md(b.doc.body)}</div>`
      )}</div>
      <h2>Upcoming</h2>
      ${ahead.length
        ? html`<ul class="rows wide">${ahead.map((m) => meetingRow(x, m))}</ul>`
        : html`<p>None scheduled.</p>`}
      ${grouped(past, (m) => x.clock.key(m.meeting.starts).slice(0, 4)).map((
        [year, ms],
      ) =>
        html`
          <h2>${year}</h2>
          <ul class="rows wide">${ms.map((m) => meetingRow(x, m))}</ul>
        `
      )}
    `,
  )
}

const minutesLine = (x, m) => {
  if (!isPast(x, m) || m.cancelled) return ''
  let due = businessDaysAfter(x.clock.key(m.meeting.starts), 8)
  return due >= x.clock.key(x.now)
    ? html`<p>Minutes are not posted yet. Proposed minutes are due by ${
      longDay(due)
    }.</p>`
    : html`<p>Minutes have not been posted here.</p>`
}
const meeting = (x, m) => {
  let docs = x.docsOf.get(m.entity.eid) ?? []
  let hasMinutes = docs.some((d) => d.document.kind == 'minutes')
  let name = `${boardName(x, m)} ${kindOf(m)}`
  let s = x.site.site
  return shell(
    x,
    `${name}, ${x.clock.day(m.meeting.starts)}`,
    html`
      <h1>${name}</h1>
      ${m.cancelled
        ? html`
          <div class="notice urgent">
            <p><strong>This meeting has been cancelled.</strong>${m.cancelled
                .reason
              ? ` ${m.cancelled.reason}`
              : ''}</p>
          </div>
        `
        : ''}
      <dl class="oma">
        <dt>Date</dt>
        <dd>${dayOnly(x, m.meeting.starts)}</dd>
        <dt>Time</dt>
        <dd>${x.clock.time(m.meeting.starts)}</dd>
        <dt>Place</dt>
        <dd>${placeOf(x, m)}</dd>
      </dl>
      <div class="prose">${md(m.doc?.body)}</div>
      <h2>Documents</h2>
      ${docs.length
        ? html`<ul class="rows">${
          docs.map((d) => html`<li>${docLink(d)}</li>`)
        }</ul>`
        : html`<p>No documents are posted for this meeting yet.</p>`}
      ${hasMinutes ? '' : minutesLine(x, m)}
      ${isPast(x, m) || !s.phone
        ? ''
        : html`<p>The public is welcome. If you need an accommodation to attend, call ${
          tel(s.phone)
        }.</p>`}
      <p><a href="meetings">All meetings</a></p>
    `,
  )
}

const pad = (n) => String(n).padStart(2, '0')
const shiftMonth = (ym, by) => {
  let [y, m] = ym.split('-').map(Number)
  let at = new Date(Date.UTC(y, m - 1 + by, 1))
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`
}
const WEEK = [
  ['Sun', 'Sunday'],
  ['Mon', 'Monday'],
  ['Tue', 'Tuesday'],
  ['Wed', 'Wednesday'],
  ['Thu', 'Thursday'],
  ['Fri', 'Friday'],
  ['Sat', 'Saturday'],
]
const calendar = (x, query) => {
  let today = x.clock.key(x.now)
  let ym = /^\d{4}-\d{2}$/.test(query.get('month') ?? '')
    ? query.get('month')
    : today.slice(0, 7)
  let [y, mo] = ym.split('-').map(Number)
  let monthName = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  })
    .format(new Date(Date.UTC(y, mo - 1, 1)))
  let items = sorted(
    [
      ...x.meetings.map((m) => ({
        at: m.meeting.starts,
        row: meetingRow(x, m),
      })),
      ...x.events.map((e) => ({ at: eventAt(e), row: eventRow(x, e) })),
    ].filter((i) => x.clock.key(i.at).startsWith(ym)),
    (i) => new Date(i.at).getTime(),
  )
  let busy = new Map()
  for (let i of items) {
    let k = x.clock.key(i.at)
    busy.set(k, [...busy.get(k) ?? [], i])
  }
  let lead = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay()
  let days = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  let cells = [
    ...Array(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ]
  let weeks = Array.from(
    { length: Math.ceil(cells.length / 7) },
    (_, w) => cells.slice(w * 7, w * 7 + 7),
  )
  return shell(
    x,
    `Calendar, ${monthName}`,
    html`
      <h1>Calendar</h1>
      <div class="split">
        <div>
          <nav class="pager" aria-label="Month">
            <a href="calendar?month=${shiftMonth(ym, -1)}">Previous month</a>
            <a href="calendar?month=${shiftMonth(ym, 1)}">Next month</a>
          </nav>
          <div class="scroll" tabindex="0" role="region"
            aria-label="Calendar for ${monthName}">
            <table class="month">
              <caption>${monthName}</caption>
              <thead>
                <tr>${WEEK.map(([s, l]) =>
                  html`<th scope="col"><abbr title="${l}">${s}</abbr></th>`
                )}</tr>
              </thead>
              <tbody>${weeks.map((w) =>
                html`<tr>${
                  [...w, ...Array(7 - w.length).fill(null)].map((d) => {
                    if (!d) return html`<td></td>`
                    let k = `${ym}-${pad(d)}`, n = busy.get(k)?.length
                    return html`<td${
                      k == today
                        ? raw(' class="today" aria-current="date"')
                        : ''
                    }>${
                      n
                        ? html`
                          <a href="${x.path}?month=${ym}#d${k}"
                            aria-label="${longDay(k)}, ${n} ${n == 1
                              ? 'item'
                              : 'items'}">${d}</a>
                        `
                        : d
                    }</td>`
                  })
                }</tr>`
              )}</tbody>
            </table>
          </div>
          <p><a href="calendar.ics">Add this calendar to your own (iCalendar feed)</a></p>
        </div>
        <div>
      <h2>What's on in ${monthName}</h2>
      ${items.length
        ? [...busy].map(([k, is]) =>
          html`
            <h3 id="d${k}">${longDay(k)}</h3>
            <ul class="rows">${is.map((i) => i.row)}</ul>
          `
        )
        : html`<p>Nothing is scheduled this month.</p>`}
        </div>
      </div>
    `,
  )
}

const icsEsc = (s) =>
  String(s ?? '').replace(/[\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')
const icsAt = (at) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, '')
export const ics = (x) => {
  let lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//yaks.app//township site//EN',
    `X-WR-CALNAME:${icsEsc(x.site.doc.title)}`,
  ]
  let stamp = icsAt(x.now)
  let add = (eid, title, starts, ends, place, status) =>
    lines.push(
      'BEGIN:VEVENT',
      `UID:${eid}@yaks.app`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsAt(starts)}`,
      `DTEND:${icsAt(ends ?? new Date(new Date(starts).getTime() + 3600000))}`,
      `SUMMARY:${icsEsc(title)}`,
      ...(place ? [`LOCATION:${icsEsc(place)}`] : []),
      ...(status ? ['STATUS:CANCELLED'] : []),
      'END:VEVENT',
    )
  for (let m of x.meetings) {
    add(
      m.entity.eid,
      `${boardName(x, m)} ${kindOf(m)}`,
      m.meeting.starts,
      m.meeting.ends,
      placeOf(x, m),
      m.cancelled,
    )
  }
  for (let e of x.events) {
    if (!allDay(e)) {
      add(
        e.entity.eid,
        e.doc?.title,
        e.event.starts,
        e.event.ends,
        e.event.place,
      )
      continue
    }
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.entity.eid}@yaks.app`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.event.starts.replaceAll('-', '')}`,
      `SUMMARY:${icsEsc(e.doc?.title)}`,
      ...(e.event.place ? [`LOCATION:${icsEsc(e.event.place)}`] : []),
      'END:VEVENT',
    )
  }
  return [...lines, 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

const documents = (x, query) => {
  let kinds = [
    ...new Set(x.documents.map((d) => d.document.kind).filter(Boolean)),
  ].sort()
  let kind = query.get('kind')
  let shown = kinds.includes(kind)
    ? x.documents.filter((d) => d.document.kind == kind)
    : x.documents
  return shell(
    x,
    'Documents',
    html`<h1>Documents</h1>
  <ul class="filters" aria-label="Show documents of type">
    <li><a href="documents"${
      kinds.includes(kind) ? '' : raw(' aria-current="page"')
    }>All</a></li>
    ${
      kinds.map((k) =>
        html`<li><a href="documents?kind=${k}"${
          k == kind ? raw(' aria-current="page"') : ''
        }>${k[0].toUpperCase() + k.slice(1)}</a></li>`
      )
    }
  </ul>
  ${docList(x, sorted(shown, (d) => `${d.document.kind ?? 'zzz'}`))}`,
  )
}

const contact = (x) => {
  let { doc, site: s } = x.site
  return shell(
    x,
    'Contact',
    html`
      <h1>Contact</h1>
        <div class="contact-top">
        <div>
          <dl class="hall-details">
            ${s.street
              ? html`
                <div>
                  <dt>Township Hall</dt>
                  <dd>${s.street}${s.city ? html`<br>${s.city}` : ''}</dd>
                </div>
              `
              : ''}
            ${s.mailing
              ? html`
                <div>
                  <dt>Mailing address</dt>
                  <dd>${s.mailing}${s.city ? html`<br>${s.city}` : ''}</dd>
                </div>
              `
              : ''}
            ${s.phone
              ? html`
                <div>
                  <dt>Phone</dt>
                  <dd>${tel(s.phone)}</dd>
                </div>
              `
              : ''}
            ${s.fax
              ? html`
                <div>
                  <dt>Fax</dt>
                  <dd>${s.fax}</dd>
                </div>
              `
              : ''}
            ${s.email
              ? html`
                <div class="full">
                  <dt>Email</dt>
                  <dd>${mail(s.email)}</dd>
                </div>
              `
              : ''}
            ${s.hours
              ? html`
                <div class="full">
                  <dt>Office hours</dt>
                  <dd>${s.hours}</dd>
                </div>
              `
              : ''}
          </dl>
          ${s.map
            ? html`<a class="directions" href="${s.map}">Get directions to Township Hall</a>`
            : ''}
        </div>
        <div class="hall-view">
          ${s.photo
            ? html`<img src="${s.photo}" alt="${s.photo_alt ?? ''}">`
            : ''}
          ${s.lat && s.lng
            ? html`
              <div id="hall-map" data-lat="${s.lat}" data-lng="${s.lng}"
                data-label="${doc.title} Hall"></div>
            `
            : ''}
        </div>
      </div>
        <script>
        ;(async () => {
        const gl = document.createElement('canvas').getContext('webgl2')
        if (!gl) return
        gl.getExtension('WEBGL_lose_context')?.loseContext()
        // The compiler fingerprints scripts in static HTML. Reuse its current URL on this server-rendered page.
        const res = await fetch('hall-location')
        if (res.ok) {
          const template = document.createElement('template')
          template.innerHTML = await res.text()
          for (const data of template.content.querySelectorAll('script[type="importmap"]')) {
            const map = document.createElement('script')
            map.type = 'importmap'
            map.textContent = data.textContent
            document.head.append(map)
          }
          const entry = template.content.querySelector('#hall-map + script[src]')
          if (entry) {
            const url = new URL(entry.getAttribute('src'), document.baseURI)
            if (url.href.startsWith(document.baseURI) && url.pathname.endsWith('.js')) await import(url.href)
          }
        }
        })().catch(() => { /* Keep the photo and directions if the map is unavailable. */ })
        </script>
        ${grouped(x.officials, (o) => o.official.group).map(([group, os]) =>
          html`
            ${group ? html`<h2>${group}</h2>` : ''}
            <ul class="rows many">${os.map((o) =>
              html`<li>
      <span class="what">${o.doc?.title}${
                o.official.role ? `, ${o.official.role}` : ''
              }</span>
      ${
                o.official.phone
                  ? html`<span class="when">Phone ${
                    tel(o.official.phone)
                  }</span>`
                  : ''
              }
      ${
                o.official.cell
                  ? html`<span class="when">Cell ${tel(o.official.cell)}</span>`
                  : ''
              }
      ${
                o.official.fax
                  ? html`<span class="when">Fax ${o.official.fax}</span>`
                  : ''
              }
      ${
                o.official.email
                  ? html`<span class="when">${mail(o.official.email)}</span>`
                  : ''
              }
      ${
                o.official.address
                  ? html`<span class="when">${o.official.address}</span>`
                  : ''
              }
    </li>`
            )}</ul>
          `
        )}
    `,
  )
}

const page = (x, p) => {
  let mine = (r, comp) => eidOf(r[comp].page) == p.entity.eid
  return shell(
    x,
    p.doc?.title,
    html`<h1>${p.doc?.title}</h1>
  <div class="prose">${md(p.doc?.body)}</div>
  ${linkList(x.links.filter((l) => mine(l, 'link')))}
  ${docList(x, x.documents.filter((d) => mine(d, 'document')))}`,
  )
}

// A search snippet, its matched words marked: the store brackets them in
// \u0001 and \u0002.
const snip = (s) =>
  raw(
    esc(String(s ?? '').replace(/\s+/g, ' ').trim())
      .replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>'),
  )
const pageHref = (d, p) =>
  /^Page /.test(p.location ?? '') ? `${docHref(d)}#page=${p.page}` : docHref(d)

// One document's hits: its link, then the first matching page's words, then
// any other matching pages.
const docHit = (d, pages) => {
  let [first, ...rest] = pages
  let more = sorted(rest, (p) => p.document_page.page)
  return html`${docLink(d)}${
    first
      ? html`<span class="also"><a href="${
        pageHref(d, first.document_page)
      }">${first.document_page.location}</a>: ${
        snip(first.rank?.snip ?? first.document_page.text?.slice(0, 160))
      }</span>`
      : ''
  }${
    more.length
      ? html`<span class="also">Also ${
        more.map((p, i) =>
          html`${i ? ', ' : ''}<a href="${pageHref(d, p.document_page)}">${
            p.document_page.location.replace(/^Page/, i ? '' : 'page').trim()
          }</a>`
        )
      }</span>`
      : ''
  }`
}

export const searchResults = (x, q, hits) => {
  let byBlob = new Map(
    x.documents.filter((d) => d.document.blob).map((d) => [d.document.blob, d]),
  )
  // A document's own hit and its pages' hits become one entry, at the first.
  let docs = new Map()
  let entries = []
  for (let r of hits) {
    let d = r.document_page
      ? byBlob.get(r.document_page.blob)
      : r.document
      ? x.byEid.get(r.entity.eid) ?? r
      : null
    if (r.document_page && !d) continue
    if (!d) {
      entries.push(r)
      continue
    }
    let e = docs.get(d.entity.eid)
    if (!e) docs.set(d.entity.eid, e = { d, pages: [] }), entries.push(e)
    if (r.document_page) e.pages.push(r)
  }
  let row = (r) => {
    if (r.d) return docHit(r.d, r.pages)
    if (r.meeting) {
      return html`<a href="${meetingHref(x, r)}">${boardName(x, r)} ${
        kindOf(r)
      }, ${x.clock.day(r.meeting.starts)}</a>`
    }
    if (r.document) return docLink(r)
    if (r.page) return html`<a href="${r.page.slug}">${r.doc?.title}</a>`
    if (r.link) return html`<a href="${r.web?.url ?? '#'}">${r.doc?.title}</a>`
    if (r.official) {
      return html`<a href="contact">${r.doc?.title}${
        r.official.role ? `, ${r.official.role}` : ''
      }</a>`
    }
    if (r.posting) return html`<a href="notices">${r.doc?.title}</a>`
    if (r.event) return html`<a href="calendar">${r.doc?.title}</a>`
    if (r.board) {
      return html`<a href="meetings?board=${r.board.short}">${r.doc?.title}</a>`
    }
    return null
  }
  let rows = q ? entries.map(row).filter(Boolean) : []
  return shell(
    x,
    q ? `Search results for ${q}` : 'Search',
    html`
      <h1>Search</h1>
        <form class="find" role="search" aria-label="Refine results" action="search"
        method="get" style="max-width:30rem">
        <label for="again">Search this site</label>
        <input id="again" type="search" name="q" value="${q}"
          placeholder="Search this site" autocomplete="off">
        <button type="submit">Search</button>
      </form>
        ${q
          ? html`<h2 aria-live="polite">${rows.length} ${
            rows.length == 1 ? 'result' : 'results'
          } for “${q}”</h2>
    ${
            rows.length
              ? html`<ul class="rows">${
                rows.map((r) => html`<li>${r}</li>`)
              }</ul>`
              : html`<p>Try a shorter word, or look through <a href="documents">all documents</a>.</p>`
          }`
          : ''}
    `,
  )
}

const page200 = (body) => ({
  status: 200,
  type: 'text/html; charset=utf-8',
  body,
})

// One request's answer, or null for a path the site doesn't draw.
export const route = (x, query) => {
  let { path } = x
  let moved = x.moved.find((m) => m.moved.from?.replace(/^\//, '') == path)
  if (moved) {
    return {
      status: 301,
      location: x.base + (moved.moved.to ?? '').replace(/^\//, ''),
    }
  }
  if (path == '') return page200(home(x))
  if (path == 'notices') return page200(notices(x))
  if (path == 'meetings') return page200(meetings(x, query))
  if (path == 'calendar') return page200(calendar(x, query))
  if (path == 'calendar.ics') {
    return { status: 200, type: 'text/calendar; charset=utf-8', body: ics(x) }
  }
  if (path == 'documents') return page200(documents(x, query))
  if (path == 'contact') return page200(contact(x))
  if (path.startsWith('meetings/')) {
    let m = x.meetings.find((m) => `meetings/${meetingSlug(x, m)}` == path)
    return m ? page200(meeting(x, m)) : null
  }
  let p = x.pages.find((p) => p.page.slug == path)
  return p ? page200(page(x, p)) : null
}
