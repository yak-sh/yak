/**
 * `@yaks/release/draft-frame` — a draft's preview link as a signed-in writer
 * of its app opens it: a page of the platform's own, at the link's address,
 * that shows the draft in a frame filling the window and wears the app's
 * side-car beside it.
 *
 * The draft itself is walled (`@yaks/platform/installs` `SANDBOX`): its
 * document has no origin and carries no sign-in, so a side-car inside it could
 * not reach the person's chat. The frame page around it is the platform's
 * code alone, on the app's own origin, where the side-car's chat is the one
 * the live app's pages hold. What the draft's frame reports of its address
 * and title (public/location.js) becomes the page's own, so the address bar,
 * a reload and the chat's view of the page follow the draft as the person
 * moves through it.
 *
 * ```ts
 * import { draftFrame } from '@yaks/release/draft-frame'
 * import { assert } from '@std/assert'
 * let html = draftFrame({
 *   title: 'Messages',
 *   src: '/messages/~k3f9x2ab7q1z/lists',
 *   mount: '/messages/~k3f9x2ab7q1z/',
 *   draft: 'd',
 *   tags: '',
 * })
 * assert(html.includes('<iframe data-draft src="/messages/~k3f9x2ab7q1z/lists"'))
 * ```
 *
 * @module
 */
import { esc } from '@yaks/platform/escape'

export type Frame = {
  /** The app's title, until the draft's page says its own. */
  title: string
  /** The page of the draft the frame opens: the link's address as asked. */
  src: string
  /** The link's mount, `/<app>/~<code>/`: an address the frame reports
   * outside it is not the draft's, and the page's address stays. */
  mount: string
  /** The open draft's id, which the side-car tells the chat the page
   * shows; none for a link to a release. */
  draft?: string
  /** The side-car's tags (@yaks/platform/page-script, `frame`). */
  tags: string
  lang?: string
}

// What a draft may ask of the browser, as a released app's page may.
let ALLOW: string = [
  'camera',
  'microphone',
  'geolocation',
  'clipboard-read',
  'clipboard-write',
  'fullscreen',
  'display-capture',
  'autoplay',
  'screen-wake-lock',
  'web-share',
].join('; ')

let CSS = 'html,body{margin:0;height:100%;overflow:hidden;background:Canvas}' +
  'iframe{position:fixed;inset:0;width:100%;height:100%;border:0;' +
  'display:block;color-scheme:normal}'

// The draft's address and title become the page's, and where its controls
// stand is the corner's to keep off (corner.js `framed`). The frame answers
// from no origin at all, so its window, not its origin, says the message is
// its.
let FOLLOW = `;(() => {
  let frame = document.querySelector('iframe[data-draft]')
  let mount = frame.dataset.mount
  addEventListener('message', (event) => {
    if (event.source != frame.contentWindow) return
    let at = event.data && event.data['yak-location']
    let title = event.data && event.data['yak-title']
    if (typeof at == 'string') {
      try {
        let to = new URL(at, location.href)
        if (
          to.origin == location.origin && to.pathname.startsWith(mount) &&
          to.href != location.href
        ) history.replaceState(history.state, '', to.href)
      } catch {}
    }
    if (typeof title == 'string' && title.trim()) {
      document.title = title.trim().slice(0, 200)
    }
    let under = event.data && event.data['yak-beneath']
    if (Array.isArray(under)) {
      let box = (b) =>
        b && ['left', 'top', 'right', 'bottom'].every((side) =>
          Number.isFinite(b[side])
        )
      document.documentElement[Symbol.for('yaks.corner.beneath')] = under
        .filter((c) => c && box(c.rect) && box(c.pin)).slice(0, 500)
      dispatchEvent(new Event('yaks-corner-beneath'))
    }
  })
  frame.addEventListener('load', () => {
    if (document.activeElement == document.body) frame.focus()
  })
})()`

/** The frame page's whole document. */
export let draftFrame = (
  { title, src, mount, draft, tags, lang = 'en' }: Frame,
): string =>
  `<!doctype html><html lang="${esc(lang)}"${
    draft ? ` data-yak-draft="${esc(draft)}"` : ''
  }><head><meta charset="utf-8">` +
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
  `<meta name="robots" content="noindex"><title>${esc(title)}</title>` +
  `<style>${CSS}</style></head><body>` +
  `<iframe data-draft src="${esc(src)}" data-mount="${esc(mount)}" title="${
    esc(title)
  }" allow="${ALLOW}" allowfullscreen></iframe>` +
  `<script>${FOLLOW}</script>${tags}</body></html>`
