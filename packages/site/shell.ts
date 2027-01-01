// The site's own chrome for a page the worker draws rather than serves out of
// public/: the head an engine and a model read, the header, the footer, and
// the response they are wrapped in. It was the gallery's alone until the
// documentation pages needed the same thing (T-37752), and two copies of a
// header is how a visitor ends up on a page that is a little bit not the site.
//
// The nav is the same places on every page of this site or it is not a
// nav (site_test.ts), and the footer the same seven. A drawn page says them
// exactly as the files say them.
import { createElement as h, type ReactElement } from 'react'
import { esc } from '@yaks/html/escape'
import { markup } from '@yaks/html'
import { apex, type Host } from '@yaks/platform/host'
import { asset } from '@yaks/platform/site-assets'
import { links, styleHint } from './sheets.ts'
import { importMap } from './page-imports.ts'
import { island } from '@yaks/dashboard/site-nav'
import { SiteHeader } from '@yaks/dashboard/site-header'
import type { Copy } from '@yaks/copy'
import { said, worded } from './pages/copy.ts'
import { Idle } from './mascot.ts'
import { tags as previewTags } from '@yaks/platform/link-preview'

let SHEET = 'style.css'

// What every drawn page wears in its head, in the shape the file pages wear it
// (@yaks/site pages/frame.tsx, site_test.ts): the title and the line, the canonical, the
// Open Graph pair a link unfurls with, and the site's own stylesheet.
export let head = (
  env: Host,
  title: string,
  description: string,
  at: string,
  index = true,
  image?: string,
) =>
  `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="color-scheme" content="light dark">
${
    index
      ? ''
      : '<meta name="robots" content="noindex">\n'
  }<link rel="canonical" href="${esc(at)}">
${previewTags(env, { title, description, at, image })}
<link rel="apple-touch-icon" href="${asset(env, 'apple-touch-icon.png')}">
${importMap((name) => asset(env, name))}
${links(env, SHEET, { beforeSheet: island(asset(env, '_ready.js')) })}
<script src="${asset(env, 'idle.js')}" async></script>
<script type="module" src="${asset(env, 'away.js')}" data-home="${
    esc(apex(env))
  }"></script>`

// The yak at the site's top and foot (mascot.ts `Idle`).
let yak = markup(h(Idle, { className: 'Yak Yak-small' }))

/** The site's header, in the words of `copy`. */
export let topped = (copy: Copy): string =>
  worded(copy, () =>
    markup(h(SiteHeader, {
      mark: h(Idle, { className: 'Yak Yak-small' }),
      text: (key) => ({ children: said(key) }),
      attr: (name, key) => ({ [name]: said(key) }),
    })))

export let foot: string = `<footer class="Foot">
${yak}
<p>yaks.app · Yak Shaving LLC</p>
<ul class="Foot_Links">
<li><a class="Foot_Link" href="/help">Help</a></li>
<li><a class="Foot_Link" href="/docs">Documentation</a></li>
<li><a class="Foot_Link" href="/pricing">Pricing</a></li>
<li><a class="Foot_Link" href="/terms">Terms</a></li>
<li><a class="Foot_Link" href="/privacy">Privacy</a></li>
<li><a class="Foot_Link" href="/acceptable-use">Acceptable use</a></li>
<li><a class="Foot_Link" href="/cookies">Cookies</a></li>
</ul>
</footer>`

export let html = (body: string, status = 200): Response =>
  new Response(`<!doctype html>\n<html lang="en">\n<head>\n${body}\n`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })

/** A drawn page: its `head` and what the page adds to it, then the site's
 * header, the page's `main` (a tree, rendered here, or its markup) and the
 * footer. `top` is the header (`topped`). `body` is the body's own class. With `preload` (the host used to
 * draw the head), the response asks for the stylesheet before parsing. */
export let drawnUnder = (top: string) =>
<P>(
  heads: string,
  main: ReactElement<P> | string,
  { status = 200, body = '', preload }: {
    status?: number
    body?: string
    preload?: Host
  } = {},
): Response => {
  let page = html(
    `${heads}\n</head>\n<body${body ? ` class="${body}"` : ''}>\n${top}\n${
      typeof main == 'string' ? main : markup(main)
    }\n${foot}\n</body>\n</html>`,
    status,
  )
  if (preload) page.headers.append('link', styleHint(asset(preload, SHEET)))
  return page
}

/** A page drawn under one header ({@link drawnUnder}), as a host lends it. */
export type Drawn = ReturnType<typeof drawnUnder>
