/** @jsxImportSource react */
// What every page of the site wears around what it says: the head an engine
// and a model read, the header with its nav, and the footer. A page is drawn
// from these and the kit's parts (@yaks/ui) as the deploy writes it into
// public/ (mod.ts), so the eight pages say the nav and the footer once.
//
// The nav is the same places on every page (site_test.ts); the page a link
// names marks it with aria-current, and the home page marks the name instead.
// A stranger reads Sign in and a Sign up button; signed in, a person reads a
// Dashboard button where they are: the page leaves with it (sheets.ts
// `sheeted`). The mark in both is the seated yak,
// idling (mascot.ts `Idle`, idle.js); the home page's hero is its own.
import type { ReactElement, ReactNode } from 'react'
import type { CopyJSON } from '@yaks/serving/page-copy'
import { SiteHeader } from '@yaks/dashboard/site-header'
import { Address } from '@yaks/ui'
import { url } from '@yaks/platform/host'
import {
  PLATFORM_BACKGROUND,
  PLATFORM_DARK_BACKGROUND,
} from '@yaks/serving/woven'
import { Idle } from '../mascot.ts'
import { fields } from '@yaks/platform/link-preview'
import { attr, json, said, text } from './copy.ts'

let SITE: string = url({})

// Home stays mounted when the Operator takes over the document's address.
export let SiteYak = ({ className }: { className: string }): ReactElement => (
  <Idle className={className} base={SITE} />
)

/** A space's address, the name in it a person's own:
 * <Yours /> is yourname.yaks.app. */
export let Yours = (
  { name = 'yourname', path = '', ...rest }: {
    name?: string
    path?: string
    [x: string]: unknown
  },
): ReactElement => (
  <Address {...rest}>
    <Address.Name>{name}</Address.Name>.yaks.app{path}
  </Address>
)

// A meta tag by its name: Open Graph's are properties.
let Meta = (
  { name, ...rest }: { name: string; [x: string]: unknown },
): ReactElement => (
  <meta
    {...{ [name.startsWith('og:') ? 'property' : 'name']: name }}
    {...rest}
  />
)

// A preview field's content: a title says the page's name and a description
// its description, each by its key; the rest are as given.
let words = (
  field: string,
  page: string,
  value: string,
): Record<string, string> =>
  /title$/.test(field)
    ? attr('content', `${page}.name`)
    : /description$/.test(field)
    ? attr('content', `${page}.description`)
    : { content: value }

let Head = (
  { page, path, robots, sheet = 'style.css', children }: {
    page: string
    path: string
    robots?: string
    sheet?: string
    children?: ReactNode
  },
): ReactElement => (
  <head>
    <meta charSet='utf-8' />
    <meta name='viewport' content='width=device-width, initial-scale=1' />
    <title {...text(`${page}.title`)} />
    <meta name='color-scheme' content='light dark' />
    {path == '/' && (
      <>
        <link rel='manifest' href='/manifest.webmanifest' />
        <meta name='mobile-web-app-capable' content='yes' />
        <meta name='apple-mobile-web-app-capable' content='yes' />
        <meta
          name='apple-mobile-web-app-status-bar-style'
          content='default'
        />
        <meta
          name='theme-color'
          media='(prefers-color-scheme: light)'
          content={PLATFORM_BACKGROUND}
        />
        <meta
          name='theme-color'
          media='(prefers-color-scheme: dark)'
          content={PLATFORM_DARK_BACKGROUND}
        />
      </>
    )}
    <link rel='canonical' href={SITE + path} />
    {robots && <meta name='robots' content={robots} />}
    {Object.entries(fields({}, {
      title: said(`${page}.name`),
      description: said(`${page}.description`),
      at: SITE + path,
    })).map(([k, v]) => <Meta key={k} name={k} {...words(k, page, v)} />)}
    <meta property='og:image:width' content='1200' />
    <meta property='og:image:height' content='630' />
    <meta property='og:image:alt' {...attr('content', 'frame.alt')} />
    <meta property='og:locale' content='en_US' />
    <meta name='twitter:image:alt' {...attr('content', 'frame.alt')} />
    <link rel='apple-touch-icon' href='apple-touch-icon.png' />
    <link rel='stylesheet' href={sheet} />
    {
      /* React lifts an async script to the top of the head, ahead of the error
      reporter that takes the sheet's place (@yaks/site/sheets), unless it has
      a load handler, which is never written to the page. */
    }
    <script src='idle.js' async onLoad={() => {}} />
    <script type='module' src='away.js' />
    {children}
  </head>
)

let FOOT = [
  'blog',
  'help',
  'docs',
  'pricing',
  'terms',
  'privacy',
  'acceptable-use',
  'cookies',
]

let Foot = (): ReactElement => (
  <footer className='Foot'>
    <SiteYak className='Yak Yak-small' />
    <p {...text('frame.foot.by')} />
    <ul className='Foot_Links'>
      {FOOT.map((name) => (
        <li key={name}>
          <a
            className='Foot_Link'
            href={`/${name}`}
            {...text(`frame.foot.${name}`)}
          />
        </li>
      ))}
    </ul>
  </footer>
)

/** The site frame for a public file whose own renderer supplies its head. */
export let StaticPage = ({ head, children }: {
  head: ReactNode
  children: ReactNode
}): ReactElement => (
  <html lang='en'>
    <head>{head}</head>
    <body>
      <SiteHeader
        mark={<SiteYak className='Yak Yak-small' />}
        text={text}
        attr={attr}
      />
      <main>{children}</main>
      <Foot />
    </body>
  </html>
)

/** A page of the site: `copy` is the key its snippets are under in the copy
 * (copy.ts), where `name` is what it is called where it is linked, `title`
 * its tab's and `description` what a preview says of it. `path` is its
 * address, `kind` the body class its frame is asked for by (style.css), and
 * `head` what its head carries besides (its scripts, its structured data).
 * `before` is laid first in its body, under its header (the home page's
 * sky), and `after` last. A page that names no kind is prose in the reading
 * column. */
export let Page = (
  {
    copy,
    path,
    kind,
    robots,
    head,
    before,
    after,
    foot,
    sheet,
    sections,
    dates = true,
    children,
  }: {
    copy: string
    path: string
    kind?: string
    robots?: string
    sheet?: string
    sections?: string[]
    head?: ReactNode
    before?: ReactNode
    after?: ReactNode
    foot?: ReactNode
    dates?: boolean
    children: ReactNode
  },
): ReactElement => (
  <html lang='en'>
    <Head page={copy} path={path} robots={robots} sheet={sheet}>
      {head}
    </Head>
    <body className={kind}>
      {before}
      <SiteHeader
        path={path}
        sections={sections}
        mark={<SiteYak className='Yak Yak-small' />}
        text={text}
        attr={attr}
      />
      <main className={kind ? 'Page' : 'Page Prose'}>{children}</main>
      {foot ?? <Foot />}
      {dates && <script type='module' src='_dates.js' />}
      {after}
    </body>
  </html>
)

/** Structured data, as a script an engine reads. */
export let Data = ({ of }: { of: CopyJSON }) => (
  <script
    type='application/ld+json'
    data-yak-copy-json={JSON.stringify(of)}
    dangerouslySetInnerHTML={{ __html: json(of) }}
  />
)
