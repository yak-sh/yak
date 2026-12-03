import { drawButton } from '@yaks/ui/parts'

let personFields = {
  name: [['first', 'Given names', 'required'], ['last', 'Surname']],
  born: [['born', 'Birth date']],
  birthplace: [['birthplace', 'Birthplace']],
  died: [['died', 'Death date']],
  maiden: [['maiden', 'Birth surname']],
  known_as: [['known_as', 'Other names']],
  body: [['body', 'Biography', 'textarea']],
}

let eventFields = {
  kind: [['kind', 'Event name', 'required']],
  date: [['date', 'Event date']],
  place: [['place', 'Event place']],
}

export let fieldSpec = (p, events, key, id) => {
  let row = id
    ? events.find((event) => event.eid === id && event.subject === p?.eid)
    : p
  let fields = Object.hasOwn(id ? eventFields : personFields, key)
    ? (id ? eventFields : personFields)[key]
    : null
  if (!fields || !row) return null
  let component = id
    ? 'genealogy_event'
    : key === 'body'
    ? 'doc'
    : 'ancestor_person'
  return {
    eid: row.eid,
    row: key === 'body' && !id ? row.doc : row,
    fields,
    component,
  }
}

export let fieldPatch = async (
  { eid, row, fields, component },
  values,
  was,
) => {
  let changed = fields.filter(([key]) => (row[key] ?? '') !== values[key])
  if (!changed.length) return null
  let pairs = changed.map(([key]) => [key, values[key]])
  let titleFields = Object.hasOwn(values, 'first')
    ? ['first', 'last']
    : Object.hasOwn(values, 'kind') || Object.hasOwn(values, 'date')
    ? ['kind', 'date']
    : []
  let guarded = new Set([...pairs.map(([key]) => key), ...titleFields])
  let before = await Promise.all([...guarded].map(async (key) => [
    key,
    row[key] == null ? null : await was(row[key]),
  ]))
  let patch = {
    entity: { eid },
    [component]: Object.fromEntries(pairs),
    $was: { [component]: Object.fromEntries(before) },
  }
  if (component === 'ancestor_person') {
    if (Object.hasOwn(patch.ancestor_person, 'died') && values.died) {
      patch.ancestor_person.deceased = true
    }
    if (Object.hasOwn(values, 'first')) {
      patch.doc = {
        title: [values.first, values.last].filter(Boolean).join(' '),
      }
    }
  }
  if (
    component === 'genealogy_event' &&
    (Object.hasOwn(values, 'kind') || Object.hasOwn(values, 'date'))
  ) {
    patch.doc = {
      title: [values.kind ?? row.kind, values.date ?? row.date].filter(Boolean)
        .join(' '),
    }
  }
  return patch
}

let field = (doc, [key, title, type], value) => {
  let label = doc.createElement('label')
  label.className = 'ProfileEditor_Label'
  label.textContent = title
  let input = doc.createElement(type === 'textarea' ? 'textarea' : 'input')
  input.className = 'ProfileEditor_Input'
  input.name = key
  input.value = value ?? ''
  input.required = type === 'required'
  label.append(input)
  return { label, input, key, title, type }
}

let control = (doc, title, type) =>
  drawButton(
    (tag, props, text) => {
      let button = doc.createElement(tag)
      button.type = props.type
      button.className = props.class
      button.textContent = text
      return button
    },
    { type, mod: type === 'submit' ? 'go' : undefined },
    title,
  )

export let bindPersonFields = (root, { read, save, redraw, report }) => {
  let doc = root.ownerDocument
  let current
  let close = ({ form, button }) => {
    current = null
    form.remove()
    button.hidden = false
  }

  let open = (button, spec) => {
    if (current) {
      current.first.focus()
      return
    }
    let form = doc.createElement('form')
    form.className = 'ProfileEditor'
    let inputs = spec.fields.map((item) => field(doc, item, spec.row[item[0]]))
    form.append(...inputs.map(({ label }) => label))
    let actions = doc.createElement('div')
    actions.className = 'ProfileEditor_Actions'
    let submit = control(doc, 'Save', 'submit')
    let cancel = control(doc, 'Cancel', 'button')
    actions.append(submit, cancel)
    let error = doc.createElement('p')
    error.className = 'ProfileEditor_Error'
    error.setAttribute('role', 'alert')
    form.append(actions, error)
    button.hidden = true
    button.closest('.Profile_Fact').append(form)
    let session = current = { form, button, first: inputs[0].input }
    let cancelEdit = () => {
      if (submit.disabled) return
      close(session)
      redraw(button.dataset.profileField, button.dataset.profileEvent)
    }
    cancel.onclick = cancelEdit
    form.onkeydown = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      cancelEdit()
    }
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (submit.disabled) return
      let values = Object.fromEntries(inputs.map(({ key, type, input }) => [
        key,
        type === 'textarea' ? input.value : input.value.trim(),
      ]))
      let missing = inputs.find(({ key, type }) =>
        type === 'required' && !values[key]
      )
      if (missing) {
        error.textContent = 'Enter ' + missing.title.toLowerCase() + '.'
        missing.input.focus()
        return
      }
      submit.disabled = cancel.disabled = true
      submit.textContent = 'Saving…'
      for (let { input } of inputs) input.readOnly = true
      error.textContent = ''
      try {
        await save(spec, values)
        if (current === session) {
          close(session)
          redraw(button.dataset.profileField, button.dataset.profileEvent)
        }
      } catch (failure) {
        if (failure.status == null && failure.outcome !== 'refused') {
          globalThis.reportError?.(failure)
        }
        let message = failure.message || String(failure)
        if (current === session) error.textContent = message
        else report(message)
      } finally {
        submit.disabled = cancel.disabled = false
        submit.textContent = 'Save'
        for (let { input } of inputs) input.readOnly = false
      }
    }
    session.first.focus()
  }

  root.addEventListener('click', (e) => {
    let button = e.target.closest('[data-profile-field]')
    if (!button) return
    let spec = read(button.dataset.profileField, button.dataset.profileEvent)
    if (spec) open(button, spec)
  })

  return {
    editing: () => !!current,
    clear: () => {
      if (current) close(current)
    },
  }
}
