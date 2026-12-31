import { greeting } from './rsvp.js'
import { request } from './rsvp-client.js'

const content = document.querySelector('#rsvp-content')
const status = document.querySelector('#rsvp-status')
const lookup = content.innerHTML
let dirty = false
let saving = false
let generation = 0
let currentRows = []
let snapshot = ''
let pendingRows = null
let opened = false

function say(message, error = false) {
  status.textContent = message
  status.className = error ? 'error' : 'hint'
}

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag)
  node.textContent = text
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value)
  }
  return node
}

function showLookup() {
  generation++
  opened = false
  dirty = false
  pendingRows = null
  content.innerHTML = lookup
  const form = content.querySelector('#lookup-form')
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const email = new FormData(form).get('email').trim().toLowerCase()
    await askLink(email)
  })
}

function showGuests(rows) {
  currentRows = rows
  snapshot = JSON.stringify(rows)
  pendingRows = null
  dirty = false
  const heading = element('h3', `Dearest ${greeting(rows)},`)
  const form = element('form', '', { id: 'reply-form', class: 'col' })
  const fields = rows.map((row, index) => {
    const fieldset = document.querySelector('#guest-fields').content
      .firstElementChild.cloneNode(true)
    fieldset.setAttribute(
      'aria-label',
      `${row.guest.first_name} ${row.guest.last_name || ''}`.trim(),
    )
    for (const name of ['first_name', 'last_name']) {
      fieldset.querySelector(`[name=${name}]`).value = row.guest[name] || ''
    }
    for (const radio of fieldset.querySelectorAll('[name=attending]')) {
      radio.checked = row.rsvp?.attending === (radio.value === 'true')
      radio.name = `attending-${index}`
    }
    fieldset.querySelector('[name=dietary_restrictions]').value =
      row.rsvp?.dietary || ''
    const meal = fieldset.querySelector('[name=kids_meal]')
    meal.value = row.rsvp?.kids_meal || meal.options[0].value
    fieldset.querySelector('.child-meal').hidden = !row.guest.child
    meal.disabled = !row.guest.child
    form.append(fieldset)
    return fieldset
  })
  const save = element('button', 'Save', { type: 'submit' })
  const back = element('button', 'Back to invitation lookup', {
    type: 'button',
    class: 'text-button',
  })
  back.addEventListener('click', async () => {
    if (dirty && !confirm('Leave without saving your changes?')) return
    try {
      const { passes } = await request('DELETE')
      await Promise.all(passes.map(async (pass) => {
        const left = await fetch(
          new URL('api/pass/' + pass, document.baseURI),
          {
            method: 'DELETE',
          },
        )
        if (!left.ok) throw new Error('Please try again.')
      }))
      say('')
      showLookup()
    } catch (error) {
      say(error.message, true)
    }
  })
  form.append(save)
  content.replaceChildren(
    heading,
    element('p', 'You are invited to the wedding of Jeff and Molly!'),
    element('p', 'Please RSVP by June 1st.'),
    form,
    back,
  )
  const changed = () => {
    dirty = true
  }
  form.addEventListener('input', changed)
  form.addEventListener('change', changed)
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (saving || !form.reportValidity()) return
    say('')
    const data = fields.map((fieldset) => {
      const values = new FormData()
      for (
        const name of [
          'first_name',
          'last_name',
          'dietary_restrictions',
          'kids_meal',
        ]
      ) {
        values.set(name, fieldset.querySelector(`[name=${name}]`).value)
      }
      const checked = fieldset.querySelector('input[type=radio]:checked')
      if (checked) values.set('attending', checked.value)
      return values
    })
    saving = true
    save.disabled = true
    back.disabled = true
    fields.forEach((fieldset) => {
      fieldset.disabled = true
    })
    save.textContent = 'Saving…'
    try {
      const rows = await request('PUT', {
        guests: data.map((form, index) => ({
          ...Object.fromEntries(form),
          eid: currentRows[index].entity.eid,
        })),
      })
      showGuests(rows)
      say('Your reply has been saved.')
    } catch (error) {
      say(`Your reply could not be saved. ${error.message}`, true)
    } finally {
      saving = false
      save.disabled = false
      back.disabled = false
      fields.forEach((fieldset) => {
        fieldset.disabled = false
      })
      save.textContent = 'Save'
    }
  })
}

function refresh(rows) {
  if (JSON.stringify(rows) === snapshot) return
  if (saving) return
  if (dirty) {
    pendingRows = rows
    say('This invitation changed elsewhere. Your edits are still here. ')
    const reload = element('button', 'Load saved replies', {
      type: 'button',
      class: 'text-button',
    })
    reload.addEventListener('click', () => {
      if (!confirm('Replace your unsaved edits with the saved replies?')) {
        return
      }
      showGuests(pendingRows)
      say('Saved replies loaded.')
    })
    status.append(reload)
    return
  }
  showGuests(rows)
}

const asked =
  'If that address is on our guest list, your invitation link is on its way to it. ' +
  'It can take a few minutes, and we send at most three a day to one address.'

async function askLink(email) {
  say('Asking for your link…')
  for (const button of content.querySelectorAll('button')) {
    button.disabled = true
  }
  try {
    await request('POST', { email })
    say(asked)
  } catch (error) {
    say(error.message, true)
  } finally {
    for (const button of content.querySelectorAll('button')) {
      button.disabled = false
    }
  }
}

addEventListener('beforeunload', (event) => {
  if (!dirty) return
  event.preventDefault()
  event.returnValue = ''
})
async function reload() {
  if (!opened || saving) return
  const turn = generation
  try {
    const rows = await request()
    if (turn === generation) refresh(rows)
  } catch (error) {
    say(`The latest replies could not load. ${error.message}`, true)
  }
}

addEventListener('pageshow', (event) => {
  if (event.persisted) reload()
})
addEventListener('focus', reload)

async function start() {
  showLookup()
  const turn = generation
  try {
    const rows = await request()
    if (turn !== generation) return
    opened = true
    showGuests(rows)
  } catch (error) {
    if (error.status !== 403) say(error.message, true)
    else if (new URLSearchParams(location.search).has('asked')) say(asked)
  }
}

start()
