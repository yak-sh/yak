import { modalHead } from '@yaks/ui/modal-head'

// The optional language switch and translation suggestion on an app page.
export let copyControls = (win, at, api) => {
  let { document } = win
  let dialogs = () => {
    let dialog = document.createElement('dialog')
    let title = document.createElement('h2')
    title.textContent = 'Suggest a better translation'
    dialog.setAttribute('aria-label', title.textContent)
    let header = modalHead(title, () => dialog.close())
    let form = document.createElement('form')
    let label = document.createElement('label')
    let input = document.createElement('textarea')
    let send = document.createElement('button')
    let status = document.createElement('p')
    label.append(
      'Translation',
      document.createElement('br'),
      input,
    )
    input.required = true
    input.maxLength = 1000
    input.rows = 3
    send.textContent = 'Send'
    status.setAttribute('role', 'status')
    form.append(label, status, send)
    dialog.append(header, form)
    document.body.append(dialog)
    dialog.addEventListener('close', () => dialog.remove())
    return { dialog, form, input, send, status }
  }
  document.addEventListener('click', (event) => {
    let root = document.documentElement
    let link = event.target.closest?.('[data-yak-language]')
    if (
      link && !event.defaultPrevented && event.button == 0 &&
      !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    ) {
      try {
        document.cookie = `yak-copy-${
          encodeURIComponent(at.pathname)
        }=${link.dataset.yakLanguage}; Path=${at.pathname}; Max-Age=31536000; SameSite=Lax`
      } catch { /* the link still opens the language */ }
      return
    }
    let trigger = event.target.closest?.('[data-copy-suggest]')
    if (
      event.defaultPrevented || !trigger ||
      !root.hasAttribute('data-yak-copy-suggest')
    ) return
    event.preventDefault()
    let { dialog, form, input, send, status } = dialogs()
    let draft =
      `copy-suggestion:${at.pathname}:${root.lang}:${trigger.dataset.copySuggest}`
    try {
      input.value = win.sessionStorage.getItem(draft) ?? ''
    } catch { /* no session storage */ }
    input.addEventListener('input', () => {
      try {
        win.sessionStorage.setItem(draft, input.value)
      } catch { /* no session storage */ }
    })
    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      if (send.disabled) return
      send.disabled = true
      status.textContent = 'Sending…'
      try {
        let res = await win.fetch(
          new URL('api/copy/suggest', api),
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              locale: root.lang,
              key: trigger.dataset.copySuggest,
              note: input.value,
              version: Number(root.dataset.yakCopyVersion),
            }),
          },
        )
        let reply = await res.json()
        if (!res.ok) {
          throw new Error(reply?.error?.message ?? `It answered ${res.status}.`)
        }
        try {
          win.sessionStorage.removeItem(draft)
        } catch { /* no session storage */ }
        let done = document.createElement('button')
        done.type = 'button'
        done.textContent = 'Done'
        done.addEventListener('click', () => dialog.close())
        form.replaceChildren('Thank you for the suggestion. ', done)
        done.focus()
      } catch (error) {
        status.textContent = error.message
        send.disabled = false
      }
    })
    dialog.showModal()
    input.focus()
  })
}
