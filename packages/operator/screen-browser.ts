/** Live Operator calls answered by the page that sent the message. @module */
import { type Answer, type Call, screenId } from '@yaks/extension/wire'
import { camera, report, trailOf } from '@yaks/feedback/capture'
import { redacted } from '@yaks/tracker/report'
import { wire } from '@yaks/sync/socket'
import { screenSummary } from '@yaks/ux/screen'
import { answerScreen } from '@yaks/serving/screen-answer'
import { OPERATOR_CONTEXT_LIMIT } from './operator-door.ts'
import { lending } from './operator-lend-browser.ts'

/** The same calls work in a chat page and in an app around a framed chat. */
export let screenAnswer = async (
  doc: Document,
  call: Call['call'],
  { context, take }: {
    context?: () => unknown
    take?: (wait: number) => Promise<Blob | null>
  } = {},
): Promise<Answer['answer']> => {
  try {
    return await answerScreen(doc, call, {
      context,
      take: take ?? camera(doc).take,
    })
  } catch (error) {
    report(error, 'Operator screen ' + call.tool)
    return {
      id: call.id,
      error: 'The page could not answer this screen request.',
    }
  }
}

/** A form that opens a conversation sends the outline of the page it is
 * leaving, under the id of its request: the page the send opens is at that
 * request's address, so it lends the same screen with nothing carried
 * between them. */
export let handoffScreen = (doc: Document, form: FormData): void => {
  let request = String(form.get('request') || crypto.randomUUID())
  form.set('request', request)
  attach(doc, request, form)
}

let summaryOf = (doc: Document) => {
  try {
    return screenSummary(doc)
  } catch (error) {
    report(error, 'Operator screen summary')
    return ''
  }
}

let attach = (doc: Document, id: string, form: FormData) => {
  let trail = doc.defaultView ? trailOf(doc.defaultView).slice(-12) : []
  let screen = { id, summary: summaryOf(doc) }
  // what they pressed and changed here just before, a reply's parts included
  let whole = JSON.stringify({ screen, ...trail.length ? { trail } : {} })
  form.set(
    'context',
    whole.length > OPERATOR_CONTEXT_LIMIT ? JSON.stringify({ screen }) : whole,
  )
}

/** The tab graph multiplexes subscriptions across stores. Screen requests
 * return directly from this Operator's store, only after a send or call.
 * `request` is the send that opened this page, whose screen it lends at once:
 * the turn may ask before anything is sent from here. */
export let operatorScreen = (
  doc: Document,
  at: string,
  request: string | undefined,
  signal: AbortSignal,
  open?: (address: string, protocols: string[]) => WebSocket,
): {
  send: (form: FormData, leaving?: boolean) => void
  page: () => {
    page: string
    title: string
    screen: { id: string; summary: string }
  }
} => {
  let sent = screenId(request)
  let id = sent ?? crypto.randomUUID()
  let lent = lending(
    (call) => {
      void screenAnswer(doc, call).then(lent.answered)
    },
    open,
    id,
  )
  let socket: ReturnType<typeof wire> | undefined
  let start = () => {
    if (socket || signal.aborted) return
    socket = wire({
      url: new URL(at, doc.baseURI).href,
      connect: (url) => lent.connect(url, []),
      land: () => {},
      report: (error) => report(error, 'Operator screen connection'),
    })
    signal.addEventListener('abort', socket.close, { once: true })
    try {
      socket.open()
    } catch (error) {
      // A browser can disallow WebSockets and still send the message.
      socket.close()
      socket = undefined
      report(error, 'Operator screen connection')
    }
  }
  if (sent) start()
  return {
    /** Send from this page, which stays, or `leaving` it for the page the
     * send opens. */
    send: (form: FormData, leaving = false) => {
      if (leaving) return handoffScreen(doc, form)
      start()
      attach(doc, id, form)
    },
    page: () => {
      start()
      return {
        page: redacted(doc.location.href),
        title: doc.title,
        screen: { id, summary: summaryOf(doc) },
      }
    },
  }
}
