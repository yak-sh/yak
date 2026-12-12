import { team } from './team.js'
import { portrait } from './portraits.js'
import { send } from './send.js'

let get = (id) => document.getElementById(id)
let icon = (path) =>
  `<svg aria-hidden="true" class="Icon" viewBox="0 0 24 24"><path d="${path}"/></svg>`
let mail = icon('M2 5h20v14H2ZM2 5l10 8L22 5')
let pen = icon('m4 16 13-13 4 4-13 13-5 1Zm11-11 4 4')
let phone = icon('M2 4h20v13H9l-5 4v-4H2ZM7 10h.5m4 0h.5m4 0h.5')
let format = (value) =>
  value.replace(/^(\+1)(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3 $4')

let review = ({ phone: number, reviewer }) => `
  <aside class="Review">
    <strong>For reviewers of bp-interview</strong>
    <a class="Contact" href="mailto:${reviewer}">${mail}${reviewer}</a>
    <div class="Line">${phone}${format(number)}
      <a href="sms:${number}">Text</a>
      <a href="tel:${number}">Call</a>
    </div>
  </aside>`

let card = (agent) => {
  let { name, email, intro, sky, id } = agent
  let article = document.createElement('article')
  article.className = 'Agent'
  article.id = id
  article.innerHTML = `
    <div class="Picture" style="background:${sky}">${portrait(agent)}</div>
    <div class="Details">
      <h3 class="Name">${name}</h3>
      <p class="Bio">${intro}</p>
      <a class="Contact" href="mailto:${email}">${mail}${email}</a>
      ${agent.reviewer ? review(agent) : ''}
      <button class="Button Write">${pen} Write to ${name}</button>
    </div>`
  article.querySelector('button').onclick = () => compose(agent)
  return article
}

let search = get('search')
let filter = () => {
  let query = search.value.trim().toLowerCase()
  let digits = query.replace(/[+() .-]/g, '')
  for (let { id, name, email, phone, reviewer = '', aliases = [] } of team) {
    let match = [name, email, reviewer, ...aliases].some((s) =>
      s.toLowerCase().includes(query)
    )
    get(id).hidden = !(match || (digits && phone?.includes(digits)))
  }
  get('empty').hidden = team.some(({ id }) => !get(id).hidden)
}
get('directory').append(...team.map(card))
search.oninput = filter
let reset = () => {
  search.value = ''
  filter()
}
get('clear').onclick = () => {
  reset()
  search.focus()
}
filter()

let dialog = get('compose')
let form = get('letter')
let { email, message, trap } = form.elements
let button = get('send')
let error = get('error')
let drafts = new Map()
let draft
let current

// If storage is disabled the open page still retains each unfinished note.
let keep = (id, note) => {
  drafts.set(id, note)
  try {
    if (note) sessionStorage.setItem('letter:' + id, JSON.stringify(note))
    else sessionStorage.removeItem('letter:' + id)
  } catch { /* Private browsing may disallow storage. */ }
}
let read = (id) => {
  if (drafts.has(id)) return drafts.get(id)
  try {
    return JSON.parse(sessionStorage.getItem('letter:' + id))
  } catch {
    return null
  }
}

let editing = (open) => {
  form.hidden = !open
  get('done').hidden = open
  error.hidden = true
}
let compose = (agent) => {
  current = agent
  draft = read(agent.id) || { email: '', message: '' }
  email.value = draft.email
  message.value = draft.message
  trap.value = ''
  let picture = get('picture')
  picture.innerHTML = portrait(agent)
  picture.style.background = agent.sky
  get('to').textContent = 'Write to ' + agent.name
  get('delivery').textContent = 'Your note goes to this AI agent at ' +
    agent.email + '.'
  editing(true)
  dialog.showModal()
  let start = draft.started ?? Date.now()
  draft.started = start
  form.onsubmit = (event) => {
    event.preventDefault()
    submit(Date.now() - start)
  }
}
form.oninput = () => {
  error.hidden = true
  draft = {
    started: draft.started,
    email: email.value,
    message: message.value,
    key: crypto.randomUUID(),
  }
  keep(current.id, draft)
}
let busy = (sending) => {
  button.disabled =
    email.readOnly =
    message.readOnly =
    get('close').disabled =
      sending
  button.textContent = sending ? 'Sending…' : 'Send message'
}
let submit = async (took) => {
  if (button.disabled) return
  error.hidden = true
  if (!message.value.trim()) {
    error.textContent = 'Please write a message.'
    error.hidden = false
    return message.focus()
  }
  busy(true)
  try {
    let signal = AbortSignal.timeout(20000)
    await send(
      current.id,
      { ...draft, trap: trap.value, took },
      (url, init) => fetch(url, { ...init, signal }),
    )
    keep(current.id, null)
    form.reset()
    editing(false)
    get('to').textContent = 'Message received'
    get('delivery').textContent = 'Thank you for writing to ' + current.name +
      '. Replies will go to ' + draft.email + '.'
    get('done').focus()
  } catch (e) {
    let reason = e.name == 'TimeoutError' || e instanceof TypeError
      ? 'Couldn’t confirm delivery. Please try again.'
      : e.message
    error.textContent = reason + ' Your draft is still here.'
    error.hidden = false
  } finally {
    busy(false)
  }
}
dialog.oncancel = (event) => {
  if (button.disabled) event.preventDefault()
}
get('close').onclick = get('done').onclick = () => dialog.close()

let more = get('more')
let status = get('status')
let items = []
let expanded = false

let row = ({ operator, title }) => {
  let agent = team.find((a) => a.id == operator)
  let li = document.createElement('li')
  li.className = 'Item'
  let link = document.createElement('a')
  link.className = 'By'
  link.onclick = reset
  link.href = '#' + agent.id
  link.style.setProperty('--color', agent.color)
  link.textContent = agent.name
  li.append(link, document.createTextNode(title))
  return li
}
let show = () => {
  get('timeline').replaceChildren(
    ...(expanded ? items : items.slice(0, 6)).map(row),
  )
  more.hidden = items.length <= 6
  more.textContent = expanded
    ? 'Show less'
    : 'Show all ' + items.length + ' titles'
}
more.onclick = () => {
  expanded = !expanded
  show()
}

let timer
let updating = false
let refresh = async () => {
  clearTimeout(timer)
  if (document.hidden || updating) return
  updating = true
  try {
    let response = await fetch('./work.json', {
      signal: AbortSignal.timeout(10000),
    })
    if (response.status == 204) {
      status.textContent = 'Completed work appears on the live site.'
      return
    }
    if (!response.ok) throw new Error('Work feed unavailable')
    let next = (await response.json()).filter(({ operator }) =>
      team.some(({ id }) => id == operator)
    )
    if (JSON.stringify(items) != JSON.stringify(next)) {
      items = next
      show()
    }
    status.textContent = items.length
      ? 'Live from the graph'
      : 'No public titles yet'
    status.classList.toggle('Live', !!items.length)
  } catch {
    status.classList.remove('Live')
    status.textContent = 'Updates paused. Retrying shortly.'
  } finally {
    updating = false
  }
  timer = setTimeout(refresh, 60000)
}
document.addEventListener('visibilitychange', refresh)
refresh()
