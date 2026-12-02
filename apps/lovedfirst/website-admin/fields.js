import {
  actionError as actionNotice,
  clearError as clearActionError,
  pageError as pageNotice,
} from './api/_client-error.js'

export let el = (tag, { text, cls, ...props } = {}, ...kids) => {
  let node = Object.assign(document.createElement(tag), props)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  node.append(...kids)
  return node
}

export let button = (text, onclick, primary = false) =>
  el('button', {
    type: 'button',
    cls: primary ? 'Button Button_Primary' : 'Button',
    text,
    onclick,
  })

export let field = (
  text,
  name,
  initial = '',
  { options, area, ...props } = {},
) => {
  let control = el(
    options ? 'select' : area ? 'textarea' : 'input',
    {
      name,
      cls: area ? 'Field Field_Area' : 'Field',
      ...props,
    },
    ...(options ?? []).map((option) =>
      el('option', { text: option, value: option })
    ),
  )
  if (control.type !== 'file') control.value = initial
  return el('label', { cls: 'Editor_Field' }, text, control)
}

export let https = (address) => {
  try {
    let url = new URL(address)
    return url.protocol === 'https:' ? url.href : ''
  } catch {
    return ''
  }
}

export let values = (form) =>
  Object.fromEntries([...new FormData(form)].map(([key, value]) => [
    key,
    typeof value === 'string' ? value.trim() : value,
  ]))

/** Feedback from a check the person can correct. */
export class InputError extends Error {}

let words = (error, fallback) => {
  if (error instanceof InputError) return error.message
  globalThis.reportError?.(error)
  return fallback
}

export { clearActionError }

export let pageError = (status, error, fallback) =>
  pageNotice(status, words(error, fallback))

export let actionError = (action, error, fallback) =>
  actionNotice(action, words(error, fallback))

export let runAction = (work, fallback) => async ({ currentTarget }) => {
  clearActionError(currentTarget)
  currentTarget.disabled = true
  try {
    await work()
  } catch (error) {
    actionError(currentTarget, error, fallback)
  } finally {
    currentTarget.disabled = false
  }
}

export let editor = (title, fields, action, save, preview) => {
  let dialog = document.querySelector('#editor')
  let status = el('p', { cls: 'Status' })
  status.setAttribute('role', 'status')
  let submit = el('button', {
    type: 'submit',
    text: action,
    cls: 'Button Button_Primary',
  })
  let form = el(
    'form',
    { cls: 'Editor_Form' },
    ...fields,
    el('div', { cls: 'Editor_Actions' }, submit, status),
  )
  form.onsubmit = async (event) => {
    event.preventDefault()
    clearActionError(submit)
    submit.disabled = true
    try {
      await save(values(form), status)
      dialog.close()
    } catch (error) {
      status.textContent = ''
      actionError(submit, error, 'The changes could not be saved. Try again.')
    } finally {
      submit.disabled = false
    }
  }
  document.querySelector('#editor-title').textContent = title
  document.querySelector('#editor-body').replaceChildren(
    ...(preview ? [preview] : []),
    form,
  )
  dialog.showModal()
}

export let patch = (eid, component, fields) => ({
  entity: { eid },
  [component]: fields,
})
