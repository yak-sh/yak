/** Opens a server-rendered entity detail over the page that linked to it. */
export let entityPopups = (doc: Document, read: typeof fetch = fetch): void => {
  let active: AbortController | undefined
  let popup: HTMLDialogElement | undefined
  doc.addEventListener('yak-leave', () => popup?.close())
  doc.addEventListener('click', async (event) => {
    let link = (event.target as Element | null)?.closest<HTMLAnchorElement>(
      'a[data-entity-popup][href]',
    )
    if (
      !link || event.defaultPrevented || event.button != 0 || event.metaKey ||
      event.ctrlKey || event.shiftKey || event.altKey || link.target ||
      link.origin != doc.location.origin
    ) return
    let dialog = doc.querySelector<HTMLDialogElement>('#entity-popup')
    if (!dialog?.showModal) return
    event.preventDefault()
    popup = dialog
    active?.abort()
    let loading = active = new AbortController()
    let title = dialog.querySelector('#entity-popup-title')!
    let content = dialog.querySelector('[data-entity-content]')!
    let close = () => loading.abort()
    dialog.addEventListener('close', close, { once: true })
    dialog.onclick = (event) => {
      if ((event.target as Element).closest('[data-entity-close]')) {
        dialog.close()
      }
    }
    title.textContent = 'Details'
    content.textContent = 'Loading…'
    if (!dialog.open) dialog.showModal()
    try {
      let url = new URL(link.href)
      url.searchParams.set('popup', '')
      let response = await read(url, { signal: loading.signal })
      if (!response.ok) {
        throw new Error(`Entity detail answered ${response.status}`)
      }
      let html = await response.text()
      if (loading.signal.aborted) return
      let page = new DOMParser().parseFromString(html, 'text/html')
      let detail = page.querySelector('[data-entity-detail]')
      if (!detail) throw new Error('Entity detail is missing')
      title.textContent = detail.getAttribute('data-entity-title') || 'Details'
      content.replaceChildren(...detail.childNodes)
    } catch {
      if (!loading.signal.aborted) {
        content.textContent = 'This item could not be opened.'
      }
    } finally {
      if (active == loading) active = undefined
      dialog.removeEventListener('close', close)
    }
  }, { capture: true })
}
