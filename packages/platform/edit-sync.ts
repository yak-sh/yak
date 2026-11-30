import type { appClient } from './app-client.ts'
import { CLIENT_MODULES } from './client-modules.ts'

type Hosted = ReturnType<typeof appClient>

/** Show queued delivery in the app's chrome. Fast writes need no indicator. */
export let bindSync = (
  outbox: Hosted['outbox'],
  element: HTMLElement,
  events: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  apply: Hosted['apply'],
) => {
  let doc = element.ownerDocument
  let status = doc.createElement('span')
  let failures = doc.createElement('button')
  failures.type = 'button'
  failures.textContent = 'Review unsaved changes'
  failures.hidden = true
  element.replaceChildren(status, failures)
  let review:
    | ReturnType<typeof import('./_client-review.js').review>
    | undefined
  let listening = true
  let open = async () => {
    try {
      if (!review) {
        let panel = await import(
          new URL(CLIENT_MODULES.review, import.meta.url).href
        ) as typeof import('./_client-review.js')
        if (!listening) return
        review ??= panel.review(doc, outbox, apply)
      }
      review.open()
    } catch (error) {
      globalThis.reportError?.(error)
    }
  }
  failures.addEventListener('click', open)
  let timer: ReturnType<typeof setTimeout> | undefined
  let value = ''
  let show = () => {
    status.textContent = value
    element.hidden = !value && failures.hidden
  }
  let draw = () => {
    failures.hidden = !outbox.pending().some((write) =>
      write.state === 'refused'
    )
    value = outbox.syncing()
      ? globalThis.navigator?.onLine === false
        ? 'Offline · edits queued'
        : 'Syncing edits'
      : ''
    if (
      !value || !element.hidden || !failures.hidden ||
      globalThis.navigator?.onLine === false
    ) {
      clearTimeout(timer)
      timer = undefined
      show()
    } else {
      timer ??= setTimeout(() => {
        timer = undefined
        show()
      }, 500)
    }
  }
  element.hidden = true
  element.setAttribute('role', 'status')
  let stop = outbox.onPending(draw)
  events.addEventListener('online', draw)
  events.addEventListener('offline', draw)
  draw()
  return () => {
    listening = false
    failures.removeEventListener('click', open)
    review?.close()
    stop()
    clearTimeout(timer)
    events.removeEventListener('online', draw)
    events.removeEventListener('offline', draw)
  }
}
