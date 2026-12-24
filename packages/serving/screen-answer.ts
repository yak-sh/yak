/** The Operator's screen calls, answered by the page that is read: a chat
 * page, an app around a framed chat (../operator/screen-browser.ts), or a walled draft
 * for the frame page around it (./framed-draft.ts). A failure throws, for
 * the caller to report where it reports. @module */
import type { Answer, Call } from '@yaks/extension/wire'
import { toBase64 } from '@yaks/fp'
import { redacted } from '@yaks/tracker/report'
import { highlight } from '@yaks/ux/highlight'
import { readScreen } from '@yaks/ux/screen'

/** `doc`'s answer to the call: its screen read with the page's `context`,
 * a highlight, or its picture by `take`. */
export let answerScreen = async (
  doc: Document,
  { id, tool, args }: Call['call'],
  { context, take }: {
    context?: () => unknown
    take: (wait: number) => Promise<Blob | null>
  },
): Promise<Answer['answer']> => {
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
      let image = await take(20_000)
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
}
