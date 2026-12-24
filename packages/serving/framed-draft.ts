/**
 * What a walled draft does for the frame page around it
 * (@yaks/platform/draft-frame), loaded by public/location.js from the draft
 * link's own `api/`: the page around it cannot draw it or read it, so the
 * draft draws itself (@yaks/feedback/svg-image, which a page with no origin
 * can read back), outlines its screen, answers the Operator's screen calls
 * on its own document, and says where its pinned controls stand, so the
 * corner keeps off them as it does on a live page (corner.js `pinned`).
 * Light on purpose: none of the painter a page with an origin uses.
 *
 * @module
 */
import type { Answer, Call } from '@yaks/extension/wire'
import { svgPicture } from '@yaks/feedback/svg-image'
import { screenSummary } from '@yaks/ux/screen'
import { answerScreen } from './screen-answer.ts'
import { pinned } from './corner.js'

export { screenSummary }

/** The part of the draft its person sees, as a JPEG. */
export let pageImage: (doc: Document) => Promise<Blob | null> = svgPicture

/** The draft's answer to an Operator's screen call the frame page passed
 * on, with the frame page's `context` for a whole read. */
export let answer = (
  doc: Document,
  call: Call['call'],
  context?: unknown,
): Promise<Answer['answer']> =>
  answerScreen(doc, call, {
    context: () => context,
    take: () => svgPicture(doc),
  })

type Box = { left: number; top: number; right: number; bottom: number }
let boxOf = ({ left, top, right, bottom }: Box): Box => ({
  left,
  top,
  right,
  bottom,
})

/** Where the draft's pinned controls stand on its screen, each with the box
 * of what holds it still: what the frame page's corner keeps off. */
export let beneath = (doc: Document): { rect: Box; pin: Box }[] => {
  let { controls } = pinned(doc.documentElement)
  let win = doc.defaultView!
  return controls(new Map())
    .filter(({ el, rect }: { el: Element; rect: DOMRect }) =>
      rect.width > 0 && rect.height > 0 &&
      win.getComputedStyle(el).visibility == 'visible'
    )
    .map(({ rect, pin }: { rect: DOMRect; pin: Element }) => ({
      rect: boxOf(rect),
      pin: boxOf(pin.getBoundingClientRect()),
    }))
}
