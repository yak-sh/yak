/** A support conversation in the page where it started. @module */
import { browserDrafts } from '@yaks/draft/browser'
import { type Clock, system } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { render } from '@yaks/react/draw'
import { CallError } from '@yaks/tools/errors'
import type { Drafts } from '@yaks/ux'
import { conversationAt } from '@yaks/ux/conversation'
import { capture, report } from './capture.ts'
import { chat } from './chat.ts'
import { addressed, type Recipient } from './routing.ts'
import type { Page } from './page.ts'

/** A thread as it comes back from support. A signed-out reader uses the
 * private receipt from the first response for every subsequent request. */
export type FeedbackThread = {
  thread: string
  receipt?: string
  link: string
  title: string
  words: string
  at: string | null
  completed: { at: string | null; by: string | null } | null
  messages: {
    message: string
    from: 'person' | 'platform'
    words: string
    at: string | null
    fixes: string[]
  }[]
}

/** The opening comment and its context, a request for news, or a reply. */
export type FeedbackInput =
  | { text: string; trail?: string[]; screenshot?: string }
  | { thread: string; text?: string }

/** Open, read or reply through the page's own feedback endpoint. */
export let sendFeedback = async (
  api: string,
  input: FeedbackInput,
  request: typeof fetch = fetch,
): Promise<FeedbackThread> => {
  let response = await request((api || '/') + 'api/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  })
  let value = await response.json() as FeedbackThread & { error?: string }
  if (!response.ok) {
    if (response.status < 500 && typeof value.error == 'string') {
      throw new CallError('arguments', value.error)
    }
    throw new Error(`Feedback failed (${response.status})`)
  }
  if (!value.thread || !Array.isArray(value.messages)) {
    throw new Error('Missing support conversation')
  }
  return value
}

/** The pane and the app's mount, including its trailing slash, with the
 * names its pane says the report goes to. Without a mount, the page itself
 * takes the report. */
export type FeedbackOptions = {
  pane: HTMLElement
  api?: string
  to?: Recipient
  person?: string
  drafts?: Drafts
  capture?: (doc: Document, api: string) => Promise<Page>
  request?: typeof fetch
  clock?: Clock
}

let storage = (doc: Document) => {
  try {
    return doc.defaultView?.sessionStorage
  } catch (error) {
    report(error, 'Feedback storage')
  }
}

/** Bind once to a pane. Closing it stops reads and releases the picture.
 * The private receipt stays in this tab and never appears in a URL. */
export let bindFeedback = ({
  pane,
  api = '',
  to: names,
  person,
  drafts: supplied,
  capture: take = capture,
  request,
  clock = system,
}: FeedbackOptions): { open: () => void; close: () => void } => {
  let doc = pane.ownerDocument
  pane.setAttribute('data-private', '')
  let tab = storage(doc)
  let key = derivedEid(['feedback', person, api].join('|'))
  let drafts = supplied ?? browserDrafts(null, key, {
    stash: tab ?? false,
    report: (error) => report(error, 'Feedback draft'),
  })
  let last = tab?.getItem(key) || undefined
  let thread = drafts.text('new') ? undefined : last
  let omitted = new Set<keyof Page>()
  let page: Page | undefined
  let current: FeedbackThread | undefined
  let state: Bundle | undefined
  let opened = false, sending = false
  let failure = '', status = ''
  let generation = 0
  let stop = () => {}
  let pause = () => {
    ++generation
    stop()
  }
  let to = () => addressed(api, { ...names, page: doc.title })
  let place = () => current?.thread ?? 'new'
  let draw = () => {
    if (!opened) return
    render(
      chat({
        drafts,
        place: place(),
        page,
        current,
        sending,
        failure,
        status,
        to: to(),
        loading: !!thread && !current,
        e: state ?? { entity: { eid: conversationAt('feedback', place()) } },
        change: (e) => {
          state = e
          draw()
        },
        send,
        omitted,
        share: (key, yes) => {
          if (yes) omitted.delete(key)
          else omitted.add(key)
          draw()
        },
        dismiss: () => {
          failure = ''
          draw()
        },
        start: () => show(),
        back: last && !thread ? () => show(last) : undefined,
      }),
      pane,
    )
  }

  // A reply takes precedence over any read that was in flight when sent.
  let follow = () => {
    pause()
    if (opened && thread && !current?.completed && !doc.hidden) {
      stop = clock.after(5000, read)
    }
  }
  let read = async () => {
    pause()
    if (!opened || !thread || doc.hidden || sending) return
    let at = generation
    try {
      let news = await sendFeedback(api, { thread }, request)
      if (at != generation) return
      current = news
      status = ''
    } catch (error) {
      if (!(error instanceof CallError)) report(error, 'Read feedback')
      if (at != generation) return
      if (error instanceof CallError) {
        current = undefined
        status = error.message
        draw()
        return
      }
      status = 'Reconnecting to support…'
    }
    draw()
    follow()
  }
  let send = async (text: string) => {
    if (sending) return
    if (!text.trim()) {
      failure = 'Write a message to send.'
      return draw()
    }
    pause()
    let before = place()
    sending = true
    failure = status = ''
    draw()
    try {
      let answer = await sendFeedback(
        api,
        thread ? { thread, text } : {
          text,
          trail: omitted.has('trail') ? undefined : page?.trail,
          screenshot: omitted.has('screenshot') ? undefined : page?.screenshot,
        },
        request,
      )
      current = answer
      thread = last = answer.receipt ?? thread ?? answer.thread
      try {
        tab?.setItem(key, thread)
      } catch (error) {
        report(error, 'Keep feedback thread')
      }
      page = undefined
      if (drafts.text(before) == text) drafts.spend(before)
    } catch (error) {
      if (!(error instanceof CallError)) report(error, 'Send feedback')
      failure = error instanceof CallError
        ? error.message
        : 'Message could not be sent. Try again.'
    }
    sending = false
    if (!opened) page = undefined
    draw()
    follow()
  }
  let show = (id?: string) => {
    pause()
    if (id != thread) {
      page = current = state = undefined
      failure = status = ''
    }
    thread = id
    draw()
    if (sending) return
    if (thread) return void read()
    let at = generation
    take(doc, api).catch((error) => {
      report(error, 'Prepare feedback')
      return { trail: [] }
    }).then((result) => {
      if (generation != at) return
      page = result
      draw()
    })
  }
  let visible = () => {
    if (thread) void read()
  }
  return {
    open: () => {
      if (opened) return
      opened = true
      doc.addEventListener('visibilitychange', visible)
      show(thread)
    },
    close: () => {
      opened = false
      pause()
      doc.removeEventListener('visibilitychange', visible)
      if (!sending) page = undefined
      render(null, pane)
    },
  }
}
