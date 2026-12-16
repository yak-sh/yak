/**
 * The picture and outline of a draft the frame page shows
 * (@yaks/platform/draft-frame). The draft is walled, so the page around it
 * cannot draw it or read it: the draft draws itself when its framer asks
 * (public/location.js), and answers with the picture and its screen's
 * outline. This is the side-car's camera on the frame page, in place of the
 * one that draws its own document (@yaks/feedback/capture `camera`).
 *
 * @module
 */
import { within } from '@yaks/fp'

/** What a camera gives the Operator's chat beside a message. */
export type Eye = {
  warm: () => Promise<void>
  take: (wait?: number) => Promise<Blob | null>
  /** The outline of what the page shows, where the camera reads it. */
  summary?: () => Promise<string>
}

type Look = { image: Blob | null; summary: string }

/** The frame page's draft frame, if this is one. */
export let draftFrameOf = (doc: Document) =>
  doc.querySelector<HTMLIFrameElement>('iframe[data-draft]')

/** A camera that asks `frame` to draw itself. A picture and an outline asked
 * together are one drawing. */
export let frameCamera = (frame: HTMLIFrameElement, wait = 3000): Eye => {
  let win = frame.ownerDocument.defaultView!
  let asked: Promise<Look> | undefined
  let ask = (id: string) =>
    new Promise<Look>((resolve) => {
      let heard = (event: MessageEvent) => {
        if (
          event.source != frame.contentWindow ||
          event.data?.['yak-picture'] != id
        ) return
        win.removeEventListener('message', heard)
        let { image, summary } = event.data
        resolve({
          image: image instanceof Blob && image.type == 'image/jpeg'
            ? image
            : null,
          summary: typeof summary == 'string' ? summary : '',
        })
      }
      win.addEventListener('message', heard)
      frame.contentWindow?.postMessage({ 'yak-picture': id }, '*')
    })
  let look = (ms = wait) =>
    asked ??= within(ask(crypto.randomUUID()), ms)
      .then((seen) => seen ?? { image: null, summary: '' })
      .finally(() => asked = undefined)
  return {
    // An empty ask loads the draft's painter without drawing.
    warm: () => {
      frame.contentWindow?.postMessage({ 'yak-picture': '' }, '*')
      return Promise.resolve()
    },
    take: async (ms) => (await look(ms)).image,
    summary: async () => (await look()).summary,
  }
}
