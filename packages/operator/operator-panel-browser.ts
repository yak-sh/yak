/** The app panel's shared conversation, composer and live subscription. @module */
import { anySignal } from '@yaks/fp'
import type { TalkRead } from './operator-conversation.ts'
import {
  operatorReading,
  type Read,
  type Reading,
  readingOf,
} from './operator-reading.ts'
import type { Client } from '@yaks/client'
import type { Filed } from '@yaks/session/conversation'
import type { Bundle, Comp } from '@yaks/graph'
import type { BrowserDrafts } from '@yaks/draft/browser'
import { protocols } from '@yaks/identity/socket-bearer'
import { panelGraph } from './operator-panel-graph.ts'
import { type Capture, panelSnapshots } from './operator-panel-snapshot.ts'
import { lending } from './operator-lend-browser.ts'
import type { mountVoice, voicePage } from './operator-voice-browser.ts'
import { panelLink } from './operator-panel-view.ts'
import type { VocabDoc } from '@yaks/vocab'
import { entityPopups, openEntity } from '@yaks/ux/entity-popup-browser'
import { askTarget } from '@yaks/ux/context-menu-browser'
import { entityReference, type ReplyReference } from './entry-actions.ts'
import { entryPresses } from './entry-actions-browser.ts'
import { chatPath } from '@yaks/platform/routes'
import { lightboxes } from '@yaks/ux/lightbox-browser'
import { refreshing } from '@yaks/ux/refresh'
import {
  attentive,
  editing,
  goNotice,
  goOnce,
  latestOffers,
} from './operator-go-browser.ts'
import { alreadyShown, type Go, goUrl, nextOffer } from './operator-go.ts'
import { layer } from '@yaks/ux/keys'
import { focusFirstField } from '@yaks/ux/sidecar'
import { BROWSER_ZONE } from '@yaks/dashboard/local-time'
import { pageDrafts } from './operator-drafts-browser.ts'
import type { ChatMark } from './operator-replies.ts'
import { pageTalk } from './operator-talk-browser.ts'
import { turnClock } from './operator-timing-browser.ts'
import { covers, type Hearing, operatorTalkWords } from './operator-talk.ts'
import {
  appPath,
  fullChatAt,
  type PageContext,
  pageContext,
  PANEL_MESSAGE,
  pictured,
  RENEW_EARLY,
  ticketed,
} from './operator-panel.ts'

type App = { slug: string; title: string }

type Asking = {
  at: string
  here: string
  operator: string
  app?: App
  base: string
  request: string
  count: number
  reads: string[]
}

export type Panel = {
  at: string
  ticket: string
  /** the app the panel sits over, if any */
  app?: App
  parentOrigin: string
  /** its parent is a browser extension beside any web page, whose page it
   * carries, rather than an app on `parentOrigin` */
  lent?: true
  home?: true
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
  from: () => string | undefined
  latestReply: () => string | undefined
  heard: (step: ReplyStep) => void
  hearing: (heard: Hearing[]) => void
  read: (said: TalkRead) => string[]
  typed: (text: string, mark?: ChatMark, shown?: () => void) => void
  sent: (
    request: string,
    text: string,
    files?: string[],
    shown?: Filed[],
    replyTo?: ReplyReference,
  ) => () => void
  close: () => void
}

export type PanelParts = {
  words: VocabDoc[]
  /** the voice call, where the panel offers one
   * (./operator-voice-browser.ts) */
  voice?: {
    mount: typeof mountVoice
    page: typeof voicePage
    worklet: string
    style: string
  }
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
    onSend: (bundle: Bundle, replyTo?: ReplyReference) => void
  }) => {
    hold: (files: File[]) => void
    quote: (replyTo: ReplyReference) => void
    spend: (request: string) => Promise<boolean>
    flush: () => Promise<boolean[]>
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
    space: string
    pane: () => HTMLElement
    /** the conversation's lines before the sequence `before` */
    older: (
      before: string,
      signal: AbortSignal,
    ) => Promise<TalkRead | undefined>
    onError: (e: Error) => void
    /** a fold's line, with the outside chat it opens, read in the earlier
     * lines it came in (`before`) */
    unfold: (
      fold: { line: string; chat?: string; before?: string },
      signal: AbortSignal,
    ) => Promise<unknown>
    threaded?: { root: string; app?: App }
    visitor?: boolean
  }) => Talk
}

/** Mount the platform frame. Only visibility and page context cross the frame
 * boundary. The conversation and its backing credential stay inside it. */
export let mountPanel = (
  panel: Panel,
  { words, dates, browserDrafts, mountAsk, mountTalk, voice }: PanelParts,
): void => {
  let { at, ticket, app, root, person, space, place, parentOrigin, slug } =
    panel
  // The pages its parent may say it sits over: the app's, or any.
  let pages = panel.lent ? null : parentOrigin
  // What the panel follows: its app's, or with none everything.
  let mine = (slug?: string) => !app || slug == app.slug
  let signal = new AbortController()
  let doc = document
  doc.documentElement.dataset.operatorName = panel.asking.operator
  let element = <T extends HTMLElement = HTMLElement>(selector: string) =>
    doc.querySelector<T>(selector)!
  let box = element('[data-conversation]')
  let pane = element('#panel-history')
  let empty = element('[data-panel-empty]')
  let problem = element('[data-panel-problem]')
  let form = element<HTMLFormElement>('#ask')
  let ask = element('[data-ask]')
  let seenKey = `yaks:operator-panel-read:${space}:${person}:${root}`
  let shown = false
  let seen = ''
  try {
    seen = sessionStorage.getItem(seenKey) ?? ''
  } catch { /* storage is optional */ }
  let gotBaseline = !!seen
  let captureKey = `yaks:operator-panel-read:${space}:${person}:${
    app?.slug ?? ''
  }:context`
  let lastCapture: Capture | undefined
  try {
    lastCapture = JSON.parse(sessionStorage.getItem(captureKey) ?? 'null') ??
      undefined
  } catch { /* storage is optional */ }
  let page: PageContext | null = null
  let post = (type: string, detail: object = {}) =>
    parent.postMessage({ name: PANEL_MESSAGE, type, ...detail }, parentOrigin)
  let { screen, attach, receive } = panelSnapshots(
    pages,
    (request) => post('snapshot', request),
  )
  let failedSend =
    'The message could not be sent. Your draft is kept. Try again.'
  let disconnected = (error: Error) => {
    if (signal.signal.aborted) return
    problem.hidden = false
    globalThis.reportError?.(error)
  }
  // A spent ticket is no fault: the parent loads the panel again with a new
  // one, and this one stands down, so nothing it was doing reports. Beside a
  // tab in the extension, it opens itself again in its space, signed in by
  // the person's session.
  let renew = () => {
    if (signal.signal.aborted) return
    if (panel.lent) {
      let again = new URLSearchParams({ parent: parentOrigin, space: slug })
      location.replace(`${at}?${again}`)
    } else post('renew')
    signal.abort()
  }
  // Signed in on a part of the conversation: the ticket was the visitor's.
  globalThis.addEventListener(
    'yak-signed-in',
    () => {
      post('signed')
      renew()
    },
    { signal: signal.signal },
  )
  let lent = lending((call) => post('call', { call }), undefined, screen)
  let ticketing = ticketed(ticket, panel.until, renew)
  let sendTo = (url: string | Request, init: RequestInit = {}) =>
    ticketing.fetch(url, { signal: signal.signal, ...init })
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
  let graph = panelGraph(new URL(at, location.origin).href, {
    vault: false,
    wireVault: false,
    fetch: (request) => sendTo(request),
    connect: (address) => lent.connect(address, protocols(ticket)),
  }, signal.signal)
  let newest = () => {
    let latest = talk.latestReply()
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
    empty.hidden = !!box.querySelector('.Transcript:not([data-empty])')
    dates(doc)
  }
  let standing = panel.standing, changed: string[] = []
  // What the store answers one read of the conversation
  // (./operator-reading.ts), or what failed, with its status and
  // what the server said, for the tracker.
  let talked = async (
    asked: Omit<Reading, 'space'>,
    what: string,
    reading?: AbortSignal,
  ): Promise<Read> => {
    let q = operatorReading({ space, ...asked })
    let response = await sendTo(
      `${at}/query?${new URLSearchParams({ q })}`,
      reading ? { signal: anySignal([signal.signal, reading]) } : undefined,
    )
    if (response.ok) {
      let got = readingOf(await response.json())
      if (got) return got
      throw new Error(`${what} could not be read: the conversation is missing`)
    }
    let said = await response.text().catch(() => '')
    throw new Error(
      `${what} could not be read: ${response.status} ${said.slice(0, 500)}`,
    )
  }
  let range = (before?: string) => {
    if (before) return { before: Number(before) }
    let from = talk.from()
    return from == null ? {} : { from: Number(from) }
  }
  let unfold = async (
    { line, chat, before }: { line: string; chat?: string; before?: string },
    opening: AbortSignal,
  ) =>
    (await talked(
      { line, ...chat ? { chat } : {}, ...range(before) },
      'This reply',
      opening,
    )).lines ?? null
  let reading: Promise<void> | undefined, again = false
  let read = async () => {
    if (reading) return void (again = true)
    reading = (async () => {
      do {
        again = false
        changed = []
        let got = await talked(
          range(),
          'The Operator chat',
        )
        standing = got.standing ?? ''
        if (got.read) talk.read(got.read)
        problem.hidden = true
        newest()
      } while (again || changed.some((at) => !covers(standing, at)))
    })()
    try {
      await reading
    } finally {
      reading = undefined
    }
    // Asked for again as the last read ended, after it looked: once more.
    if (again) return read()
  }
  // A read that fails is reported and tried again until it reads
  // (@yaks/ux/refresh): the conversation shown stands meanwhile.
  let readAgain = refreshing(read, { signal: signal.signal })
  let talk = mountTalk({
    box,
    space,
    words,
    person,
    graph,
    pane: () => pane,
    unfold,
    onError: disconnected,
    older: async (before, reading) =>
      (await talked(
        range(before),
        'Earlier lines of the Operator chat',
        reading,
      )).read,
    threaded: { root, app },
    visitor: !!panel.home,
  })
  // The message being sent: its form, and the page it carries once read.
  let submission:
    | { form: FormData; page: ReturnType<typeof attach> }
    | undefined
  let pageGraph = pageDrafts(space, person, graph)
  let drafts = browserDrafts(
    {
      ...pageGraph.store,
      apply: async (bundles) => {
        let sent = submission
        let request = sent?.form.get('request')
        if (!sent || !bundles.some((row) => row.entity.eid == request)) {
          return pageGraph.store.apply(bundles)
        }
        submission = undefined
        let { captured } = await sent.page
        sent.form.set('draft', JSON.stringify(bundles))
        let response = await sendTo(at, {
          method: 'POST',
          body: sent.form,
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
        turns.received(String(request))
        if (captured) {
          lastCapture = captured
          try {
            sessionStorage.setItem(captureKey, JSON.stringify(captured))
          } catch { /* storage is optional */ }
        }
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
  // The words leave the box in the frame they join the conversation, with
  // the picture of the page under them at its size, filled once it is made.
  // A send that fails puts the words and files back.
  let write = async (bundle: Bundle, replyTo?: ReplyReference) => {
    let request = bundle.entity.eid
    turns.start(request)
    let body = String((bundle.content as Comp | undefined)?.body ?? '')
    let sent = new FormData(form)
    sent.set('request', request)
    sent.set('say', body)
    let files = sent.getAll('file').filter((file): file is File =>
      file instanceof File && !!file.name
    )
    let names = files.map((file) => file.name)
    let shot = page && pictured(page, devicePixelRatio, app?.slug)
    let sending = (pictures: Filed[] = []) =>
      talk.sent(request, body, names, pictures, replyTo)
    let undo = sending(shot ? [shot] : [])
    let taking = attach(sent, request, page, lastCapture)
    submission = { form: sent, page: taking }
    let spending = boxed.spend(request)
    boxed.hold([])
    boxed.set({ sending: true, error: '', request: crypto.randomUUID() })
    let failed = false
    let fail = () => {
      failed = true
      turns.forget(request)
      undo()
      boxed.hold(files)
      boxed.set({ error: failedSend })
    }
    void taking.then(({ image, detail }) => {
      if (failed) return
      // At the size it was made, which the page says as it is captured.
      let made = detail && pictured(detail, devicePixelRatio, app?.slug)
      if (!image || !made) return void (shot && sending())
      let src = URL.createObjectURL(image)
      images.add(src)
      // The line keeps this picture however the server draws it again.
      sending([{ ...made, src }])
    }, () => {})
    try {
      if (!await spending) return fail()
      void turns.visible(request, 'acknowledgment', visible)
      readAgain()
    } catch (error) {
      globalThis.reportError?.(error)
      fail()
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
  let attachEntity = (entity?: { eid?: unknown; title?: unknown }) => {
    let reference = entityReference(entity?.eid, entity?.title)
    if (reference) boxed.quote(reference)
  }
  entryPresses(doc, {
    quote: boxed.quote,
    link: (id) =>
      new URL(`${chatPath(panel.slug, root)}#row-${id}`, location.origin).href,
    archive: async (bundles) => {
      let response = await sendTo(at + '/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bundles),
      })
      if (!response.ok) {
        throw new Error(`The store answered ${response.status}`)
      }
      readAgain()
    },
    failure: (say) => (error) => {
      globalThis.reportError?.(error)
      boxed.set({ error: say })
    },
    signal: signal.signal,
  })
  problem.querySelector('button')!.addEventListener('click', () => {
    readAgain()
    void boxed.flush()
  })
  let fallback = problem.querySelector('a')!
  let leaving = false
  fallback.addEventListener('click', async (event) => {
    if (leaving || !drafts.text(place) && !form.elements.namedItem('replyTo')) {
      return
    }
    event.preventDefault()
    leaving = true
    try {
      await Promise.race([
        boxed.flush(),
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
  lightboxes(doc)
  let movePage = (moves?: Go[], recovered = false) => {
    let own = (moves ?? []).filter((move) => mine(move.app))
    // The home page draws a finished build under the chat by itself. Work
    // still going is said by its stages, so nothing is offered before that.
    if (panel.home) {
      for (let move of own) {
        if (move.following == 'released' && once(move.at)) {
          post('go', { to: move.to })
        }
      }
      return
    }
    own = own.filter((move) => move.following != 'released')
    let offer = nextOffer(
      recovered ? latestOffers(own) : own,
      once,
      (to) => goUrl(to, panel.slug, location.origin, undefined, phone()),
      (to, address) => alreadyShown(to, address, page ?? undefined, app?.slug),
    )
    if (!offer) return
    if (!shown && !(offer.shown && recovered)) post('unread', { unread: true })
    if (offer.shown) return
    let { to, address } = offer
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
  }
  let opening = '', stepped = 0, writing = ''
  let unhear = conversation.hear((told) => {
    if (opening != told.opened) {
      opening = told.opened
      stepped = told.n
      let step = told.step as ReplyStep | undefined
      if (step?.task == root) movePage(step.go, true)
      if (standing != told.standing) readAgain()
    } else if (told.n > stepped) {
      let step = told.step as ReplyStep | undefined
      let skipped = told.n > stepped + 1
      stepped = told.n
      if (skipped) conversation.recover()
      if (skipped || step?.refresh || !talk.task()) readAgain()
      else if (step && step.task == talk.task()) {
        if (step.at && reading) changed.push(step.at)
        standing = ''
        talk.heard(step)
        newest()
      }
      if (step?.task == root) movePage(step.go)
    }
    talk.hearing(told.captions)
    let mark = told.writingChat
    if (!told.typing) return void (writing = '')
    if ((mark?.root ?? told.writing) != root || told.typing == writing) {
      return
    }
    let text = writing = told.typing
    if (text.trim()) { for (let id of told.turns ?? []) turns.heard(id) }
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
  doc.querySelector('[data-panel-close]')?.addEventListener(
    'click',
    () => post('close'),
  )
  globalThis.addEventListener('message', (event) => {
    if (
      event.source != parent || event.origin != parentOrigin ||
      event.data?.name != PANEL_MESSAGE
    ) return
    if (event.data.type == 'snapshot') return receive(event.data)
    if (event.data.type == 'answer') return lent.answered(event.data.answer)
    if (event.data.type == 'focus') {
      if (shown) focusFirstField(element('.Sidecar_Content'))
      return
    }
    if (event.data.type != 'view') return
    let was = shown
    shown = event.data.open === true
    if (!shown && was) turns.obscured()
    page = pageContext(event.data.page, pages)
    if (app && shown && page) attachEntity(event.data.entity)
    voice?.page(page)
    if (shown && !was && !problem.hidden) readAgain()
    newest()
  }, { signal: signal.signal })
  // The header's full chat opens beside the app's page the panel was on. The
  // frame cannot navigate the page that holds it, so the parent does.
  doc.addEventListener('click', (event) => {
    let full = (event.target as Element).closest<HTMLElement>(
      '[data-panel-full]',
    )
    if (!full || !app) return
    let path = page ? appPath(page.page, app.slug) : undefined
    post('full', { to: fullChatAt(full.dataset.chat!, path) })
  }, { signal: signal.signal })
  // A link opens in a tab of its own, apart from the space picker's, which
  // opens the chat again in this frame in the space chosen.
  doc.addEventListener('click', (event) => {
    attachEntity(askTarget(event.target))
    let link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
    if (
      !link || event.defaultPrevented || link.closest('.Toast') ||
      link.hasAttribute('data-space-choice') ||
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
    talk.close()
    boxed.close()
    drafts.close()
  }, { once: false })
  let renewal = setTimeout(
    renew,
    Math.max(1000, panel.until * 1000 - Date.now() - RENEW_EARLY),
  )
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState == 'visible' && ticketing.due()) renew()
  }, { signal: signal.signal })
  signal.signal.addEventListener('abort', () => {
    clearTimeout(renewal)
    unhear()
    conversation.close()
    turns.close()
    observer.disconnect()
    for (let image of images) URL.revokeObjectURL(image)
  }, { once: true })
  // How the panel's connection stands, beside a tab in the extension.
  let link = doc.querySelector<HTMLElement>('[data-panel-link]')
  let unlink = link && graph([]).wire?.onConnection((open) => {
    let { mod, title } = panelLink(open)
    link.className = `State State-${mod} OperatorPanel_Link`
    link.querySelector('.Dot')!.className = `Dot Dot-${mod}`
    link.lastChild!.textContent = title
  })
  if (unlink) signal.signal.addEventListener('abort', unlink, { once: true })
  // The voice call bears the ticket, and the page goes with what the person
  // says. Beside a tab in the extension, Chrome asks for the microphone only
  // in a tab, so a refusal asks the extension to open one that asks.
  voice?.mount(ask.querySelector('[data-voice]'), {
    at: `${at}?voice=1`,
    worklet: voice.worklet,
    style: voice.style,
    protocols: protocols(ticket),
    page: () => page,
    ...panel.lent ? { denied: () => post('microphone') } : {},
  }, signal.signal)
  showImages()
  box.hidden = false
  post('ready', { operator: panel.asking.operator })
  newest()
}
