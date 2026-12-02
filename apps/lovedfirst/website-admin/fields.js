import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { ErrorNotice, Float } from '@yaks/ui/parts'
import icon from '@yaks/ui/Icon.css' with { type: 'text' }
import overlay from '@yaks/ui/Overlay.css' with { type: 'text' }
import errorNotice from '@yaks/ui/ErrorNotice.css' with { type: 'text' }

let errorStyles = () => {
  if (document.head.querySelector('[data-error-styles]')) return
  let style = document.createElement('style')
  style.dataset.errorStyles = ''
  style.textContent = [icon, overlay, errorNotice].join('\n')
  document.head.append(style)
}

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

let banners = new WeakMap()

export let pageError = (status, error, fallback) => {
  errorStyles()
  status.textContent = ''
  let host = banners.get(status)
  if (!host) {
    let mount = el('div')
    status.after(mount)
    host = createRoot(mount)
    banners.set(status, host)
  }
  host.render(h(ErrorNotice, null, words(error, fallback)))
}

let floating = new WeakMap()

export let clearActionError = (action) => floating.get(action)?.()

export let actionError = (action, error, fallback) => {
  clearActionError(action)
  if (!action.isConnected) return
  errorStyles()
  let host = el('div')
  host.style.display = 'contents'
  let root = createRoot(host)
  let message = words(error, fallback)
  let dismiss = () => {
    root.unmount()
    host.remove()
    floating.delete(action)
    document.removeEventListener('scroll', dismiss, true)
    globalThis.removeEventListener('hashchange', dismiss)
    action.closest('dialog')?.removeEventListener('close', dismiss)
  }
  floating.set(action, dismiss)
  document.addEventListener('scroll', dismiss, true)
  globalThis.addEventListener('hashchange', dismiss)
  action.closest('dialog')?.addEventListener('close', dismiss)
  action.after(host)
  root.render(
    h(
      Float,
      { anchor: { current: action }, side: 'above' },
      h(ErrorNotice, { mod: 'float', onDismiss: dismiss }, message),
    ),
  )
}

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
