/** The app panel's shared conversation, composer and live subscription. @module */
import { type Client, shared } from '@yaks/client'
import type { Bundle, Comp } from '@yaks/graph'
import type { BrowserDrafts } from '@yaks/draft/browser'
import { protocols } from '@yaks/extension/wire'
import type { VocabDoc } from '@yaks/vocab'
import { entityPopups, openEntity } from '@yaks/ux/entity-popup-browser'
import {
  attentive,
  editing,
  goNotice,
  goOnce,
  latestOffers,
} from './operator-go-browser.ts'
import { destination, type Go, goUrl } from './operator-go.ts'
import { layer } from '@yaks/ux/keys'
import { BROWSER_ZONE } from './local-time.ts'
import { pageDrafts } from './operator-drafts-browser.ts'
import type { ChatMark } from './operator-replies.ts'
import { pageTalk } from './operator-talk-browser.ts'
import { turnClock } from './operator-timing-browser.ts'
import { covers, type Hearing, operatorTalkWords } from './operator-talk.ts'
import {
  type PageContext,
  pageContext,
  PANEL_MESSAGE,
} from './operator-panel.ts'

type App = { slug: string; title: string }

type Asking = {
  at: string
  here: string
  operator: string
  app: App
  base: string
  request: string
  count: number
  reads: string[]
}

export type Panel = {
  at: string
  ticket: string
  app: App
  parentOrigin: string
  root: string
  person: string
  space: string
  slug: string
  standing: string
  until: number
  asking: Asking
  place: string
}

type ReplyStep = { task: string; at?: string; refresh?: boolean; go?: Go[] }

type Talk = {
  task: () => string | undefined
  latestReply: (app: string) => string | undefined
  heard: (step: ReplyStep) => void
  hearing: (heard: Hearing[]) => void
  read: (html: string) => string[]
  typed: (text: string, mark?: ChatMark, shown?: () => void) => void
  sent: (request: string, text: string, files: string[]) => () => void
  close: () => void
}

export type PanelParts = {
  words: VocabDoc[]
  dates: (doc: Document) => void
  browserDrafts: (
    client: ReturnType<typeof pageDrafts>['store'],
    scope: string,
    options: {
      by: string
      line: ReturnType<typeof pageDrafts>['line']
      writer: string
      report: (e: Error) => void
    },
  ) => BrowserDrafts
  mountAsk: (props: {
    root: Element
    asking: Asking
    place: string
    drafts: BrowserDrafts
    onSend: (bundle: Bundle) => void
  }) => {
    hold: (files: File[]) => void
    set: (
      value: { sending?: boolean; request?: string; error?: string },
    ) => void
    close: () => void
  }
  mountTalk: (props: {
    box: HTMLElement
    words: VocabDoc[]
    person: string
    graph: (words: VocabDoc[], person: string) => Client
    pane: () => HTMLElement
    older: (take: number) => void
    onError: (e: Error) => void
    unfold: (line: string, signal: AbortSignal) => Promise<unknown>
    threaded: { root: string; app: App; onlyApp: true }
  }) => Talk
}

let fetchPanel = async (
  ticket: string,
  at: string | Request,
  options: RequestInit = {},
) => {
  let headers = new Headers(
    options.headers ?? (at instanceof Request ? at.headers : undefined),
  )
  headers.set('authorization', 'Bearer ' + ticket)
  return await fetch(at, {
    credentials: 'omit',
    ...options,
    headers,
  })
}

/** Mount the platform frame. Only visibility and page context cross the frame
 * boundary. The conversation and its backing credential stay inside it. */
export let mountPanel = (
  panel: Panel,
  { words, dates, browserDrafts, mountAsk, mountTalk }: PanelParts,
): void => {
  let { at, ticket, app, root, person, space, place, parentOrigin } = panel
  let signal = new AbortController()
  let doc = document
  let element = <T extends HTMLElement = HTMLElement>(selector: string) =>
    doc.querySelector<T>(selector)!
  let box = element('[data-conversation]')
  let pane = element('#panel-history')
  let empty = element('[data-panel-empty]')
  let context = element('[data-panel-context]')
  let chip = element('[data-panel-title]')
  let fold = element<HTMLDetailsElement>('[data-panel-context-fold]')
  let info = element('[data-panel-detail]')
  let preview = element<HTMLImageElement>('[data-panel-preview]')
  let status = element('[data-panel-status]')
  let problem = element('[data-panel-problem]')
  let form = element<HTMLFormElement>('#ask')
  let ask = element('[data-ask]')
  let seenKey = `yaks:operator-panel-read:${space}:${person}:${app.slug}`
  let shown = false
  let seen = ''
  try {
    seen = sessionStorage.getItem(seenKey) ?? ''
  } catch { /* storage is optional */ }
  let gotBaseline = !!seen
  let captureKey = seenKey + ':context'
  let lastCapture: { hash: string; request: string } | undefined
  try {
    lastCapture = JSON.parse(sessionStorage.getItem(captureKey) ?? 'null') ??
      undefined
  } catch { /* storage is optional */ }
  let page: PageContext | null = null
  let lastPage = ''
  let post = (type: string, detail: object = {}) =>
    parent.postMessage({ name: PANEL_MESSAGE, type, ...detail }, parentOrigin)
  let pending = new Map<
    string,
    (data: { detail: unknown; image: unknown }) => void
  >()
  let snapshot = async () => {
    let fallback = page
    let id = crypto.randomUUID()
    let { promise, resolve } = Promise.withResolvers<
      { detail: unknown; image: unknown }
    >()
    pending.set(id, resolve)
    let timer = setTimeout(
      () => resolve({ detail: fallback, image: null }),
      2600,
    )
    post('snapshot', { id })
    let data = await promise
    clearTimeout(timer)
    pending.delete(id)
    let detail = pageContext(data.detail, parentOrigin) ?? fallback
    let image = data.image instanceof Blob && data.image.type == 'image/jpeg' &&
        data.image.size <= 72_000
      ? data.image
      : null
    return { detail, image }
  }
  let picture = ''
  let showContext = (detail: PageContext, image: Blob | null) => {
    if (picture) URL.revokeObjectURL(picture)
    picture = image ? URL.createObjectURL(image) : ''
    info.textContent = Object.entries(detail).map(([name, value]) =>
      name + ': ' + (typeof value == 'string' ? value : JSON.stringify(value))
    ).join('\n')
    preview.hidden = !picture
    if (picture) preview.src = picture
    else preview.removeAttribute('src')
  }
  let attach = async (form: FormData, request: string) => {
    if (!page) {
      form.delete('page')
      return
    }
    let { detail, image } = await snapshot()
    if (!page || !detail) {
      form.delete('page')
      return
    }
    let { page: address, ...fields } = detail
    let screenshot = image ? 'Page snapshot.jpg' : undefined
    let sent = { ...fields, ...screenshot ? { screenshot } : {} }
    let bytes = new Blob([
      JSON.stringify([address, sent]),
      ...image ? [image] : [],
    ])
    let hash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()),
    ).toHex()
    let repeat = lastCapture?.hash == hash ? lastCapture.request : undefined
    let context = repeat ? { sameAs: repeat } : sent
    form.set('page', address)
    form.set('context', JSON.stringify(context))
    if (image && !repeat) form.set('page_snapshot', image, screenshot!)
    showContext(
      { page: address, ...context } as PageContext,
      repeat ? null : image,
    )
    return { hash, request: repeat ?? request }
  }
  let failedSend =
    'The message could not be sent. Your draft is kept. Try again.'
  let disconnected = (error: Error) => {
    if (signal.signal.aborted) return
    problem.hidden = false
    globalThis.reportError?.(error)
  }
  let renewed = false
  let sendTo = async (url: string | Request, init: RequestInit = {}) => {
    let response = await fetchPanel(ticket, url, {
      signal: signal.signal,
      ...init,
    })
    if (response.status == 401 && !renewed) {
      renewed = true
      post('renew')
    }
    return response
  }
  let attachments = new Map<string, Promise<string | null>>()
  let images = new Set<string>()
  let loadImage = (path: string) => {
    let held = attachments.get(path)
    if (held) return held
    let loading = sendTo(at + path).then(async (response) => {
      if (response.status == 404) return null
      if (!response.ok) throw new Error('Chat image read: ' + response.status)
      if (!response.headers.get('content-type')?.startsWith('image/')) {
        return null
      }
      let image = await response.blob()
      if (signal.signal.aborted) return null
      let address = URL.createObjectURL(image)
      images.add(address)
      return address
    }).catch((error) => {
      attachments.delete(path)
      disconnected(error)
      return null
    })
    attachments.set(path, loading)
    return loading
  }
  let showImages = () => {
    for (
      let image of box.querySelectorAll<HTMLImageElement>(
        'img[src^="?attachment="]',
      )
    ) {
      let path = image.getAttribute('src')!
      image.removeAttribute('src')
      let link = image.closest('a')
      void loadImage(path).then((address) => {
        if (!address || !image.isConnected) return
        image.src = address
        if (link) link.href = address
      })
    }
  }
  let observer = new MutationObserver(showImages)
  observer.observe(box, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  })
  let turns = turnClock((part) => {
    void sendTo(at + '?turn-timing=1', {
      method: 'POST',
      body: JSON.stringify(part),
      keepalive: true,
    }).catch((error) => {
      if (!signal.signal.aborted) globalThis.reportError?.(error)
    })
  })
  let visible = () => shown && !signal.signal.aborted
  let graph = (docs: VocabDoc[]) =>
    shared(new URL(at, location.origin).href, docs, {
      vault: false,
      wireVault: false,
      fetch: (request) => sendTo(request),
      connect: (address) => new WebSocket(address, protocols(ticket)),
    })
  let newest = () => {
    let latest = talk.latestReply(app.slug)
    let unread = !!latest && gotBaseline && latest != seen
    if (!gotBaseline || shown) {
      gotBaseline = true
      seen = latest ?? seen
      try {
        sessionStorage.setItem(seenKey, seen || '-')
      } catch { /* storage is optional */ }
      unread = false
    }
    post('unread', { unread })
    empty.hidden = !!box.querySelector('.Transcript_Lines')?.children.length
    dates(doc)
  }
  let take = 0, standing = panel.standing, changed: string[] = []
  let readLine = () =>
    new URLSearchParams({ talk: '1', ...take ? { take: String(take) } : {} })
  let unfold = async (line: string, opening: AbortSignal) => {
    let query = readLine()
    query.set('line', line)
    let response = await sendTo(at + '?' + query, {
      signal: AbortSignal.any([signal.signal, opening]),
    })
    if (!response.ok) throw new Error('This reply could not be opened.')
    return (await response.json()).lines
  }
  let reading: Promise<void> | undefined, again = false
  let read = async () => {
    if (reading) return void (again = true)
    reading = (async () => {
      do {
        again = false
        changed = []
        let query = readLine()
        let response = await sendTo(at + '?' + query)
        if (!response.ok) {
          throw new Error('Operator chat read: ' + response.status)
        }
        let got = await response.json()
        standing = got.standing
        if (got.html) talk.read(got.html)
        problem.hidden = true
        newest()
      } while (again || changed.some((at) => !covers(standing, at)))
    })()
    try {
      await reading
    } finally {
      reading = undefined
    }
  }
  let readAgain = () => read().catch(disconnected)
  let talk = mountTalk({
    box,
    words,
    person,
    graph,
    pane: () => pane,
    unfold,
    onError: disconnected,
    older: (requested) => {
      take = requested
      void readAgain()
    },
    threaded: { root, app, onlyApp: true },
  })
  let submission: FormData | undefined
  let pageGraph = pageDrafts(space, person, graph)
  let drafts = browserDrafts(
    {
      ...pageGraph.store,
      apply: async (bundles) => {
        let sent = submission
        if (
          !sent || !bundles.some((row) => row.entity.eid == sent.get('request'))
        ) {
          return pageGraph.store.apply(bundles)
        }
        submission = undefined
        sent.set('draft', JSON.stringify(bundles))
        let response = await sendTo(at, {
          method: 'POST',
          body: sent,
          headers: {
            [BROWSER_ZONE]: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        })
        if (!response.ok) {
          let error = await response.json().catch(() => null)
          throw new Error(
            error?.error?.message ?? error?.message ??
              'Your message could not be sent. Your draft is kept.',
          )
        }
        turns.received(String(sent.get('request')))
        return response.json()
      },
    },
    `${space}:operator`,
    {
      by: person,
      line: pageGraph.line,
      writer: crypto.randomUUID(),
      report: disconnected,
    },
  )
  let write = async (bundle: Bundle) => {
    let request = bundle.entity.eid
    turns.start(request)
    let body = String((bundle.content as Comp | undefined)?.body ?? '')
    submission = new FormData(form)
    submission.set('request', request)
    submission.set('say', body)
    let files = submission.getAll('file').filter((file): file is File =>
      file instanceof File && !!file.name
    )
    let undo = talk.sent(request, body, files.map((file) => file.name))
    boxed.set({ sending: true, error: '' })
    status.textContent = ''
    try {
      let captured = await attach(submission, request)
      let saved = await drafts.spend(place, [{ entity: { eid: request } }])
      if (!saved) {
        turns.forget(request)
        boxed.set({ error: failedSend })
        return void undo()
      }
      lastCapture = captured
      if (captured) {
        try {
          sessionStorage.setItem(captureKey, JSON.stringify(captured))
        } catch { /* storage is optional */ }
      }
      boxed.hold([])
      boxed.set({ request: crypto.randomUUID() })
      status.textContent = 'Message saved.'
      void turns.visible(request, 'acknowledgment', visible)
      void readAgain()
    } catch (error) {
      turns.forget(request)
      undo()
      globalThis.reportError?.(error)
      boxed.set({ error: failedSend })
    } finally {
      boxed.set({ sending: false })
    }
  }
  let boxed = mountAsk({
    root: ask,
    asking: panel.asking,
    place,
    drafts,
    onSend: write,
  })
  problem.querySelector('button')!.addEventListener('click', () => {
    void readAgain()
    void drafts.flush(place)
  })
  let fallback = problem.querySelector('a')!
  let leaving = false
  fallback.addEventListener('click', async (event) => {
    if (leaving || !drafts.text(place)) return
    event.preventDefault()
    leaving = true
    try {
      await Promise.race([
        drafts.flush(place),
        new Promise((done) => setTimeout(done, 750)),
      ])
    } finally {
      fallback.click()
      leaving = false
    }
  })
  let conversation = pageTalk(space, person, root, {
    graph: graph([operatorTalkWords]),
    after: panel.standing,
  })
  let isEditing = editing(doc, signal.signal)
  let once = goOnce(window, panel.slug)
  let phone = () => matchMedia('(max-width: 700px)').matches
  entityPopups(
    doc,
    (request, init) =>
      sendTo(
        at + '?item=' + new URL(String(request)).searchParams.get('item'),
        init,
      ),
  )
  let movePage = (moves?: Go[], recovered = false) => {
    let own = (moves ?? []).filter((move) => move.app == app.slug)
    for (let move of recovered ? latestOffers(own) : own) {
      let to = destination(move.to)
      if (!to || !once(move.turn)) continue
      let address = goUrl(to, panel.slug, location.origin, undefined, phone())
      let popup = to.kind == 'entity'
      let allowed = shown && attentive(doc) && !isEditing()
      let take = () => {
        if (popup) openEntity(doc, address)
        else post('go', { to, chosen: true })
      }
      if (allowed && popup) openEntity(doc, address)
      else {
        if (allowed) post('go', { to })
        goNotice(doc, address, false, take)
      }
      if (!shown) post('unread', { unread: true })
      return
    }
  }
  let opening = '', stepped = 0, writing = ''
  let unhear = conversation.hear((told) => {
    if (opening != told.opened) {
      opening = told.opened
      stepped = told.n
      let step = told.step as ReplyStep | undefined
      if (step?.task == root) movePage(step.go, true)
      if (standing != told.standing) void readAgain()
    } else if (told.n > stepped) {
      let step = told.step as ReplyStep | undefined
      let skipped = told.n > stepped + 1
      stepped = told.n
      if (skipped) conversation.recover()
      if (skipped || step?.refresh || !talk.task()) void readAgain()
      else if (step && step.task == talk.task()) {
        if (step.at && reading) changed.push(step.at)
        standing = ''
        talk.heard(step)
        newest()
      }
      if (step?.task == root) movePage(step.go)
    }
    talk.hearing(told.captions.filter((c) => c.app == app.slug))
    let mark = told.writingChat
    if (!told.typing || !mark) return void (writing = '')
    if (mark.root != root || mark.app != app.slug || told.typing == writing) {
      return
    }
    let text = writing = told.typing
    talk.typed(text, mark, () => {
      if (!text.trim()) return
      for (let id of told.turns ?? []) void turns.visible(id, 'reply', visible)
    })
  })
  // The panel is a layer over its parent's page: Escape, once nothing in
  // front of it takes it and no field holds it, asks the parent to close it.
  signal.signal.addEventListener(
    'abort',
    layer(doc.documentElement, () => post('escape'), {
      opener: null,
      shown: () => true,
    }),
  )
  element('[data-panel-close]').addEventListener('click', () => post('close'))
  fold.addEventListener('toggle', async () => {
    if (!fold.open || !page || info.textContent) return
    info.textContent = 'Reading page context…'
    let { detail, image } = await snapshot()
    if (page && detail) showContext(detail, image)
  })
  element('[data-panel-remove]').addEventListener('click', () => {
    page = null
    context.hidden = true
  })
  globalThis.addEventListener('message', (event) => {
    if (
      event.source != parent || event.origin != parentOrigin ||
      event.data?.name != PANEL_MESSAGE
    ) return
    if (event.data.type == 'snapshot') {
      pending.get(event.data.id)?.(event.data)
      return
    }
    if (event.data.type != 'view') return
    let was = shown
    shown = event.data.open === true
    let next = pageContext(event.data.page, parentOrigin)
    let signature = JSON.stringify(next)
    if (signature != lastPage) {
      lastPage = signature
      page = next
      info.textContent = ''
      fold.open = false
    }
    context.hidden = !page
    if (page) {
      chip.textContent = [
        page.title || new URL(page.page).pathname,
        page.section ?? page.element,
      ].filter(Boolean).join(' · ')
      chip.title = page.page
    }
    if (shown && !was) {
      if (!problem.hidden) void readAgain()
      requestAnimationFrame(() => {
        pane.scrollTop = pane.scrollHeight
      })
    }
    newest()
  }, { signal: signal.signal })
  doc.addEventListener('click', (event) => {
    let link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
    if (
      !link || event.defaultPrevented || link.closest('.Toast') ||
      link.hash && link.pathname == location.pathname
    ) return
    if (
      link.pathname == at && link.origin == location.origin &&
      new URL(link.href).searchParams.has('attachment')
    ) {
      let target = new URL(panel.asking.here, location.origin)
      target.search = link.search
      link.href = target.href
    }
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }, { capture: true, signal: signal.signal })
  globalThis.addEventListener('pagehide', (event) => {
    if (event.persisted) return
    signal.abort()
    unhear()
    conversation.close()
    talk.close()
    boxed.close()
    drafts.close()
    graph([]).close()
  }, { once: false })
  let renewal = setTimeout(
    () => post('renew'),
    Math.max(1000, panel.until * 1000 - Date.now() - 60_000),
  )
  signal.signal.addEventListener('abort', () => {
    clearTimeout(renewal)
    if (picture) URL.revokeObjectURL(picture)
    observer.disconnect()
    for (let image of images) URL.revokeObjectURL(image)
  }, { once: true })
  showImages()
  box.hidden = false
  post('ready')
  newest()
}
