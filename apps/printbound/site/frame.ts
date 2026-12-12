/** What every page wears around what it says: the head a browser and an
 * engine read, the bar across the top and the foot. A page is drawn inside
 * `Page`; the studio, whose page is a file, takes `Top` and `Bottom` alone.
 *
 * Every link is written from the app's own address (`base`, ending in a
 * slash), so a page reads the same at printbound.net and under a space's
 * mount. A page is drawn to HTML by `draw`, which tells the kit's parts that
 * `base`'s host is the page's own site, so a link to it stays in the tab. */
import {
  type ComponentChildren,
  Fragment,
  type FunctionComponent,
  h,
} from 'preact'
import { renderToString } from 'preact-render-to-string'
import { Site } from '@yaks/markdown/site'
import { Button, Skip } from '@yaks/ui/parts'
import { styleLinks } from '../look/links.ts'
import { Foot, Mast, Wordmark } from './parts.ts'

/** PrintBound's name, linking home where it is given somewhere to go. */
export let Name: FunctionComponent<{ href?: string; size?: number }> = (
  { href, size = 48 },
) =>
  h(
    Wordmark,
    href ? { href, 'aria-label': 'PrintBound home' } : { as: 'span' },
    h(
      Wordmark.Mark,
      { 'aria-hidden': true },
      h(
        'svg',
        {
          viewBox: '0 0 72 64',
          width: size,
          height: size * 8 / 9,
          focusable: 'false',
        },
        h('path', {
          fill: '#ffd681',
          d: 'M38 3a15.6 15.6 0 1 0 15 20C39 29 29 13 38 3Z',
        }),
        h('path', {
          class: 'North',
          fill: '#fff3c4',
          d: 'M46 2q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10Z',
        }),
        h('path', {
          class: 'Dust',
          fill: '#ffd681',
          d: 'M14 12q.5 6 5 7-4.5.5-5 7-.5-6.5-5-7 4.5-1 5-7ZM60 16q.5 5 4.5 5.5-4 .5-4.5 5.5-.5-5-4.5-5.5 4-.5 4.5-5.5Z',
        }),
        h('path', {
          class: 'Leaves',
          fill: '#fff1c7',
          d: 'M10 30q15 2 24 13v10Q26 43 10 42ZM62 30q-15 2-24 13v10q8-10 24-11Z',
        }),
        h('path', {
          fill: '#efb65f',
          d: 'M4 38l3 1v6q13-.3 23 7Q18 48 4 49ZM68 38l-3 1v6q-13-.3-23 7 12-4 26-3Z',
        }),
        h('path', {
          fill: '#ffda89',
          d: 'M1 53q20-3 35 5 15-8 35-5v4q-20-3-35 6-15-9-35-6Z',
        }),
      ),
    ),
    h(Wordmark.Text, {}, 'Print', h(Wordmark.Bound, {}, 'Bound')),
  )

/** The bar across the top. The site's pages name the home page's bands; the
 * studio names the shelf, and to a visitor not signed in, where they sign in
 * (`signIn`) and come back to this page in this tab. */
export let Top: FunctionComponent<
  { base: string; studio?: boolean; signIn?: string }
> = ({ base, studio, signIn }) => {
  let to = (path = '') => base + path
  return h(
    Mast,
    {},
    h(
      Mast.Inner,
      {},
      h(Name, { href: to() }),
      studio
        ? h(
          Mast.Nav,
          { 'aria-label': 'Primary' },
          h(Mast.Link, { href: to('studio') }, 'Your books'),
          h(
            Mast.Link,
            { href: to('print-your-chatgpt-book') },
            'Printing guide',
          ),
          signIn && h(
            Button,
            { href: signIn, target: '_self', 'data-account': true },
            'Sign in to order',
          ),
        )
        : h(
          Mast.Nav,
          { 'aria-label': 'Primary' },
          h(Mast.Link, { href: to('#how') }, 'How it works'),
          h(Mast.Link, { href: to('#gifts') }, 'Gift ideas'),
          h(Mast.Link, { href: to('#proof') }, 'Sample book'),
          h(Mast.Link, { href: to('#pricing') }, 'Pricing'),
          h(
            Mast.Link,
            { mod: 'quiet', href: to('studio') },
            'Your books',
          ),
          h(
            Button,
            { mod: 'go', href: to('#start') },
            'Print your own',
          ),
        ),
    ),
  )
}

/** `node` as HTML, drawn on the site `base` is the address of. */
export let draw = (base: string, node: ComponentChildren): string =>
  renderToString(h(Site.Provider, { value: [new URL(base).hostname] }, node))

/** The foot. */
export let Bottom: FunctionComponent<{ base: string }> = ({ base }) => {
  let to = (path = '') => base + path
  return h(
    Foot,
    {},
    h(
      Foot.Inner,
      {},
      h(
        Foot.Brand,
        {},
        h(Name, { size: 45 }),
        h(
          Foot.Tag,
          {},
          'Custom picture books and books you bring us, printed and mailed to you.',
        ),
      ),
      h(
        Foot.Nav,
        { 'aria-label': 'Footer' },
        h('a', { href: to('#how') }, 'How it works'),
        h('a', { href: to('#gifts') }, 'Gift ideas'),
        h('a', { href: to('#pricing') }, 'Pricing'),
        h('a', { href: to('studio') }, 'Your books'),
        h('a', { href: to('make-your-book') }, 'Order a custom picture book'),
        h('a', { href: to('send-your-book') }, 'Send us a finished PDF'),
        h(
          'a',
          { href: to('make-a-picture-book-in-chatgpt') },
          'Make a picture book in ChatGPT',
        ),
        h('a', { href: to('print-your-chatgpt-book') }, 'Printing guide'),
        h(
          'a',
          { href: to('print-from-chatgpt-or-claude') },
          'Add PrintBound to your AI',
        ),
        h('a', { href: to('can-you-print-ai-images') }, 'Printing AI pictures'),
        h('a', { href: to('terms') }, 'Terms'),
        h('a', { href: to('privacy') }, 'Privacy'),
        h('a', { href: to('refund') }, 'Refunds'),
        h('a', { href: to('contact') }, 'Contact'),
      ),
      h(
        Foot.Legal,
        {},
        `© ${new Date().getFullYear()} PrintBound · Questions? `,
        h('a', { href: 'mailto:hello@printbound.net' }, 'hello@printbound.net'),
      ),
    ),
  )
}

/** What a page says of itself in its head. */
export type About = {
  /** the address the app is opened at, ending in a slash */
  base: string
  /** the tab's title */
  head: string
  description: string
  /** its place in the app: '' is the home page */
  path: string
}

// Both server-drawn pages and compiled HTML entries share metadata and fonts.
export let Head: FunctionComponent<About & { data?: unknown }> = (
  { base, head, description, path, data },
) => {
  let to = (path = '') => base + path
  let image = to('og.png')
  return h(
    Fragment,
    {},
    h('meta', { charset: 'utf-8' }),
    h('meta', {
      name: 'viewport',
      content: 'width=device-width, initial-scale=1',
    }),
    h('title', {}, head),
    description && h('meta', { name: 'description', content: description }),
    h('link', { rel: 'canonical', href: to(path) }),
    h('link', { rel: 'help', type: 'text/plain', href: to('llms.txt') }),
    h('meta', { property: 'og:type', content: 'website' }),
    h('meta', { property: 'og:site_name', content: 'PrintBound' }),
    h('meta', { property: 'og:title', content: head }),
    description &&
      h('meta', { property: 'og:description', content: description }),
    h('meta', { property: 'og:url', content: to(path) }),
    h('meta', { property: 'og:image', content: image }),
    h('meta', { name: 'twitter:card', content: 'summary_large_image' }),
    h('meta', { name: 'twitter:title', content: head }),
    description &&
      h('meta', { name: 'twitter:description', content: description }),
    h('meta', { name: 'twitter:image', content: image }),
    h('meta', { name: 'theme-color', content: '#0d1330' }),
    h('link', {
      rel: 'icon',
      href: to('favicon.svg'),
      type: 'image/svg+xml',
    }),
    ...['fraunces-latin', 'newsreader-latin'].map((font) =>
      h('link', {
        rel: 'preload',
        href: to(`fonts/${font}.woff2`),
        as: 'font',
        type: 'font/woff2',
        crossorigin: '',
      })
    ),
    styleLinks(to),
    data
      ? h('script', {
        type: 'application/ld+json',
        dangerouslySetInnerHTML: { __html: JSON.stringify(data) },
      })
      : null,
  )
}

/** A whole page: its head, the bar, what it says, the foot. */
export let Page: FunctionComponent<
  About & { children?: ComponentChildren; data?: unknown }
> = ({ base, head, description, path, data, children }) => {
  return h(
    'html',
    { lang: 'en' },
    h(
      'head',
      {},
      h(Head, { base, head, description, path, data }),
    ),
    h(
      'body',
      {},
      h(Skip, { href: '#main' }, 'Skip to content'),
      h(Top, { base }),
      children,
      h(Bottom, { base }),
    ),
  )
}

/** What a page that is a file has set into it where it marks: its
 * `<!--title-->`, the bar (`<!--mast-->`, the studio's saying whether its
 * visitor must sign in), `<!--main-->` and the foot. */
export type Framing = {
  title?: string
  studio?: boolean
  signIn?: string
  homeHead?: string
  main?: string
}

/** The page file `name` of the release (`files`): a page is a file so the
 * platform compiles the script it loads. Null when there is none. */
export let pageFile = async (
  files: { fetch(path: string): Promise<Response> },
  name: string,
): Promise<string | null> => {
  let file = await files.fetch('/' + name)
  if (file.ok) return await file.text()
  await file.body?.cancel()
  return null
}

/** A page file (`pageFile`), framed. */
export let framed = (
  file: string,
  base: string,
  { title = '', studio, signIn, main = '', homeHead = '' }: Framing = {},
): string => {
  // A compiled shell can already contain fallback sharing tags. Keep one
  // set from the actual storefront when its title and description arrive.
  if (homeHead) {
    file = file.replace(
      /<meta\s+(?:property="og:|name="twitter:)[^>]*>/gi,
      '',
    )
  }
  let set = (mark: string, html: string) => (page: string) =>
    page.replace(mark, () => html)
  return [
    set('<!--home-head-->', homeHead),
    set('<!--title-->', renderToString(h(Fragment, {}, title))),
    set(
      '<!--stylesheets-->',
      renderToString(styleLinks((path) => new URL(path, base).href)),
    ),
    set(
      '<!--mast-->',
      draw(
        base,
        h(
          Fragment,
          {},
          homeHead && h(Skip, { href: '#main' }, 'Skip to content'),
          h(Top, { base, studio, signIn }),
        ),
      ),
    ),
    set('<!--main-->', main),
    set('<!--foot-->', draw(base, h(Bottom, { base }))),
  ].reduce((page, fill) => fill(page), file)
}
