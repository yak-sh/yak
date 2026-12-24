// yaks.app's public pages: the home page, pricing, help, the legal pages and
// the style guide, each drawn from the kit's parts (@yaks/ui) in a frame of
// the site's (frame.tsx). Their words are the host's (copy.ts).
import { createElement as h, type FunctionComponent } from 'react'
import { markup as renderToString } from '@yaks/html'
import { createHash } from 'node:crypto'
import { DRAWING } from '@yaks/platform/drawing'
import type { Composition } from '@yaks/ui'
import type { Copy } from '@yaks/copy'
import { worded } from './copy.ts'
import { AcceptableUse } from './acceptable-use.tsx'
import { Churches } from './churches.tsx'
import { Clubs } from './clubs.tsx'
import { Cookies } from './cookies.tsx'
import { Games } from './games.tsx'
import { Help } from './help.tsx'
import { DESCRIBE, Home, StoryHome } from './home.tsx'
import { Operator } from './operator.tsx'
import { Organizations } from './organizations.tsx'
import { Pricing } from './pricing.tsx'
import { Privacy } from './privacy.tsx'
import { StyleGuide } from './style-guide.tsx'
import { Superpowers } from './superpowers.tsx'
import { Terms } from './terms.tsx'
import { Townships } from './townships.tsx'

// Each page that needs nothing of its host but words, by the file it is served
// from.
let FILES: Record<string, FunctionComponent> = {
  'index.html': StoryHome,
  // The Operator's home page, asking for a number or, until one can be
  // texted, an email (site.ts `drawn`).
  'operator.html': () => h(Operator, { by: 'text' }),
  'operator-email.html': () => h(Operator, { by: 'email' }),
  // The home page that leads with the app a visitor gets (home.tsx
  // `DESCRIBE`) and the audience landing pages (variant.ts).
  'build.html': () => h(Home, { pitch: DESCRIBE }),
  'churches.html': Churches,
  'organizations.html': Organizations,
  'townships.html': Townships,
  'games.html': Games,
  'clubs.html': Clubs,
  'superpowers.html': Superpowers,
  'pricing.html': Pricing,
  'help.html': Help,
  'terms.html': Terms,
  'privacy.html': Privacy,
  'cookies.html': Cookies,
  'acceptable-use.html': AcceptableUse,
}

// The site's files a page loads (its sheet, its scripts, the mascot) are
// yaks.app's, not the app's, so the app's pages name yaks.app as their base:
// they load the same files at its own address as at the apex, and its release
// holds none of them.
let based = (html: string) =>
  html.replace('<head>', '<head><base href="https://yaks.app/">')

/** The site as `site` draws it. */
export type Site = {
  /** Each page by the file it is served from. */
  PAGES: Record<string, FunctionComponent>
  /** A page's file, as a browser is sent it, naming its drawing
   * (@yaks/platform/drawing), with the words of `words` or of the site's copy.
   */
  page: (name: string, words?: Copy) => string
  /** The home app's pages, each by its file's name. Its copy.json is the
   * source of their words, and never drawn here. */
  drawn: () => Record<string, string>
}

/**
 * The site's pages, drawn with the words of `copy` and, on the style guide,
 * the kit as the host wears it.
 *
 * The drawing a page names is of its outline, never its words: a served page
 * is filled from the released copy, so a word saved on the page and carried
 * into git leaves the deploy's page and the release's one drawing.
 */
export let site = (
  { copy, worn }: { copy: Copy; worn: Composition },
): Site => {
  let PAGES: Record<string, FunctionComponent> = {
    ...FILES,
    'style-guide.html': () => h(StyleGuide, { worn }),
  }
  let page = (name: string, words = copy) => {
    let draw = () => renderToString(h(PAGES[name], {}))
    let html = worded(words, draw)
    let hash = createHash('sha256')
      .update(worded(copy, draw, { outline: true })).digest('hex').slice(0, 10)
    return `<!doctype html>\n${
      html.replace('<head>', `<head><meta name="${DRAWING}" content="${hash}">`)
    }\n`
  }
  let drawn = () =>
    Object.fromEntries(
      Object.keys(PAGES).map((name) => [name, based(page(name))]),
    )
  return { PAGES, page, drawn }
}
