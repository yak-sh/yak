// The office: where the church's owners and editors set its details and page
// words, add events and banners, read sign-ups and add new sermons.
import { apply, me, readOnce, subscribe, upload } from './api/client.js'
import { answered, eventRow, repeats, repeatWords, syncEvery } from './lib.js'

let $ = (s) => document.querySelector(s)
let esc = (s = '') =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  )
let browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone
let church = { entity: { eid: '' }, church: {} }
let zone = () => church.church.zone || browserZone

let who = await me()
if (who.role != 'owner' && who.role != 'editor') {
  $('#who').innerHTML = who.signIn
    ? `This page is for the church’s office. <a href="${
      esc(who.signIn)
    }">Sign in</a> to use it.`
    : 'This page is for the church’s owners and editors.'
} else {
  $('#who').textContent = `Signed in as ${who.name ?? 'an editor'}.`
  $('#desk').hidden = false
  start()
}

function start() {
  // Every zone the browser knows, with its own first among them even where
  // the list leaves it out (UTC, in some browsers).
  let zones = [
    ...new Set([browserZone, ...Intl.supportedValuesOf?.('timeZone') ?? []]),
  ]
  $('#church [name=zone]').innerHTML = zones
    .map((z) => `<option>${esc(z)}</option>`).join('')

  subscribe('.church', ([row]) => {
    if (!row) return
    church = row
    for (let input of $('#church').elements) {
      if (!input.name || input.type == 'file') continue
      input.value = row.church[input.name] ??
        (input.name == 'zone' ? browserZone : '')
    }
  })

  $('#church').onsubmit = async (e) => {
    e.preventDefault()
    let form = e.target, said = form.querySelector('.saved')
    said.textContent = 'Saving…'
    let next = {}
    for (let input of form.elements) {
      if (!input.name || input.type == 'file') continue
      next[input.name] = input.value.trim() || null
    }
    let file = form.photo.files[0]
    if (file) next.photo = (await upload(file)).eid
    let writes = [{ entity: { eid: church.entity.eid }, church: next }]
    if (next.youtube) writes.push(...await schedule(next.zone))
    writes.push(...await notifyOffice(next.email))
    await apply(writes)
    form.photo.value = ''
    said.textContent = 'Saved.'
  }

  pages()
  events()
  banners()
  signups()
  $('#sync').onclick = sync
}

// The weekly sermon sync's schedule, made once and kept in church time.
async function schedule(zone) {
  let [tool] = await readOnce('.tool.name=sync_sermons')
  if (!tool) return []
  let every = syncEvery(zone)
  let [have] = (await readOnce('.wake&.call')).filter((r) =>
    r.call.to == tool.entity.eid
  )
  if (have?.wake.every == every) return []
  return [{
    entity: { eid: have?.entity.eid ?? '$sync' },
    doc: { title: 'Weekly sermon sync' },
    call: { to: tool.entity.eid, args: {} },
    wake: { every },
  }]
}

// Every form tells the office's address of each sign-up.
async function notifyOffice(address) {
  let forms = await readOnce('.form')
  if (!address) {
    return forms.filter((f) => f.form.notify?.length)
      .map((f) => ({ entity: { eid: f.entity.eid }, form: { notify: null } }))
  }
  // The office is one entity, named `office`: writing the name again finds it.
  let saved = await apply({
    entity: { eid: '$office' },
    alias: { name: 'office' },
    doc: { title: 'Church office' },
    email: { address },
  })
  let eid = saved.aliases.$office
  return forms.map((f) => ({
    entity: { eid: f.entity.eid },
    form: { notify: [eid] },
  }))
}

function pages() {
  let NAMES = {
    welcome: 'Home page welcome',
    about: 'About us',
    visit: 'Plan a visit: what to expect',
  }
  subscribe('.site_page&?doc', (rows) => {
    let box = $('#pages')
    if (box.contains(document.activeElement)) return
    box.innerHTML = rows
      .sort((a, b) =>
        Object.keys(NAMES).indexOf(a.site_page.name) -
        Object.keys(NAMES).indexOf(b.site_page.name)
      )
      .map((r) => `
      <form class="sheet" data-eid="${esc(r.entity.eid)}">
        <h3>${esc(NAMES[r.site_page.name] ?? r.site_page.name)}</h3>
        <label>Heading <input name="title" value="${esc(r.doc?.title)}"></label>
        <label>Words <textarea name="body" rows="8">${
        esc(r.doc?.body)
      }</textarea></label>
        <p><button class="button">Save</button> <span class="saved quiet" role="status"></span></p>
      </form>`).join('')
    for (let form of box.querySelectorAll('form')) {
      form.onsubmit = async (e) => {
        e.preventDefault()
        await apply({
          entity: { eid: form.dataset.eid },
          doc: {
            title: form.title.value.trim(),
            body: form.body.value.trim() || null,
          },
        })
        form.querySelector('.saved').textContent = 'Saved.'
        form.querySelector('textarea').blur()
      }
    }
  })
}

function events() {
  let form = $('#event')
  let fill = () => {
    let date = form.date.value || new Date().toLocaleDateString('en-CA')
    form.rule.innerHTML = repeats(date)
      .map((r) => `<option value="${r.rule}">${esc(r.words)}</option>`).join('')
  }
  form.date.onchange = fill
  fill()
  form.onsubmit = async (e) => {
    e.preventDefault()
    let v = Object.fromEntries(new FormData(form))
    await apply(eventRow(v, zone()))
    form.reset()
    fill()
  }
  subscribe('.event&?doc', (rows) => {
    let box = $('#events')
    rows = rows.filter((r) => !r.cancelled).sort((a, b) =>
      a.event.starts.localeCompare(b.event.starts)
    )
    box.innerHTML = rows.length
      ? `<ul class="links">${
        rows.map((r) => {
          let date = r.event.starts.slice(0, 10),
            time = r.event.starts.slice(11, 16)
          return `<li><div class="line"><span><strong>${
            esc(r.doc?.title)
          }</strong>
          <span>${esc(repeatWords(r.event.repeats, date))}, from ${esc(date)}${
            time ? ` at ${esc(time)}` : ''
          }${r.event.place ? ` · ${esc(r.event.place)}` : ''}</span></span>
          <button class="button ghost" data-drop="${
            esc(r.entity.eid)
          }">Remove</button></div></li>`
        }).join('')
      }</ul>`
      : '<p class="quiet">No events yet.</p>'
    drops(box)
  })
}

function banners() {
  let form = $('#banner')
  form.onsubmit = async (e) => {
    e.preventDefault()
    let v = Object.fromEntries(new FormData(form))
    await apply({
      doc: { title: v.title.trim() },
      banner: {
        starts: v.starts,
        ends: v.ends,
        ...(v.link ? { link: v.link } : {}),
      },
    })
    form.reset()
  }
  subscribe('.banner&?doc', (rows) => {
    let box = $('#banners')
    box.innerHTML = rows.length
      ? `<ul class="links">${
        rows.map((r) =>
          `<li><div class="line"><span><strong>${esc(r.doc?.title)}</strong>
        <span>${esc(r.banner.starts ?? '')} to ${
            esc(r.banner.ends ?? '')
          }</span></span>
        <button class="button ghost" data-drop="${
            esc(r.entity.eid)
          }">Remove</button></div></li>`
        ).join('')
      }</ul>`
      : ''
    drops(box)
  })
}

function drops(box) {
  for (let b of box.querySelectorAll('[data-drop]')) {
    b.onclick = () => apply({ entity: { eid: b.dataset.drop }, tombstone: {} })
  }
}

function signups() {
  let forms = [], questions = []
  let draw = (rows) => {
    let box = $('#registrations')
    rows = [...rows].sort((a, b) =>
      (b.registration.at ?? '').localeCompare(a.registration.at ?? '')
    )
    box.innerHTML = rows.length
      ? rows.map((r) => {
        let form = forms.find((f) => f.entity.eid == r.registration.form)
        let when = r.registration.at
          ? new Date(r.registration.at).toLocaleString()
          : ''
        return `<article class="signup-row"><h3>${
          esc(form?.doc?.title ?? 'Sign-up')
        }</h3>
          <p class="quiet">${esc(when)}</p><dl>${
          answered(r, questions).map((a) =>
            `<dt>${esc(a.label)}</dt><dd>${esc(a.answer)}</dd>`
          ).join('')
        }</dl></article>`
      }).join('')
      : '<p class="quiet">No sign-ups yet.</p>'
  }
  Promise.all([readOnce('.form&?doc'), readOnce('.question')]).then(
    ([f, q]) => {
      forms = f
      questions = q
      subscribe('.registration&.completed', draw)
    },
  )
}

async function sync() {
  let said = $('#synced')
  said.textContent = 'Reading the channel…'
  let res = await fetch(new URL('sync-sermons', document.baseURI), {
    method: 'POST',
  })
  let got = await res.json().catch(() => ({}))
  said.textContent = !res.ok
    ? got.error ?? `That didn’t work (${res.status}).`
    : got.added?.length
    ? `Added ${got.added.join('; ')}.`
    : 'No new sermons.'
}
