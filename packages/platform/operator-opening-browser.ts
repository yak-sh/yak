/** Load the Operator conversation over its opening frame after the frame draws.
 * The slot's stage goes with a timeout in the browser's loading reporter. */
import { inPage } from '@yaks/ui/in-page'
import { LEAVE, leaving, PAGE, SHOWN, sources, swap } from '@yaks/ui/navigate'
import { retryLoading } from '@yaks/ui/interaction'
import { keptChat } from './operator-copy-browser.ts'
import { VIEW, VIEWED } from './talk-views.ts'

let delivered = async (doc: Document, signal: AbortSignal) => {
  // Let the parser finish appending the shell's nodes before swapping them.
  if (doc.readyState == 'loading' && !signal.aborted) {
    let parsed = new AbortController()
    await new Promise<void>((done) => {
      doc.addEventListener('readystatechange', () => done(), {
        once: true,
        signal: parsed.signal,
      })
      signal.addEventListener('abort', () => done(), {
        once: true,
        signal: parsed.signal,
      })
    })
    parsed.abort()
  }
  if (signal.aborted) return
  let data = doc.querySelector('script[data-operator-answer]')
  if (!data) return
  // Leave the stream available until the swap. Back may select it again.
  return JSON.parse(data.textContent ?? 'null') as string | null
}

let STAGE = 'data-yak-loading-stage'
let FAILED = 'data-operator-failed'
let SAID = '[data-operator-loading], [data-operator-failed]'

let open = (slot: HTMLElement): AbortSignal | undefined => {
  let doc = slot.ownerDocument
  let win = doc.defaultView!
  let stage = (at: string) => slot.setAttribute(STAGE, at)
  let view = slot.closest<HTMLElement>(`[${VIEW}]`)
  let frame = view?.closest('[data-site-frame]')
  let signal = leaving(doc)
  let visible = () =>
    slot.isConnected && !signal.aborted && !view?.hidden &&
    !frame?.hasAttribute('inert')
  let { operatorOpening: path, person, space } = slot.dataset
  if (!path || !person || !space) return stage('unnamed'), undefined
  stage('bound')
  let initial = new URL(path, win.location.href)
  // Keep the conversation door and history range, but ask for the app
  // beside the conversation now, not the one the opening frame arrived with.
  let requested = () => {
    let here = new URL(win.location.href)
    if (here.pathname != initial.pathname) return initial.href
    let to = new URL(initial)
    let app = here.searchParams.get('app')
    let tab = app ? here.searchParams.get('tab') : null
    for (let [key, value] of [['app', app], ['tab', tab]] as const) {
      if (to.searchParams.get(key) == value) continue
      if (value == null) to.searchParams.delete(key)
      else to.searchParams.set(key, value)
    }
    return to.href
  }
  let target = initial.href
  let pending = slot.querySelector('[data-operator-loading]')
  let answer: Document | undefined
  let canonical: URL | undefined
  let attempt: AbortController | undefined
  let first: string | undefined
  let tries = 0
  let show = () => {
    if (!answer || requested() != target) return
    if (!visible()) return stage('answered, out of sight')
    stage('drawing')
    if (canonical) {
      canonical.hash = win.location.hash
      win.history.replaceState(win.history.state, '', canonical)
    }
    let ran = sources(doc, win.location.href)
    let began = win.performance.now()
    doc.dispatchEvent(new win.CustomEvent(LEAVE))
    let tally = swap(doc, answer, ran, undefined, win.location.href)
    doc.dispatchEvent(
      new win.CustomEvent(PAGE, {
        detail: {
          began,
          url: win.location.href,
          from: 'fresh',
          tally,
          phases: { wait: 0, swap: win.performance.now() - began },
        },
      }),
    )
    if (win.location.hash.startsWith('#row-')) {
      doc.getElementById(win.location.hash.slice(1))?.scrollIntoView()
    }
  }
  let retarget = () => {
    let url = requested()
    if (url != target) {
      attempt?.abort()
      attempt = undefined
      answer = canonical = undefined
      first = undefined
      tries = 0
      target = url
    }
    return url
  }
  let load = async (retry = false) => {
    if (!visible()) return
    let url = retarget()
    if (attempt && !retry) return
    if (answer) return show()
    attempt?.abort()
    let reading = attempt = new AbortController()
    let until = AbortSignal.any([signal, reading.signal])
    try {
      let streamed = !retry && url == initial.href &&
        slot.hasAttribute('data-operator-stream')
      if (streamed) stage('awaiting the streamed answer')
      let text = streamed ? await delivered(doc, until) : undefined
      let stale = () => until.aborted || requested() != url
      if (stale()) return
      if (text == null) {
        if (!visible()) return
        stage('fetching')
        let id = crypto.randomUUID()
        let res = await win.fetch(url, {
          headers: {
            'x-yak-page-request': id,
            'x-yak-page-retry': `${first ??= id}:${++tries}:0`,
          },
          signal: AbortSignal.any([until, AbortSignal.timeout(10_000)]),
        })
        // The conversation door draws its ordinary missing page at 404.
        if (!res.ok && res.status != 404) {
          throw new Error(`Operator conversation open: ${res.status}`)
        }
        text = await res.text()
        if (stale()) return
        if (res.redirected) {
          let at = URL.parse(res.url)
          if (at?.origin == initial.origin) {
            at.searchParams.delete('conversation')
            canonical = at
          }
        }
      }
      stage('parsing')
      let page = new win.DOMParser().parseFromString(text, 'text/html')
      if (!page.querySelector('script[data-operator-chat]')) {
        throw new Error(
          'The Operator conversation response was missing its chat',
        )
      }
      answer = page
      show()
    } catch (error) {
      if (until.aborted || requested() != url) return
      stage('failed')
      globalThis.reportError?.(error)
      let retry = doc.createElement('button')
      retry.textContent = 'Try again'
      retry.onclick = () => {
        if (pending) status.replaceWith(pending)
        void load(true)
      }
      let status = doc.createElement('div')
      status.setAttribute('role', 'status')
      status.setAttribute(FAILED, '')
      status.append('The conversation could not be loaded. ', retry)
      let said = slot.querySelector(SAID)
      if (said) said.replaceWith(status)
      else slot.append(status)
    } finally {
      if (attempt == reading) attempt = undefined
    }
  }
  let activated = () => {
    if (!visible()) return
    retarget()
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() => void load())
    )
  }
  retryLoading(slot, () => void load(true), signal)
  view?.addEventListener(VIEWED, activated, { signal })
  frame?.addEventListener(VIEWED, activated, { signal })
  doc.addEventListener(SHOWN, activated, { signal })
  let kept = slot.hasAttribute('data-operator-thread')
    ? Promise.resolve(null)
    : keptChat(space, person)
  void kept.then((html) => {
    if (!html || signal.aborted) return
    let kept = doc.createElement('div')
    kept.inert = true
    kept.setAttribute('data-operator-kept', '')
    kept.innerHTML = html
    slot.querySelector(':scope > [data-operator-kept]')?.remove()
    slot.prepend(kept)
    pending?.querySelector('[data-yak-loading-words]')?.setAttribute(
      'hidden',
      '',
    )
    let pane = doc.getElementById('content')
    if (pane && visible()) pane.scrollTop = pane.scrollHeight
  }).catch((e) => globalThis.reportError?.(e))
  activated()
  return signal
}

/** Open every slot in `doc` now and on every page a swap brings. A slot a
 * swap kept in place, whose listeners its page's leaving took away, is
 * opened again. */
export let opening = (
  doc: Document,
  each: (slot: HTMLElement) => AbortSignal | undefined = open,
): void => {
  let held = new WeakMap<Element, AbortSignal | undefined>()
  let bind = () => {
    for (
      let slot of doc.querySelectorAll<HTMLElement>('[data-operator-opening]')
    ) {
      if (held.has(slot) && !held.get(slot)?.aborted) continue
      held.set(slot, each(slot))
    }
  }
  bind()
  doc.addEventListener(PAGE, bind)
}

if (inPage()) opening(document)
