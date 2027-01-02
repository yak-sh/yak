import { parseUrl } from '@yaks/fp'
import { navigable } from '@yaks/ui/navigable'
import { slideIn } from '@yaks/ui/slide'

let OPEN = 'yak-entity-popup'
let NAME = 'entity'

/** Open an entity detail through the popup already mounted by the page. */
export let openEntity = (doc: Document, to: URL): boolean =>
  !doc.dispatchEvent(
    new (doc.defaultView ?? globalThis).CustomEvent(OPEN, {
      detail: to,
      cancelable: true,
    }),
  )

/** Opens a server-rendered entity detail over the page that linked to it. */
export let entityPopups = (doc: Document, read: typeof fetch = fetch): void => {
  let win = doc.defaultView
  let active: AbortController | undefined
  let popup: HTMLDialogElement | undefined
  let closing = false
  let close = () => {
    active?.abort()
    if (!popup?.open) return
    closing = true
    popup.close()
  }
  let open = (to: URL, push: boolean, slide = false): boolean => {
    let dialog = doc.querySelector<HTMLDialogElement>('#entity-popup')
    if (!win || !dialog?.showModal || to.origin != win.location.origin) {
      return false
    }
    popup = dialog
    active?.abort()
    let loading = active = new AbortController()
    let title = dialog.querySelector('#entity-popup-title')!
    let content = dialog.querySelector('[data-entity-content]')!
    dialog.onclose = () => {
      loading.abort()
      if (!closing) void nav?.closed()
      closing = false
    }
    dialog.onclick = (event) => {
      if ((event.target as Element).closest('[data-entity-close]')) {
        dialog.close()
      }
    }
    title.textContent = 'Details'
    content.textContent = 'Loading…'
    if (push) nav?.opened(to.href)
    if (!dialog.open) {
      dialog.showModal()
      dialog.querySelector<HTMLElement>('.Modal_Close')?.focus()
    }
    if (slide) slideIn(dialog.querySelector('.Modal_Body') ?? dialog)
    let url = new URL(to)
    url.searchParams.set('popup', '')
    void read(url, { signal: loading.signal }).then(async (response) => {
      if (!response.ok) {
        throw new Error(`Entity detail answered ${response.status}`)
      }
      let html = await response.text()
      if (loading.signal.aborted) return
      let page = new win.DOMParser().parseFromString(html, 'text/html')
      let detail = page.querySelector('[data-entity-detail]')
      if (!detail) throw new Error('Entity detail is missing')
      title.textContent = detail.getAttribute('data-entity-title') || 'Details'
      content.replaceChildren(...detail.childNodes)
    }).catch((error) => {
      if (loading.signal.aborted) return
      globalThis.reportError?.(error)
      content.textContent = 'This item could not be opened.'
    }).finally(() => {
      if (active == loading) active = undefined
    })
    return true
  }
  // Its address names the detail it shows: Back closes it, Forward or a
  // loaded address opens it (@yaks/ui/navigable).
  let nav = win
    ? navigable(win, NAME, {
      show: (to) => {
        let url = parseUrl(to)
        if (url) open(url, false)
      },
      hide: close,
    })
    : undefined
  doc.addEventListener('yak-leave', () => {
    nav?.forget()
    close()
  })
  doc.addEventListener(OPEN, (event) => {
    if (open((event as CustomEvent<URL>).detail, true, true)) {
      event.preventDefault()
    }
  })
  doc.addEventListener('click', (event) => {
    let link = (event.target as Element | null)?.closest<HTMLAnchorElement>(
      'a[data-entity-popup][href]',
    )
    if (
      !link || event.defaultPrevented || event.button != 0 || event.metaKey ||
      event.ctrlKey || event.shiftKey || event.altKey || link.target ||
      link.origin != doc.location.origin
    ) return
    if (open(new URL(link.href), true)) event.preventDefault()
  }, { capture: true })
  if (doc.readyState == 'loading') {
    doc.addEventListener('DOMContentLoaded', () => nav?.start(), {
      once: true,
    })
  } else nav?.start()
}
