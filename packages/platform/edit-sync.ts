import type { Remote } from '@yaks/client/remote'

/** Show queued delivery in the app's chrome. Fast writes need no indicator. */
export let bindSync = (
  outbox: Remote['outbox'],
  element: HTMLElement,
  events: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let value = ''
  let draw = () => {
    value = outbox.syncing()
      ? globalThis.navigator?.onLine === false
        ? 'Offline · edits queued'
        : 'Syncing edits'
      : ''
    if (!value || !element.hidden || globalThis.navigator?.onLine === false) {
      clearTimeout(timer)
      timer = undefined
      element.textContent = value
      element.hidden = !value
    } else {
      timer ??= setTimeout(() => {
        timer = undefined
        element.textContent = value
        element.hidden = !value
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
    stop()
    clearTimeout(timer)
    events.removeEventListener('online', draw)
    events.removeEventListener('offline', draw)
  }
}
