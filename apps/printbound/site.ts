// The site's door: every page a visitor reads and the files those pages
// name. The home page, the guides and the policies are drawn here from the
// kit's parts (site/); the studio's page, and the page a finished book is
// sent from (site/send.ts), are files the frame is set into.
// The app is private, so a visitor has only what this door hands over.
import { type ComponentChildren, h } from 'preact'
import type { Binding } from '@yaks/store'
import { address, root, signIn } from '@yaks/store/request'
import { stylesheets } from './look/links.ts'
import { draw, framed, type Framing, Head, pageFile } from './site/frame.ts'
import { Home, HomeHead } from './site/home.ts'
import { story, storybook } from './storybook.ts'
import { printPrices } from './offer.ts'
import { Guide, read } from './site/doc.ts'
import { Intake, MAKE, type Words } from './site/intake.ts'
import { SEND, Send } from './site/send.ts'
import pictureBook from './pages/make-a-picture-book-in-chatgpt.md' with {
  type: 'text',
}
import chatgptBook from './pages/print-your-chatgpt-book.md' with {
  type: 'text',
}
import assistants from './pages/print-from-chatgpt-or-claude.md' with {
  type: 'text',
}
import aiImages from './pages/can-you-print-ai-images.md' with { type: 'text' }
import terms from './pages/terms.md' with { type: 'text' }
import refund from './pages/refund.md' with { type: 'text' }
import privacy from './pages/privacy.md' with { type: 'text' }
import contact from './pages/contact.md' with { type: 'text' }

type Files = { fetch(path: string): Promise<Response> }

// The guide's Markdown is part of the same release as its renderer.
let guides = {
  'make-a-picture-book-in-chatgpt': pictureBook.replace('__STORY__', story()),
  'print-your-chatgpt-book': chatgptBook,
  'print-from-chatgpt-or-claude': assistants,
  'can-you-print-ai-images': aiImages,
  terms,
  refund,
  privacy,
  contact,
}

export let GUIDES = Object.keys(guides)

// A file handed over as it is kept, by the address it answers at.
let KEPT: Record<string, string> = {
  'favicon.svg': 'favicon.svg',
  'icon.png': 'icon.png',
  'og.png': 'og.png',
  'garden.js': 'garden.js',
  'copy.js': 'copy.js',
  'studio.ts': 'studio.ts',
  'send.ts': 'send.ts',
  'chat.ts': 'chat.ts',
  'book.ts': 'book.ts',
  'recovery.js': 'recovery.js',
  'spellbound.md': 'public/spellbound.md',
}
// One that names the app's own address, written in as it is handed over.
let ADDRESSED: Record<string, string> = {
  'llms.txt': 'text/plain',
  'sitemap.xml': 'application/xml',
  'robots.txt': 'text/plain',
}
// The fonts and pictures, and the platform's packages a compiled script reads.
let SHELVES = /^(fonts|img|__packages)\/[\w@.-]+(\/[\w@.-]+)*$/

let HTML = { 'content-type': 'text/html; charset=utf-8' }

let page = (html: string) =>
  new Response('<!doctype html>\n' + html, { headers: HTML })

// A page that is a file (site/frame.ts `framed`), as a browser is sent it.
// The studio's bar says whether its visitor is signed in, so no cache keeps
// it for another.
let filed = async (
  files: Files,
  base: string,
  name: string,
  framing: Framing = {},
) => {
  let file = await pageFile(files, name)
  if (file === null) return new Response('not found', { status: 404 })
  // Keep generated pack URLs intact and anchor any unpacked home entries.
  if (framing.homeHead) file = file.replaceAll('src="./', 'src="' + base)
  return new Response(framed(file, base, framing), {
    headers: framing.studio
      ? { ...HTML, 'cache-control': 'private, no-store' }
      : HTML,
  })
}

let interactive = (
  files: Files,
  base: string,
  path: string,
  head: string,
  description: string,
  content: ComponentChildren,
  script: string,
) =>
  filed(files, base, script + '.html', {
    homeHead: draw(base, h(Head, { base, path, head, description })),
    main: draw(base, content),
  })

export let intakePage = (
  files: Files,
  base: string,
  words?: Words,
  error?: string,
) =>
  interactive(
    files,
    base,
    MAKE,
    'We make your book · PrintBound',
    'Tell us who your picture book is for and what makes them special. Write the story with our AI, then order an illustrated hardcover.',
    h(Intake, { base, words, error }),
    error ? 'send' : 'chat',
  )

let answers: Record<
  string,
  (
    files: Files,
    base: string,
    request: Request,
    app?: Binding,
  ) => Response | Promise<Response>
> = {
  // Give the storefront the same compiled upload script as send-your-book.
  '': async (files, base, _, app) => {
    let { photosReady } = await import('./custom.ts')
    let photos = app && await photosReady(app).catch(() => false)
    return filed(files, base, 'home.html', {
      homeHead: draw(base, h(HomeHead, { base })),
      main: draw(base, h(Home, { base, photos })),
    })
  },
  studio: (files, base, request) =>
    filed(files, base, 'studio.html', {
      studio: true,
      signIn: request.headers.has('x-yak-person')
        ? undefined
        : signIn(address(request)),
    }),
  [MAKE]: (files, base) => intakePage(files, base),
  [SEND]: (files, base) =>
    interactive(
      files,
      base,
      SEND,
      'Send us your book’s PDF · PrintBound',
      'Upload the finished PDF of your book. We check every page by hand and email you the price, a preview of the printed book and a payment link.',
      h(Send, { base }),
      'send',
    ),
  ...Object.fromEntries(
    Object.entries(guides).map(([path, source]) => [
      path,
      (_files: Files, base: string) =>
        page(
          draw(base, h(Guide, { base, doc: read(printPrices(source)), path })),
        ),
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(ADDRESSED).map(([name, type]) => [
      name,
      async (files: Files, base: string) => {
        let file = await files.fetch('/public/' + name)
        if (!file.ok) return file
        return new Response(
          printPrices(await file.text()).replaceAll('__APP_BASE__', base)
            .replace(
              '__STORYBOOK__',
              storybook(),
            ),
          { headers: { 'content-type': type + '; charset=utf-8' } },
        )
      },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(KEPT).map(([name, path]) => [
      name,
      (files: Files) => files.fetch('/' + path),
    ]),
  ),
}

/** What the site answers a visitor, or null where the address is none of
 * its pages or files. The request is one `relative` made (@yaks/store/request). */
export let site = async (
  request: Request,
  env: { FILES: Files; APP?: Binding },
): Promise<Response | null> => {
  if (!['GET', 'HEAD'].includes(request.method)) return null
  // A doubled slash (`//terms`) names the same page.
  let path = new URL(request.url).pathname.replace(/\/{2,}/g, '/')
    .replace(/^\/|\/$/g, '').replace(/\.html$/, '')
  let view =
    /^studio\/(new(?:\/[a-f0-9-]{36})?|book\/[a-f0-9-]{36})$/i.test(path)
      ? 'studio'
      : path
  let answer = Object.hasOwn(answers, view)
    ? await answers[view](env.FILES, root(request).href, request, env.APP)
    : stylesheets.includes(path) || SHELVES.test(path) && !path.includes('..')
    ? await env.FILES.fetch('/' + path)
    : null
  return answer && request.method == 'HEAD'
    ? new Response(null, answer)
    : answer
}
