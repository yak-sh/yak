/** Live Operator calls answered by the page that sent the message. @module */
import { type Answer, type Call, screenId } from '@yaks/extension/wire'
import { camera, report } from '@yaks/feedback/capture'
import { redacted } from '@yaks/tracker/report'
import { wire } from '@yaks/sync/socket'
import { screenSummary } from '@yaks/ux/screen'
import { answerScreen } from './screen-answer.ts'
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

let handoffKey = 'yaks:operator-screen'

/** A form that opens a conversation sends the outline of the page it is
 * leaving. Only the conversation opened by that request takes over the wire. */
export let handoffScreen = (
  doc: Document,
  at: string,
  form: FormData,
): void => {
  let request = String(form.get('request') || crypto.randomUUID())
  form.set('request', request)
  let id = crypto.randomUUID()
  attach(doc, id, form)
  remember(doc, at, request, id)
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
  form.set(
    'context',
    JSON.stringify({ screen: { id, summary: summaryOf(doc) } }),
  )
}

let remember = (doc: Document, at: string, request: string, id: string) => {
  try {
    doc.defaultView!.sessionStorage.setItem(
      handoffKey,
      JSON.stringify({ at, request, id }),
    )
  } catch { /* The summary still travels when tab storage is disabled. */ }
}

let resume = (doc: Document, at: string, request: string, joined: boolean) => {
  try {
    let tab = doc.defaultView!.sessionStorage
    let last = JSON.parse(tab.getItem(handoffKey) ?? 'null')
    if (last?.at == at && (joined || last.request == request)) {
      tab.removeItem(handoffKey)
      return screenId(last.id)
    }
  } catch { /* Optional across a navigation. */ }
}

/** The tab graph multiplexes subscriptions across stores. Screen requests
 * return directly from this Operator's store, only after a send or call.
 * A send from another page joins the person's one conversation, which opens
 * at the space's address under its own id, never the send's request:
 * `joined` says this page shows it, and takes over that send's screen. */
export let operatorScreen = (
  doc: Document,
  at: string,
  request: string,
  signal: AbortSignal,
  open?: (address: string, protocols: string[]) => WebSocket,
  joined = false,
) => {
  let previous = resume(doc, at, request, joined)
  let id = previous ?? crypto.randomUUID()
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
  if (previous) start()
  return {
    send: (form: FormData) => {
      start()
      attach(doc, id, form)
    },
    handoff: (request: string) => remember(doc, at, request, id),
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
