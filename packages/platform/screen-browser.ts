/** Live Operator calls answered by the page that sent the message. @module */
import { type Answer, type Call, screenId } from '@yaks/extension/wire'
import { camera, report } from '@yaks/feedback/capture'
import { toBase64 } from '@yaks/fp'
import { redacted } from '@yaks/tracker/report'
import { wire } from '@yaks/sync/socket'
import { highlight } from '@yaks/ux/highlight'
import { readScreen, screenSummary } from '@yaks/ux/screen'
import { lending } from './operator-lend-browser.ts'

/** The same calls work in a chat page and in an app around a framed chat. */
export let screenAnswer = async (
  doc: Document,
  { id, tool, args }: Call['call'],
  { context, take }: {
    context?: () => unknown
    take?: (wait: number) => Promise<Blob | null>
  } = {},
): Promise<Answer['answer']> => {
  try {
    let ref = typeof args.ref == 'string' ? args.ref : undefined
    let missing = {
      id,
      error: 'That target is not on this page. Read the screen again.',
    }
    switch (tool) {
      case 'screen_read': {
        let screen = readScreen(doc, ref)
        if (!screen) return missing
        return {
          id,
          text: JSON.stringify({
            screen,
            context: !ref ? context?.() : undefined,
          }),
        }
      }
      case 'screen_highlight': {
        if (!ref) return missing
        let link = highlight(
          doc,
          ref,
          typeof args.note == 'string' ? args.note : undefined,
        )
        if (!link) return missing
        // An app preview can carry the person's access ticket.
        return {
          id,
          text: redacted(link) == link
            ? link
            : 'Highlighted on the private page.',
        }
      }
      case 'screen_screenshot': {
        // An explicit request can wait for a long page to paint. Leave
        // room for the image to travel back before the browser call expires.
        let image = await (take ?? camera(doc).take)(20_000)
        if (!image) return { id, error: 'The page could not draw this view.' }
        return {
          id,
          image: {
            mime: image.type,
            base64: toBase64(new Uint8Array(await image.arrayBuffer())),
          },
        }
      }
      default:
        return { id, error: 'Unknown screen tool.' }
    }
  } catch (error) {
    report(error, 'Operator screen ' + tool)
    return { id, error: 'The page could not answer this screen request.' }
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

let resume = (doc: Document, at: string, request: string) => {
  try {
    let tab = doc.defaultView!.sessionStorage
    let last = JSON.parse(tab.getItem(handoffKey) ?? 'null')
    if (last?.at == at && last.request == request) {
      tab.removeItem(handoffKey)
      return screenId(last.id)
    }
  } catch { /* Optional across a navigation. */ }
}

/** The tab graph multiplexes subscriptions across stores. Screen requests
 * return directly from this Operator's store, only after a send or call. */
export let operatorScreen = (
  doc: Document,
  at: string,
  request: string,
  signal: AbortSignal,
  open?: (address: string, protocols: string[]) => WebSocket,
) => {
  let previous = resume(doc, at, request)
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
