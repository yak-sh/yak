// Public-page contracts: shared navigation, valid jumps, documented
// components, plan allowances that agree with the metering code, and the head
// furniture an engine or a model reads — title, description, canonical, Open
// Graph, JSON-LD — against the lists seo.ts builds `/sitemap.xml`,
// `/robots.txt` and `/llms.txt` from (T-34288).
//
// Served pages hold no comments, since view-source shows them, so their notes
// live here. The home page's prices are meter.ts PRICE: a price change is that
// line, the prices in apps/home/copy.json and the Stripe price id in
// wrangler.toml. It says no
// `sameAs` because yaks.app has no profile elsewhere to name. Each FAQ answer in
// help.html's JSON-LD is the first paragraph of the section it names, verbatim,
// with the list that paragraph opens.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import { parseHTML } from 'linkedom'
import { REPLY_TO } from './mail.ts'
import {
  AWAKE,
  BUDGET,
  CURRENCY,
  FILE_PRICE,
  FILES,
  FREE,
  LETTERS,
  NAMES,
  PLUS,
  PRICE,
  PRO,
  PRO_GRANT,
  SECONDS,
  STARTER,
  STORES_MORE,
  SUBSCRIBED,
  type Tier,
  YEARLY,
} from '@yaks/platform/plans'
import { size } from '@yaks/fp'
import { count } from '@yaks/text/money'
import { plans as refused } from '@yaks/platform/standing'
import { GET_PLAN, installAt } from '@yaks/platform/routes'
import { DEEPGRAM } from '@yaks/speech'
import * as townships from './site/townships.tsx'
import { sheeted } from './sheets.ts'
import { top } from './shell.ts'
import { kitSheets, WORN } from './sheet-assets.ts'
import { CAP } from './invite.ts'
import { CODE_NOTE } from '@yaks/platform/signin'
import { START } from './newcomer.ts'
import { quoted } from './sell.ts'
import { rate } from '@yaks/platform/fee'
import { DRAWN, MARKDOWN } from '../../plugins/yaks-app/docs.ts'
import { docFile } from '../../plugins/yaks-app/files.ts'
import { page as galleryPage } from './gallery.ts'
import { INTEGRATIONS, page as integrationsPage } from './integrations.ts'
import { PAGES, uriOf, WHOLE } from '../../plugins/yaks-app/guide.ts'
import { askEmail } from './signin-pages.ts'
import { doors } from '@yaks/platform/agent-guide'
import { paymentView } from '@yaks/platform/payment-view'
import { createElement as h, Fragment } from 'react'
import { markup } from './html.ts'
import * as site from './site/mod.ts'
import { said as copied } from './site/copy.ts'
import {
  ADDRESSES,
  CLOSED,
  CONNECTOR,
  CRAWLERS,
  GALLERY,
  llms,
  RENDERED,
  robots,
  said,
  security,
  SITE,
  SITE_URL,
  sitemap,
} from './seo.ts'

// Immutable public fixtures are loaded once, before any contract runs: a page
// of the site as the deploy draws it (site/mod.ts), any other file as kept.
let texts = new Map<string, string>([
  [
    '_layout.css',
    Deno.readTextFileSync(
      new URL('../../packages/platform/home/layout.css', import.meta.url),
    ),
  ],
  [
    'docs/technical.md',
    Deno.readTextFileSync(docFile('/docs/technical.md')),
  ],
])
let read = (name: string): string => {
  if (!texts.has(name)) {
    texts.set(
      name,
      site.PAGES[name]
        ? site.page(name)
        : Deno.readTextFileSync(new URL(`./public/${name}`, import.meta.url)),
    )
  }
  return texts.get(name)!
}
// And as a browser reads it.
let documents = new Map<string, Document>()
let parsed = (name: string): Document => {
  if (!documents.has(name)) {
    documents.set(name, parseHTML(read(name)).document as unknown as Document)
  }
  return documents.get(name)!
}

// The technical page is markdown under the documentation now (docs.ts,
// T-37793), drawn at /docs/technical like every page of it, so what is left
// here is the site's own HTML files.
let pages = [
  'index.html',
  'churches.html',
  'organizations.html',
  'townships.html',
  'games.html',
  'help.html',
  'pricing.html',
  'terms.html',
  'privacy.html',
  'acceptable-use.html',
  'cookies.html',
]

let branded = [...pages, 'style-guide.html']
for (let name of [...branded, 'style.css', 'connector.svg']) {
  read(name)
}
for (let name of branded) parsed(name)
let images = new Map([
  'og.png',
  'yak.webp',
  'favicon-32.png',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'connector-512.png',
  'yaks-app.png',
].map((
  name,
) => [name, Deno.readFileSync(new URL(`./public/${name}`, import.meta.url))]))

test('every page wears the raster yak', () => {
  for (let page of branded) {
    let html = read(page)
    let document = parsed(page)
    // The favicon comes with the sheet's links, as the page leaves.
    assert(
      parseHTML(sheeted(html, {}).body).document.querySelector(
        'link[rel="icon"][type="image/png"][sizes="32x32"]',
      )?.getAttribute('href')?.match(/\/favicon-32\.png$/),
      `${page} has no PNG favicon`,
    )
    assert(
      document.querySelector('link[rel="apple-touch-icon"]')
        ?.getAttribute('href')?.match(/^\/?apple-touch-icon\.png$/),
      `${page} has no home-screen icon`,
    )
    assert(!html.includes('yak.svg'), `${page} still uses the old drawing`)
    // The seated yak idles in the footer and in the header or story hero.
    // The games page has both a header mark and a story hero.
    let marks = document.querySelectorAll(
      '.Top_Name img[data-idle], .Hello_Yak img[data-idle], .Foot img[data-idle]',
    )
    assertEquals(marks.length, page == 'games.html' ? 3 : 2, page)
    assert(
      document.querySelector('script[src="idle.js"]'),
      `${page} has no idle.js`,
    )
  }
})

test('the retained site mascots keep their asset origin when the Operator takes the address', () => {
  let at = new URL('/ada/operator', SITE_URL)
  for (
    let page of [
      ...branded,
      'build.html',
      'operator.html',
      'operator-email.html',
    ]
  ) {
    let marks = parsed(page).querySelectorAll('img[data-idle]')
    assert(marks.length, page)
    for (let img of marks) {
      let src = img.getAttribute('src')!
      let set = img.getAttribute('srcset') ?? img.getAttribute('srcSet')
      assert(set, page)
      let candidates = set.split(', ')
      for (let file of [src, ...candidates.map((s) => s.split(' ')[0])]) {
        let address = new URL(file, at)
        assertEquals(address.origin, at.origin, page)
        assertMatch(
          address.pathname,
          /^\/mascot\/idle-rest-128(?:-[13]x)?\.webp$/,
          page,
        )
      }
    }
  }
})

// An icon meant for a home screen carries no ground, and one meant to sit on
// a page carries its own: clear is an alpha channel (color type 4 or 6) or a
// palette with transparent entries (tRNS).
let png = (name: string, width: number, height: number, clear = true) => {
  let bytes = images.get(name)!
  assertEquals([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  let view = new DataView(bytes.buffer, bytes.byteOffset)
  assertEquals([view.getUint32(16), view.getUint32(20)], [width, height], name)
  let alpha = [4, 6].includes(bytes[25]) ||
    new TextDecoder('latin1').decode(bytes).includes('tRNS')
  assertEquals(alpha, clear, `${name} has the wrong transparency`)
}

// A lossy WebP with alpha is VP8X, its alpha flag set, and its canvas size
// stored less one in 24 bits each.
let webp = (name: string, width: number, height: number) => {
  let bytes = images.get(name)!
  let text = new TextDecoder('latin1').decode(bytes.slice(0, 16))
  assertEquals([text.slice(0, 4), text.slice(8, 16)], ['RIFF', 'WEBPVP8X'])
  assert(bytes[20] & 0x10, `${name} has no alpha`)
  let size = (at: number) =>
    1 + (bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16)
  assertEquals([size(24), size(27)], [width, height], name)
}

test('the yak exports have their intended sizes and transparency', () => {
  // The opaque share card is not the yak alone: 1200×630 is what
  // every unfurler crops to, and og.svg beside it is what it is drawn from.
  png('og.png', 1200, 630, false)
  webp('yak.webp', 384, 384)
  png('favicon-32.png', 32, 32)
  png('apple-touch-icon.png', 180, 180)
  png('icon-192.png', 192, 192)
  png('icon-512.png', 512, 512)
})

// The connector's own square (T-34415): the picture a connector form takes and
// the one `serverInfo.icons` names. Both addresses in CONNECTOR are files that
// exist, and the SVG carries its own bytes — an `<img>` loads nothing a
// referenced SVG points at, so an external `href` here would render an empty
// tile in every client that reads it.
test('the connector icon is square, self-contained and on the ground', () => {
  png('connector-512.png', 512, 512, false)
  let svg = read('connector.svg').replace(/<!--[^]*?-->/g, '')
  assertStringIncludes(svg, 'viewBox="0 0 512 512"')
  for (let el of svg.matchAll(/<image[^>]*>/g)) {
    assertStringIncludes(el[0], 'href="data:image/png;base64,')
    assertEquals(/href="(?!data:)/.test(el[0]), false)
  }
  for (let icon of CONNECTOR.icons) {
    let file = new URL(
      `./public/${icon.src.slice(SITE_URL.length + 1)}`,
      import.meta.url,
    )
    assert(
      Deno.statSync(file).size > 0,
      `${icon.src} is not a file in public/`,
    )
  }
  assertEquals(CONNECTOR.icons.map((i) => i.sizes), [['any'], ['512x512']])
})

// An extensionless link: the assets door serves `terms.html` for `/terms`
// and redirects the other spelling, so the pages link the short one.
let links = (html: string) =>
  [...html.matchAll(/<a\b[^>]*href="(\/[a-z-]+)"[^>]*>/g)].map((m) => m[1])

// The seven places the footer names, on every page of this site and on every
// page the worker draws (shell.ts `foot`).
let FOOT = [
  '/help',
  '/docs',
  '/pricing',
  '/terms',
  '/privacy',
  '/acceptable-use',
  '/cookies',
]

test('every jump names a section on its own page', () => {
  for (let page of branded) {
    let html = read(page)
    let ids = new Set(
      [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]),
    )
    let jumps = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
    if (['index.html', 'help.html', 'style-guide.html'].includes(page)) {
      assert(jumps.length, `${page} has no jump navigation`)
    }
    for (let j of jumps) assert(ids.has(j), `${page}: #${j} names no section`)
  }
})

// Every part the pages wear (sheet-assets.ts WORN) has an example in the
// style guide, in every element and variant the Clover skin draws it in (the
// kit's own where Clover leaves it alone), and so has every component of the
// site's own stylesheet. The guide shows the kit's parts by their own
// specimens (@yaks/ui `Worn`), so a variant Clover draws and no specimen
// shows is the kit's to add.
let classes = (css: string) =>
  [...css.matchAll(/\.([A-Z][\w-]*)/g)].map((m) => m[1])

let drawn = async () =>
  (await kitSheets()).flatMap(([name, css]) =>
    name != 'base' && WORN.includes(name)
      ? classes(css).filter((c) =>
        c == name || c.startsWith(`${name}_`) || c.startsWith(`${name}-`)
      )
      : []
  )

test('the style guide demonstrates every shared component', async () => {
  let own = read('_layout.css').replace(/\/\*[\s\S]*?\*\//g, '')
    .split('@layer components {')[1].split('@layer sections {')[0]
  let components = new Set([...classes(own), ...await drawn()])
  let examples = new Set(
    [...read('style-guide.html').matchAll(/class="([^"]+)"/g)]
      .flatMap((m) => m[1].split(/\s+/)),
  )
  assert(components.size > 0)
  for (let name of components) {
    assert(examples.has(name), `No example of .${name}`)
  }
})

// Story pages have a shorter bar and link to their own pricing section.
// Other pages link to /pricing. A stranger reads Sign in and Sign up, both to
// the sign-in card; a person signed in reads "Dashboard" there instead, on
// every page as it leaves.
test('the home nav links to its sections and other pages share their nav', () => {
  let want = [
    '/#how',
    '/gallery',
    '/pricing',
    '/docs',
    '/login',
    '/login',
    '/manage',
  ]
  let drawn = [...parseHTML(top).document.querySelectorAll('.Nav a')]
  assertEquals(drawn.map((a) => a.getAttribute('href')), want)
  for (let page of branded) {
    let { document } = parseHTML(sheeted(read(page), {}).body)
    let nav = [...document.querySelectorAll('.Nav a')]
    assert(nav.length, `${page} has no nav`)
    let home = ['/gallery', '#cost', '/docs', '/login', '/login', '/manage']
    let current = document.querySelector('.Top [aria-current="page"]')
    if (page == 'index.html' || page == 'pricing.html') {
      assertEquals(
        current?.getAttribute('href'),
        page == 'index.html' ? '/' : '/pricing',
      )
    }
    assertEquals(
      nav.map((a) => a.getAttribute('href')),
      page == 'index.html' || page == 'games.html' ? home : want,
      page,
    )
    assertEquals(
      document.querySelector('.Nav_Open')?.textContent,
      'Dashboard',
      page,
    )
  }
})

test('an older home release still offers the signed-in link', () => {
  let previous = read('index.html')
    .replace('class="AppShell_Bar Top"', 'class="Top"')
    .replace(/<a [^>]*class="[^"]*Nav_Open[^"]*"[^>]*>[^<]*<\/a>/, '')
  let { document } = parseHTML(sheeted(previous, {}).body)
  assertEquals(document.querySelectorAll('.Nav_Open').length, 1)
  assertEquals(
    document.querySelector('.Nav_Open')?.getAttribute('href'),
    '/manage',
  )
})

// One rule says how wide a page is (T-37785): the header, the document and
// the footer all read --measure/--side/--aside, and a page kind asks for them
// on its own <body>. A frame class left on a <main> is exactly the bug this
// replaced — it sized the document and left the furniture around it at some
// other width — so the mains carry the frame and nothing else.
test('the frame is asked for on the body, above what it frames', () => {
  let css = read('_layout.css')
  assertStringIncludes(css, '  .Top,\n  .Page,\n  .Foot {\n    width: min(')
  assert(!css.includes('.Top-home'), 'the header still has a width of its own')
  for (let page of branded) {
    let html = read(page)
    // A page that names a kind on its body is framed by that kind; one that
    // names none is prose in the reading column. .Prose is a voice, not a
    // frame, so it stays on what it dresses.
    let kind = /<body class="([^"]+)">/.exec(html)?.[1]
    assertEquals(
      [...html.matchAll(/<main class="([^"]*)">/g)].map((m) => m[1]),
      [kind ? 'Page' : 'Page Prose'],
      page,
    )
  }
})

// What the pages sell is what the code holds a space to (T-33688). The two
// allowances live in one place — @yaks/platform/plans `LETTERS`, which the send
// door and the standing line both read — so a page quoting a number nothing
// enforces is exactly the copy this test exists to prevent: it was pulled once
// for saying "100 emails per month" of a platform that could not send one at all.
let flat = (html: string) => html.replace(/\s{2,}|[^\S ]/g, ' ')

// The plans in the order every page shows them, and what each holds a space to.
let TIERS = ['free', 'plus', 'pro'] as const
let LIMITS = { free: FREE, plus: PLUS, pro: PRO }
// A signed-in plan card with nothing on sale: what it says, not what it sells.
let UNSOLD = { plus: [], pro: [] }

// The signed-in plan card of dana's space on `tier`.
let planCard = (tier: Tier) =>
  flat(markup(h(
    Fragment,
    null,
    paymentView(
      {
        person: 'p',
        view: 'billing',
        space: { eid: 'e', slug: 'dana', title: '' },
        apex: 'yaks.app',
      },
      {
        plan: { tier, ends: '', known: tier != 'free', sold: UNSOLD },
      },
    ),
  )))

// The copy each tier's allowances should read as, off the meter's own numbers.
let allowance = (tier: Tier) => {
  let limits = LIMITS[tier]
  return {
    apps: limits.apps == null ? 'Unlimited apps' : `${limits.apps} apps`,
    visitors: 'Unlimited visitors',
    data: `${size(limits.bytes)} of app data`,
    emails: `${count(LETTERS[tier])} emails per month`,
    ...(FILES[tier] == null
      ? {}
      : { files: `${size(FILES[tier])} of photos and files` }),
  }
}
let allowances = Object.fromEntries(TIERS.map((t) => [t, allowance(t)]))

test('the plan pages carry the email allowance the code enforces', () => {
  let free = allowances.free.emails
  let plus = allowances.plus.emails
  // The technical page is markdown and says the same two numbers, which is
  // the point of the rule it is written under: read off the code, never
  // invented (public/docs/technical.md).
  for (let page of ['index.html', 'pricing.html', 'docs/technical.md']) {
    let html = flat(read(page))
    assert(html.includes(free), `${page} does not say ${free}`)
    assert(html.includes(plus), `${page} does not say ${plus}`)
  }
})

// The plan cards each page shows: the home page prices a space in brief and
// the pricing page in full, and both show every plan.
let CARDS: Record<string, Tier[]> = {
  'index.html': [...TIERS],
  'build.html': [...TIERS],
  'pricing.html': [...TIERS],
}
let cardOf = (tier: Tier) =>
  tier == 'free' ? '.Plan:not(.Plan-plus):not(.Plan-pro)' : `.Plan-${tier}`

test('the plan cards and every offer carry the meter allowances', () => {
  for (let [page, tiers] of Object.entries(CARDS)) {
    let { document } = parseHTML(read(page))
    assertEquals(document.querySelectorAll('.Plan').length, tiers.length, page)
    for (let tier of tiers) {
      let card = document.querySelector(cardOf(tier))!
      for (let text of Object.values(allowances[tier])) {
        assertStringIncludes(flat(card.textContent!), text, `${page}: ${tier}`)
      }
    }
  }
  let [doc] = ld(read('index.html'))
  let { offers } = doc['@graph'].find((n: { '@type': string }) =>
    n['@type'] == 'SoftwareApplication'
  )
  for (let [i, tier] of TIERS.entries()) {
    for (let text of Object.values(allowances[tier])) {
      assertStringIncludes(
        offers[i].description.toLowerCase(),
        text.toLowerCase(),
        tier,
      )
    }
  }
})

// A reader compares the plans across, line by line, so every card on the
// pricing page names the same things in the same order: a card's nth line
// says FEATURES[n]. What a plan lacks is a line on its card that says so.
let FEATURES = [
  'building credit',
  'AI use per month',
  'apps',
  'connections',
  'visitors',
  'app data',
  'photos and files',
  'emails',
  'custom domain',
  /domain renewals|domain like .* is included/i,
  'payments',
  'badge',
  'Operator',
]

let pricing = () => parseHTML(read('pricing.html')).document

test('every pricing card lists the same features in the same order', () => {
  let cards = [...pricing().querySelectorAll('.Plan')]
  assertEquals(cards.length, TIERS.length)
  cards.forEach((card, i) => {
    let lines = [...card.querySelectorAll('.Plan_List li')]
      .map((li) => flat(li.textContent!))
    assertEquals(lines.length, FEATURES.length, TIERS[i])
    FEATURES.forEach((feature, n) => {
      let line = lines[n]
      assert(
        typeof feature == 'string'
          ? line.toLowerCase().includes(feature.toLowerCase())
          : feature.test(line),
        `${TIERS[i]}: ${line}`,
      )
    })
  })
})

// The limits in full are the meter's numbers, a row each, a plan a column.
test('the pricing page tabulates the limits the code holds a space to', () => {
  let hours = (s: number) => `${s / 3600} hour${s == 3600 ? '' : 's'}`
  let rows: [string, (t: Tier) => string][] = [
    ['Apps', (t) => String(LIMITS[t].apps ?? 'Unlimited')],
    ['Connections', (t) => String(LIMITS[t].connections ?? 'Unlimited')],
    ['App data', (t) => size(LIMITS[t].bytes)],
    ['Photos and files', (t) => size(FILES[t])],
    [
      'More photos and files',
      (t) => STORES_MORE.includes(t) ? `$${FILE_PRICE} per GB per month` : 'No',
    ],
    ['Visits per month', (t) => count(LIMITS[t].requests)],
    ['Emails per month', (t) => count(LETTERS[t])],
    ['AI use per month', (t) => t == 'free' ? 'Included' : `$${BUDGET[t]}`],
    [
      'Past the AI budget',
      (t) => STORES_MORE.includes(t) ? '+25%, up to your cap' : 'No',
    ],
    ['Compute time per month', (t) => hours(SECONDS[t])],
    ['Sandboxes at once', (t) => String(AWAKE[t])],
  ]
  let table = pricing().querySelector('.Limits table')!
  assertEquals(
    [...table.querySelectorAll('thead th')].map((th) => th.textContent),
    ['Free', 'Plus', 'Pro'],
  )
  assertEquals(
    [...table.querySelectorAll('tbody tr')].map((tr) => [
      tr.querySelector('th')!.firstChild!.textContent!.trim(),
      ...[...tr.querySelectorAll('td')].map((td) => td.textContent),
    ]),
    rows.map(([name, value]) => [name, ...TIERS.map(value)]),
  )
  assertStringIncludes(
    flat(read('pricing.html')),
    `Invitations are free, up to ${CAP} an hour`,
  )
})

test('every footer link names a page that is there', () => {
  for (let page of branded) {
    let foot = parsed(page).querySelector('body > footer')
      ?.outerHTML ?? ''
    assert(foot, `${page} has no footer`)
    if (page == 'index.html' || page == 'games.html') {
      let games = parsed(page).querySelector('footer a[href="/games"]')
      assertEquals(games?.textContent, 'Games')
      assertEquals(
        games?.closest('.Home_FootColumn')
          ?.querySelector('.Home_FootTitle')?.textContent,
        'Made for',
      )
      assertEquals(links(foot), [
        '/integrations',
        '/gallery',
        '/pricing',
        '/login',
        '/churches',
        '/organizations',
        '/townships',
        '/games',
        '/help',
        '/docs',
        '/agent',
        '/operator',
        '/terms',
        '/privacy',
        '/acceptable-use',
        '/cookies',
      ])
    } else assertEquals(links(foot), FOOT, page)
  }
})

// ---- what an engine and a model read (T-34288) -----------------------------

// The address a page is served at, and the file it is served from: the assets
// door answers `terms.html` for `/terms`, and the home page for `/`.
let fileAt = (path: string) =>
  path == '/' ? 'index.html' : `${path.slice(1)}.html`

let pathOf = (page: string) =>
  page == 'index.html' ? '/' : `/${page.replace('.html', '')}`

// The gallery (T-34477) is a page of this site that is not a file: the worker
// draws it from the directory, so its title and its line are written in seo.ts
// and the page reads them from there. Everything the file pages are held to —
// canonical, Open Graph, one h1, a place in the sitemap and in llms.txt — it is
// held to here, against the page it actually serves.
test('the gallery is a page of this site, drawn rather than filed', async () => {
  assert(!SITE.includes(GALLERY.path), 'the gallery is not a file in public/')
  assertEquals(RENDERED.map((p) => p.path), [
    '/gallery',
    '/integrations',
    '/docs',
    '/docs/technical',
    '/agent',
  ])
  let url = `https://yaks.app${GALLERY.path}`
  let one = flat(await galleryPage([]).text())
  assertStringIncludes(one, '<html lang="en">')
  assertStringIncludes(one, 'href="https://jeff.yaks.app/msp430/"')
  assertStringIncludes(one, 'href="https://jeff.yaks.app/msp430/demos/tour"')
  assertStringIncludes(one, `<title>${GALLERY.title}</title>`)
  assertStringIncludes(
    one,
    `<meta name="description" content="${GALLERY.description}">`,
  )
  assertStringIncludes(one, `<link rel="canonical" href="${url}">`)
  assertStringIncludes(one, `<meta property="og:url" content="${url}">`)
  assertStringIncludes(
    one,
    '<meta property="og:image" content="https://yaks.app/og.png">',
  )
  for (let tag of ['og:title', 'og:description', 'og:site_name']) {
    assert(one.includes(`property="${tag}"`), `the gallery has no ${tag}`)
  }
  assertEquals((one.match(/<h1[\s>]/g) ?? []).length, 1)
  // The nav and the footer are the site's own, said the same way the files say
  // them — a drawn page a visitor could tell apart is a page that got away.
  let nav = one.split('<nav class="Nav"')[1].split('</nav>')[0]
  assertEquals(
    [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
    ['/#how', '/gallery', '/pricing', '/docs', '/login', '/login', '/manage'],
  )
  assertStringIncludes(nav, '>Dashboard</a>')
  assertEquals(links(one.split('<footer')[1]), FOOT)
  assertStringIncludes(sitemap(null), `<loc>${url}</loc>`)
  // And the home page points at it, since it is in no nav.
  assertStringIncludes(read('index.html'), 'href="/gallery"')
})

// The integration directory (T-132636) is drawn too, from what is listed: a
// built service someone signs in to, and one a space added, its owner's words
// drawn as theirs.
let unrated = { reviewed: null, installs: 0, rated: null, featured: false }
let directoryPage = await (await integrationsPage([
  {
    name: 'openrouter',
    title: 'OpenRouter',
    tagline: 'Many models, one key.',
    site: 'https://openrouter.ai',
    token: 'https://openrouter.ai/api/v1/auth/keys',
    hosts: ['openrouter.ai'],
    built: true,
    reputation: { ...unrated, installs: 4, featured: true },
  },
  {
    name: 'ESV',
    title: 'ESV API',
    site: 'https://api.esv.org',
    hosts: ['api.esv.org'],
    instructions: 'Sign up at [api.esv.org](https://api.esv.org).',
    owner: 'ada',
    published: '2026-10-25T00:00:00.000Z',
    reputation: unrated,
  },
])).text()

test('the integration directory is a page of this site, saying what each service is and how to start', () => {
  let one = flat(directoryPage)
  let url = `https://yaks.app${INTEGRATIONS.path}`
  for (
    let text of [
      `<title>${INTEGRATIONS.title}</title>`,
      `<link rel="canonical" href="${url}">`,
      '<h2 class="Card_Title">ESV API</h2>',
      'Its key is only ever sent to <code>api.esv.org</code>.',
      '<a href="https://api.esv.org" rel="nofollow ugc">api.esv.org</a>',
      'Connected by signing in to OpenRouter',
      // What yaks.app says of each: who stands behind it, its installs, and
      // the featured mark where we put one.
      'Built by yaks.app',
      'Featured by yaks.app',
      'Installed by 4 other spaces',
      'Listed by its owner, not reviewed by yaks.app',
    ]
  ) assertStringIncludes(one, text)
  // Each card's one button adds its service to a space of the reader's.
  let esv = parseHTML(directoryPage).document.getElementById('ESV')!
  let add = esv.querySelector('.Card_Actions .Button')!
  assertEquals(
    [add.textContent, add.getAttribute('href')],
    ['Add to a space', 'https://yaks.app/manage/connections#ESV'],
  )
  assertEquals((one.match(/<h1[\s>]/g) ?? []).length, 1)
  assertEquals(links(one.split('<footer')[1]), FOOT)
  assertStringIncludes(sitemap(null), `<loc>${url}</loc>`)
})

// The rename is a rename: the link text and the address both moved, and a
// page still saying the old one would be a page pointing at a 301 (T-37752).
test('no page still says Technical, or links /technical', () => {
  for (let page of branded) {
    let html = read(page)
    assertEquals(html.includes('href="/technical"'), false, page)
    assertEquals(html.includes('>Technical</a>'), false, page)
  }
})

test('the sitemap and the pages on disk are one list', () => {
  assertEquals(SITE.map(fileAt).sort(), [...pages].sort())
  // The style guide is public and deliberately not in it, so it says noindex
  // for itself rather than being quietly absent.
  assert(!SITE.includes('/style-guide'))
  assertEquals(
    meta(parsed('style-guide.html'), 'meta[name="robots"]'),
    'noindex, follow',
  )
})

// What a page's head says in one of its tags.
let meta = (document: Document, tag: string) =>
  document.querySelector(tag)?.getAttribute('content')

test('every page carries the head an engine reads', () => {
  let titles: string[] = []
  for (let page of branded) {
    let html = read(page)
    let url = `https://yaks.app${pathOf(page)}`
    let { title, description } = said(html)
    assert(title, `${page} has no title`)
    assert(description, `${page} has no description`)
    titles.push(title)
    let document = parsed(page)
    if (pages.includes(page)) {
      assert(
        !/\bnoindex\b/i.test(meta(document, 'meta[name="robots"]') ?? ''),
        page,
      )
    }
    assertEquals(document.documentElement.getAttribute('lang'), 'en', page)
    assertEquals(
      document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
      url,
      page,
    )
    assertEquals(meta(document, 'meta[property="og:url"]'), url, page)
    assertEquals(
      meta(document, 'meta[property="og:image"]'),
      'https://yaks.app/og.png',
      page,
    )
    assertEquals(
      meta(document, 'meta[name="twitter:card"]'),
      'summary_large_image',
      page,
    )
    for (let tag of ['og:title', 'og:description', 'og:site_name']) {
      assert(
        meta(document, `meta[property="${tag}"]`),
        `${page} has no ${tag}`,
      )
    }
    assertEquals(
      (html.match(/<h1[\s>]/g) ?? []).length,
      1,
      `${page} has more than one h1`,
    )
  }
  assertEquals(new Set(titles).size, titles.length, 'two pages share a title')
})

test('every public page hands a stranger sign-in, never /connect', () => {
  for (let page of branded) {
    let body = read(page).split('</head>')[1] ?? ''
    assert(!body.includes('href="/connect"'), `${page} points at /connect`)
  }
  let doors = [...parsed('index.html').querySelectorAll('main a.Button-go')]
    .map((a) => a.getAttribute('href'))
  // The feature tabs end with a way back to the hero's box, on this page.
  assertEquals(doors, [
    '#say',
    '/login',
    GET_PLAN,
    GET_PLAN,
  ], 'a home-page door misses sign-in')
  // Beside the hero's box, a way to sign up without typing an idea.
  assertEquals(
    parsed('index.html').querySelector('.Hello a[data-cta="signup"]')
      ?.getAttribute('href'),
    '/login',
  )
})

// Each page that asks for an idea posts it to be built, under the button its
// hero names. The churches page and the organizations page ask for the web
// address of the site they have now, in one line, and say whose site the box
// asks for.
test("a home page's box posts an idea to be built", () => {
  for (
    let [name, button, field, org] of [
      ['index.html', 'Build my app', 'textarea'],
      ['build.html', 'Build my app', 'textarea'],
      ['churches.html', 'Build my site free', 'input', 'church'],
      ['organizations.html', 'Build a free preview', 'input', 'organization'],
    ]
  ) {
    let box = parsed(name).querySelector('.Hello form')!
    assertEquals(
      [box.getAttribute('method'), box.getAttribute('action')],
      ['post', START],
      name,
    )
    assertEquals(
      box.querySelector(`${field}[name="say"][required]`)?.id,
      'say',
      name,
    )
    assertEquals(
      box.querySelector('input[name="org"]')?.getAttribute('value'),
      org,
      name,
    )
    assertEquals(
      box.querySelector('button[type="submit"]')?.textContent,
      button,
      name,
    )
    // The box has a label a screen reader says, in the hero.
    assert(parsed(name).querySelector('.Hello label[for="say"]'), name)
  }
})

// A home page `/` is split with is indexed as the home page; a landing page
// is its own address. Both count their calls to action as the home page does.
test('the pages beside the home page say where they live and count their buttons', () => {
  let at = (name: string) => ({
    canonical: parsed(name).querySelector('link[rel="canonical"]')
      ?.getAttribute('href'),
    ctas: [...parsed(name).querySelectorAll('[data-cta]')]
      .map((b) => b.getAttribute('data-cta')),
  })
  assertEquals(at('build.html'), {
    canonical: 'https://yaks.app/',
    ctas: [
      'start',
      'examples',
      'free',
      'plus',
      'pro',
      'join',
    ],
  })
  assertEquals(at('churches.html'), {
    canonical: 'https://yaks.app/churches',
    ctas: ['start', 'examples', 'pro', 'join'],
  })
  assertEquals(at('organizations.html'), {
    canonical: 'https://yaks.app/organizations',
    ctas: ['start', 'examples', 'examples', 'pro', 'join'],
  })
  assertEquals(at('townships.html'), {
    canonical: 'https://yaks.app/townships',
    ctas: ['start', 'examples', 'examples', 'join'],
  })
})

// An ad visitor on a phone meets the ask first: each home page's heading is
// the label of the box its hero asks them to fill.
test("each home page's heading asks for what its box takes", () => {
  for (
    let name of [
      'index.html',
      'build.html',
      'churches.html',
      'operator.html',
      'operator-email.html',
    ]
  ) {
    let document = parsed(name)
    let label = document.querySelector('h1 label')!
    let box = document.getElementById(label.getAttribute('for')!)!
    assertEquals(box.closest('.Hello') != null, true, name)
    assertEquals(box.hasAttribute('required'), true, name)
  }
})

test('an assistant name is escaped on the sign-in page', async () => {
  let html = await askEmail({ who: 'A & B' }).text()
  assertStringIncludes(html, 'A &amp; B')
  assertEquals(html.includes('A & B'), false)
})

// Well-formedness by the only definition that matters here: every tag closes,
// in order, and no bare `&` is left in a value. Deno ships no XML parser and a
// sitemap is a flat list, so this is the parse.
let balanced = (xml: string) => {
  let stack: string[] = []
  for (
    let [, close, name, self] of xml.replace(/<\?[\s\S]*?\?>/g, '')
      .matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>/g)
  ) {
    if (self) continue
    if (close) {
      if (stack.pop() != name) return false
    } else stack.push(name)
  }
  return stack.length == 0
}

test('the sitemap lists every address, and parses', () => {
  let when = '2026-09-05T19:00:00.000Z'
  let xml = sitemap(when)
  assert(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'))
  assert(balanced(xml), 'the sitemap does not close its tags')
  assert(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), 'a bare & in the sitemap')
  assertEquals(
    [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]),
    ADDRESSES,
  )
  assertEquals(
    ADDRESSES,
    [
      ...SITE.map((p) => `https://yaks.app${p}`),
      ...RENDERED.map((p) => `https://yaks.app${p.path}`),
      ...DRAWN.map((p) => `https://yaks.app${p}`),
      // The one rule: every page of the documentation, plus `.md` (T-37793).
      WHOLE,
      ...PAGES.map((p) => uriOf(p.slug)),
      'https://yaks.app/docs/technical.md',
    ],
  )
  assertEquals(MARKDOWN.map((p) => `https://yaks.app${p}`), [
    WHOLE,
    ...PAGES.map((p) => uriOf(p.slug)),
    'https://yaks.app/docs/technical.md',
  ])
  assertEquals((xml.match(/<lastmod>/g) ?? []).length, ADDRESSES.length)
  assertStringIncludes(xml, `<lastmod>${when}</lastmod>`)
  // No deploy metadata, no date: a made-up one would be worse than none.
  assert(!sitemap(null).includes('lastmod'))
})

test('robots names every crawler and points at the sitemap', () => {
  let groups = new Map<string, string[]>()
  let agent = ''
  let sitemaps: string[] = []
  for (let line of robots().split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue
    let [field, ...rest] = line.split(':')
    let value = rest.join(':').trim()
    if (field == 'User-agent') groups.set(agent = value, [])
    else if (field == 'Sitemap') sitemaps.push(value)
    else {
      assert(agent, `a rule before any user-agent: ${line}`)
      groups.get(agent)!.push(`${field}: ${value}`)
    }
  }
  assertEquals([...groups.keys()], CRAWLERS)
  // A named group replaces the wildcard for that agent, so each one has to
  // carry the whole rule set rather than a bare allow.
  for (let [named, rules] of groups) {
    assertEquals(
      rules,
      ['Allow: /', ...CLOSED.map((p) => `Disallow: ${p}`)],
      named,
    )
  }
  assertEquals(sitemaps, ['https://yaks.app/sitemap.xml'])
})

test('llms.txt links every page and every guide page', () => {
  let site = [
    ...SITE.map((path) => ({
      url: `https://yaks.app${path}`,
      ...said(read(fileAt(path))),
    })),
    ...RENDERED.map((p) => ({ ...p, url: `https://yaks.app${p.path}` })),
  ]
  let txt = llms(site)
  assert(txt.startsWith('# yaks.app\n'))
  for (let p of site) {
    assertStringIncludes(txt, `- [${p.title}](${p.url}): ${p.description}`)
  }
  assertStringIncludes(txt, `- [The guide](${WHOLE}):`)
  for (let p of PAGES) {
    assertStringIncludes(
      txt,
      `- [${p.title}](${uriOf(p.slug)}): ${p.description}`,
    )
  }
  assertStringIncludes(txt, 'https://yaks.app/llms-full.txt')
})

// deno-lint-ignore no-explicit-any
let ld = (html: string): any[] =>
  [...html.matchAll(
    /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )]
    .map((m) => JSON.parse(m[1]))

test('the home page describes itself at the prices the code charges', () => {
  let [doc] = ld(read('index.html'))
  assertEquals(doc['@context'], 'https://schema.org')
  // deno-lint-ignore no-explicit-any
  let nodes: any[] = doc['@graph']
  assertEquals(nodes.map((n) => n['@type']), [
    'WebSite',
    'Organization',
    'SoftwareApplication',
  ])
  let app = nodes.find((n) => n['@type'] == 'SoftwareApplication')
  // Each offer is named as its plan is (@yaks/platform/plans `NAMES`).
  let offers = Object.fromEntries(
    // deno-lint-ignore no-explicit-any
    app.offers.map((o: any) => [
      Object.entries(NAMES).find(([, name]) => name == o.name)?.[0] ?? o.name,
      o,
    ]),
  )
  assertEquals(Object.keys(offers).sort(), Object.keys(PRICE).sort())
  for (let [tier, price] of Object.entries(PRICE)) {
    assertEquals(offers[tier].price, String(price), tier)
    assertEquals(offers[tier].priceCurrency, CURRENCY, tier)
    assertEquals(offers[tier]['@type'], 'Offer', tier)
  }
  for (let tier of ['plus', 'pro'] as const) {
    let { priceSpecification } = offers[tier]
    assertEquals(priceSpecification.price, String(PRICE[tier]), tier)
    assertEquals(priceSpecification.valueAddedTaxIncluded, true, tier)
  }
  for (let tier of TIERS) {
    let card = parsed('pricing.html').querySelector(cardOf(tier))!
    let price = card.querySelector('.Plan_Price')!
    assertEquals(
      (price.querySelector('[data-per="month"]') ?? price).textContent,
      PRICE[tier] ? `$${PRICE[tier]} per month` : NAMES[tier],
    )
  }
})

// Over the plans a Billing switch, Monthly until a visitor chooses, turns
// each paid card (the site's sheet shows what says the chosen interval) to
// its yearly price and what that saves on twelve months, and shows Plus's
// included domain, marked, which Plus includes only by the year.
test('the Billing switch turns the plan cards to their yearly prices, savings and yearly lines', () => {
  for (let page of ['index.html', 'pricing.html']) {
    let document = parsed(page)
    let chosen = document.querySelector('.Billing input[checked]')
    assertEquals(chosen?.getAttribute('value'), 'month', page)
    for (let tier of ['plus', 'pro'] as const) {
      let says = (per: string) =>
        [...document.querySelectorAll(`${cardOf(tier)} [data-per="${per}"]`)]
          .map((e) => flat(e.textContent!))
      let [price, note, ...lines] = says('year')
      assertEquals(says('month')[0], `$${PRICE[tier]} per month`, page)
      assertEquals(price, `$${YEARLY[tier]} per year`, page)
      assertStringIncludes(
        note,
        `saving $${12 * PRICE[tier] - YEARLY[tier]!}`,
        page,
      )
      assertEquals(
        lines,
        tier == 'plus'
          ? ['A custom domain like ourbookclub.com is included Yearly']
          : [],
        page,
      )
    }
  }
})

// The townships page promises the township app: its buttons install the app
// published under that name and open the sample township's copy, its
// calculator counts with that copy's own function, and what it says a
// meeting's recording costs is no less than hearing two hours of it costs.
test('the townships page installs the township app and counts with its own function', () => {
  let document = parsed('townships.html')
  let href = (cta: string) =>
    [...document.querySelectorAll(`[data-cta="${cta}"]`)]
      .map((a) => a.getAttribute('href'))
  assertEquals(href('start'), [installAt(townships.APP)])
  assertEquals(href('join'), [installAt(townships.APP)])
  assertEquals(href('examples'), [townships.SAMPLE, townships.SAMPLE])
  assertEquals(
    document.querySelector('[data-dues]')?.getAttribute('data-dues'),
    `${townships.SAMPLE}deadlines.js`,
  )
  let hearing = DEEPGRAM.turns!.find((t) => t.speakers)!.perMinute * 120
  assert(townships.MEETING >= hearing, `${townships.MEETING} < ${hearing}`)
  let text = flat(document.body.textContent!)
  assertStringIncludes(text, `about $${townships.MEETING.toFixed(2)} of AI`)
})

// The home page's hero and the pages it is split with say the free plan's
// apps and the Plus plan's price in their own copy, as the code holds a space to them.
test('the split home pages quote the free apps and the Plus plan price the code holds', () => {
  let apps = `${FREE.apps} apps`, plus = `$${PRICE.plus} per month`
  for (
    let [key, said] of [
      ['build.hello.note', `Free for ${apps}.`],
      ['home.hello.note', `${apps} and $${STARTER} of building credit`],
      ['home.hello.price', plus],
      ['operator.hello.price', plus],
      ['operator.cost.title', plus],
      ['operator.cost.note', `with ${apps}`],
      ['operator.cost.note', `The Plus plan is ${plus}`],
    ]
  ) assertStringIncludes(copied(key), said, key)
})

test('the plan pages quote the prices the offers name, and no other', () => {
  let charged: Record<string, number[]> = {
    month: Object.values(PRICE),
    year: Object.values(YEARLY),
  }
  for (
    let page of [
      'index.html',
      'pricing.html',
      'churches.html',
      'organizations.html',
      'townships.html',
    ]
  ) {
    let body = parseHTML(read(page)).document.body
    body.querySelector('[data-copy="pricing.plans.renewal"]')?.remove()
    let text = flat(body.textContent!)
    let prices = [...text.matchAll(/\$(\d+) per (month|year)/g)]
    let says = (dollars: number, kind: string) =>
      assert(
        prices.some(([, n, per]) => Number(n) == dollars && per == kind),
        `${page} omits the $${dollars} ${kind} price`,
      )
    if (page != 'churches.html') {
      says(PRICE.plus, 'month')
    }
    says(PRICE.pro, 'month')
    says(YEARLY.pro!, 'year')
    // The plans' cards say what the Plus plan costs by the year.
    if (['index.html', 'pricing.html'].includes(page)) {
      says(YEARLY.plus!, 'year')
    }
    for (let [price, n, per] of prices) {
      assert(charged[per].includes(Number(n)), `${page} quotes ${price}`)
    }
  }
})

// What we take from a seller's sale is a setting now (sell.ts `feeOf`,
// T-34554), so the page is held to the rate rather than to a number: whatever
// the owner sets, the sentence a reader gets says that. The file's own copy is
// the fallback, and the splice is what makes it current.
test('the pages quote the selling fee the code charges', () => {
  // The sentence a reader gets at a rate, and the marked element in it.
  let says = (bps: number) => {
    let fee = parseHTML(quoted(read('pricing.html'), bps)).document
      .querySelector('.Fee')!
    return [fee.textContent, flat(fee.parentElement!.textContent!)]
  }
  assertEquals(says(250), [rate(250), `We take ${rate(250)} per sale.`])
  // Nothing set is nothing taken, and the page says so in the same sentence.
  assertEquals(says(0), ['0%', 'We take 0% per sale.'])
  // The terms name the fee too — a seller has to read what it costs them where
  // they read what they are responsible for — and they name it as a rate, so
  // the "no price on this page" rule above (which is about dollars) still
  // holds.
  assertStringIncludes(flat(read('terms.html')), `we take a fee per sale`)
})

// The seller is the merchant, and the terms have to say the four things that
// follow from it — every one of them a promise the controller properties in
// sell.ts actually make (`account` pays the fees, `stripe` carries the losses,
// Stripe collects the requirements, Stripe's own dashboard). A terms page that
// drifted from those would be a page claiming a liability split the integration
// does not have.
test('the terms say who the merchant is, and what follows from it', () => {
  let html = flat(read('terms.html'))
  assertStringIncludes(html, 'you are the merchant')
  // The disclosure Stripe requires of a platform, with both agreements linked.
  assertStringIncludes(html, 'https://stripe.com/connect-account/legal/full')
  assertStringIncludes(html, 'Stripe Connected Account Agreement')
  assertStringIncludes(html, 'https://stripe.com/legal/ssa')
  // Refunds, chargebacks and tax are the seller's, and the identity documents
  // are Stripe's — the two halves of `losses.payments` and
  // `requirement_collection`.
  assertStringIncludes(html, 'issuing refunds')
  assertStringIncludes(html, 'responding to chargebacks')
  assertStringIncludes(html, 'identity documents')
  // The prohibited list, aligned with the one the account is actually held to.
  assertStringIncludes(html, 'https://stripe.com/legal/restricted-businesses')
  for (
    let no of [
      'nothing illegal',
      'pornography',
      'gambling',
      'weapons',
      'counterfeits',
      'pyramid schemes',
    ]
  ) assertStringIncludes(html, no)
  // And the buyer's side: their contract is with the seller, not with us.
  assertStringIncludes(html, 'your contract is with the seller')
})

// The terms are the document a reviewer opens to check what the pricing page
// claims, so they must not carry a second copy of the number: it said the
// place "costs nothing" for two days after checkout shipped (T-34355). No
// figure at all on that page, and a link to the one that has it.
test('the terms leave every price to the pricing page', () => {
  let html = flat(read('terms.html'))
  assert(!/\$\s?\d/.test(html), 'the terms quote a price of their own')
  assert(parseHTML(html).document.querySelector('a[href="/pricing"]'))
  // And the section that would carry one says no number and no "free" of its
  // own: what it costs is a question the pricing page answers.
  let fees = [...parseHTML(read('terms.html')).document.querySelectorAll('h2')]
    .find((h) => h.textContent == 'Fees and payment')!
  let costs = flat(fees.parentElement!.textContent ?? '')
  assert(!/\d/.test(costs), `a figure in: ${costs}`)
  assert(!/\bnothing\b/i.test(costs), 'the terms still say it costs nothing')
  assert(fees.parentElement!.querySelector('a[href="/pricing"]'))
})

// "This policy lists all of it", so everything the code sends off this box is
// named on it (T-34352). Each line below is one recipient in the code, and the
// address is read out of mail.ts rather than typed here.
test('the privacy policy names everywhere the code sends something', () => {
  let html = flat(read('privacy.html')).toLowerCase()
  // The feedback tool's letter: the words, who sent them, and where it goes
  // (tools.ts `feedback` → mail.ts REPLY_TO and graph).
  assertStringIncludes(html, 'feedback you send us')
  assertStringIncludes(html, REPLY_TO)
  // An app's own address, out and in (post.ts, inbox.ts).
  assertStringIncludes(html, '@yaks.app</b>')
  // The model that reads what a person types to the builder (builder.ts), and
  // the container a build compiles in (sandbox.ts).
  assertStringIncludes(html, 'what you say to our builder')
  assertStringIncludes(html, 'sandbox')
  // Stripe, who sell the plan and hold the card (billing.ts).
  assertStringIncludes(html, 'stripe')
  // OpenAI, who answer the Operator and keep each answer it anchors the next
  // on (config.ts `operatorProviders`, @yaks/openai `store`).
  assertStringIncludes(html, 'keeps each answer for 30 days')
  // And selling, both ways round (sell.ts, T-34527): what a buyer's order and
  // address do — they go to the seller and to Stripe, and we keep the order —
  // and what a seller hands over, which is nothing but an address, because
  // Stripe collects the rest directly.
  assertStringIncludes(html, 'the email address you gave at checkout')
  assertStringIncludes(html, 'never touch this platform')
  assertStringIncludes(html, 'those never come to us')
  // And the claim that makes the rest of it a promise.
  assertStringIncludes(html, 'this policy lists all of it')
})

// Where a security problem goes, said on the page a person reads as well as
// in the file a scanner fetches (seo.ts `security`), because a researcher who
// lands on the help page should not have to guess the address.
test('the help page says where to report a security problem', () => {
  let html = flat(read('help.html'))
  assertStringIncludes(html, 'Found a security problem? Email')
  assertStringIncludes(html, `mailto:${REPLY_TO}`)
  assertStringIncludes(security(new Date()), `Contact: mailto:${REPLY_TO}`)
})

// A section's question and answer as a browser shows them: its heading, and
// its first paragraph with the list after it, each quote in its marks.
let asked = (section: Element) => {
  let words = (el: Element | null) =>
    el?.textContent?.replace(/\s+/g, ' ').trim()
  for (let q of section.querySelectorAll('q')) {
    q.textContent = `“${q.textContent}”`
  }
  let lead = section.querySelector('p')
  let list = lead?.nextElementSibling?.matches('ul')
    ? [...lead.nextElementSibling.children]
    : []
  return [
    words(section.querySelector('h2')),
    [lead, ...list].map(words).join(' '),
  ]
}

test('the help page answers its own questions in JSON-LD', () => {
  let html = read('help.html')
  let [faq] = ld(html)
  assertEquals(faq['@type'], 'FAQPage')
  let sections = [...parseHTML(html).document.querySelectorAll('section')]
  assert(sections.length > 0)
  // deno-lint-ignore no-explicit-any
  let answered = faq.mainEntity.map((q: any) => {
    assertEquals(q['@type'], 'Question')
    assertEquals(q.acceptedAnswer['@type'], 'Answer')
    return [q.name, q.acceptedAnswer.text]
  })
  assertEquals(answered, sections.map(asked))
})

// The connect instructions, as they are served, one tab per app.
let panel = (html: string, key: string) => {
  let found = parseHTML(html).document.querySelector(`.Tabs_Panel-${key}`)
  assert(found, `${key} panel is missing`)
  return found
}

// The Agents page's steps (@yaks/platform/agent-guide).
let page = () => markup(doors({}))

test('ChatGPT gets a downloadable icon within its upload limit', () => {
  let tab = panel(page(), 'chatgpt')
  let href = `${SITE_URL}/yaks-app.png`
  let downloads = [...tab.querySelectorAll('a[download]')]
  assertEquals(
    downloads.map((a) => [a.getAttribute('href'), a.getAttribute('download')]),
    [[href, 'yaks-app.png'], [href, 'yaks-app.png']],
  )
  let shown = downloads[0].querySelector('img')!
  assertEquals(
    [
      shown.getAttribute('src'),
      shown.getAttribute('width'),
      shown.getAttribute('height'),
    ],
    [href, '56', '56'],
  )
  assertEquals(
    downloads[0].getAttribute('aria-label'),
    'Download the yaks.app icon',
  )

  png('yaks-app.png', 256, 256, false)
  let icon = Deno.statSync(
    new URL('./public/yaks-app.png', import.meta.url),
  )
  assert(icon.size < 10_000, `yaks-app.png is ${icon.size} bytes`)
})

test('the signed-in plan cards compare the allowances the code holds', () => {
  let { document } = parseHTML(planCard('free'))
  for (let tier of TIERS) {
    let card = document.querySelector(`#plan-${tier}`)!
    for (let text of Object.values(allowances[tier])) {
      assertStringIncludes(card.textContent!, text, tier)
    }
  }
})

// The building credit a person is given, said where they decide: signing up
// free gives the starter, and the paid plans give their own one-time grants.
test('every place a person decides names the building credit the code grants', async () => {
  let starter = `$${STARTER} of building credit`
  let subscribed = `$${SUBSCRIBED} of building credit`
  let pro = `$${PRO_GRANT} of building credit`
  let grants = {
    free: `$${STARTER} of bonus building credit`,
    plus: `$${SUBSCRIBED} of bonus building credit`,
    pro: `$${PRO_GRANT} of bonus building credit`,
  }
  for (let [page, tiers] of Object.entries(CARDS)) {
    for (let tier of tiers) {
      let card = parsed(page).querySelector(cardOf(tier))!
      assertStringIncludes(flat(card.textContent!), grants[tier], page)
    }
  }
  let [doc] = ld(read('index.html'))
  let offers =
    doc['@graph'].find((n: { '@type': string }) =>
      n['@type'] == 'SoftwareApplication'
    ).offers
  for (let [i, tier] of TIERS.entries()) {
    assertStringIncludes(offers[i].description, grants[tier], tier)
  }
  assertStringIncludes(await askEmail({}).text(), starter)
  let billing = planCard('free')
  assertStringIncludes(billing, subscribed)
  assertStringIncludes(billing, pro)
  let space = { slug: 'dana', budget: null, meter: null }
  let free = refused({ ...space, tier: 'free' }, {})
  assertStringIncludes(free, `the Plus plan adds ${subscribed}`)
  assertStringIncludes(free, `adds ${pro} once per space`)
  assertEquals(
    refused({ ...space, tier: 'plus' }, {}).includes(subscribed),
    false,
  )
})

test('the paid plans name their AI allowance and Free describes it without a figure', () => {
  let use = {
    free: 'Limited AI use per month',
    plus: `$${BUDGET.plus} of AI use per month`,
    pro: `$${BUDGET.pro} of AI use per month`,
  }
  for (let name of Object.keys(site.PAGES)) {
    let html = read(name)
    for (let [said] of html.matchAll(/\$[\d,]+ (to \$[\d,]+ )?of AI use/g)) {
      assert([use.plus, use.pro].some((line) => line.startsWith(said)), name)
    }
    assertEquals(html.match(/\$[\d,]+ on the free plan/i), null, name)
  }
  for (let page of Object.keys(CARDS)) {
    for (let tier of TIERS) {
      let card = parsed(page).querySelector(cardOf(tier))!
      let lines = [...card.querySelectorAll('li')].map((li) => li.textContent)
      assertEquals(lines.filter((line) => line?.includes('AI use')), [
        use[tier],
      ], page)
    }
  }
  let [doc] = ld(read('index.html'))
  let { offers } = doc['@graph'].find((n: { '@type': string }) =>
    n['@type'] == 'SoftwareApplication'
  )
  TIERS.forEach((tier, i) =>
    assertStringIncludes(offers[i].description, use[tier])
  )
})

// style.css lays a plan card's parts on four rows the cards share, so the
// cards' buttons line up: each card is those four parts, in that order.
test('every plan card is a price, a note, a list and a button', () => {
  for (let page of Object.keys(CARDS)) {
    let { document } = parseHTML(read(page))
    for (let card of document.querySelectorAll('.Plan')) {
      let selectors = [
        '.Plan_Price',
        '.Note.Note-small',
        '.Plan_List',
        '.Button.Button-go',
      ]
      assertEquals(card.children.length, selectors.length, page)
      selectors.forEach((selector, i) =>
        assert(card.children[i].matches(selector), page)
      )
    }
  }
})

test('pricing cards offer signup and omit build quotas', () => {
  for (let [page, tiers] of Object.entries(CARDS)) {
    let { document } = parseHTML(read(page))
    let cards = [...document.querySelectorAll('.Plan')]
    let paid = (tier: Tier) => tier != 'free'
    assertEquals(
      cards.map((c) => c.querySelector('.Button')?.textContent),
      tiers.map((t) => paid(t) ? 'Get Started' : 'Start Free'),
    )
    assertEquals(
      cards.map((c) => c.querySelector('.Button')?.getAttribute('href')),
      tiers.map((t) => paid(t) ? GET_PLAN : '/login'),
    )
    for (let card of cards) {
      assert(!/\bbuilds?\b/i.test(card.textContent!), page)
    }
  }
})

// The Operator's page, drawn asking for a number and, until one can be texted
// a code, for an email (site.ts `drawn`). Either posts to sign-in, whose code
// lands a new person in their space's chat with their Operator.
test("the Operator's page asks for a number first, with what giving it agrees to", () => {
  let asks = (name: string) => {
    let document = parseHTML(site.page(name)).document
    let form = document.querySelector('.Hello form')!
    let box = form.querySelector('input[name="address"]')!
    return {
      sends: [form.getAttribute('method'), form.getAttribute('action')],
      type: box.getAttribute('type'),
      hint: document.getElementById(box.getAttribute('aria-describedby')!)!
        .textContent!,
      again: document.querySelector('.Join a.Button-go')?.getAttribute('href'),
      ctas: [...document.querySelectorAll('[data-cta]')]
        .map((b) => b.getAttribute('data-cta')),
      canonical: document.querySelector('link[rel="canonical"]')
        ?.getAttribute('href'),
    }
  }
  let number = asks('operator.html'), email = asks('operator-email.html')
  assertEquals(number.sends, ['post', '/login'])
  assertEquals(number.type, 'tel')
  assertStringIncludes(number.hint, CODE_NOTE)
  assertEquals(number.again, '#start')
  // A home page (variant.ts): counted and indexed as the home
  // page is.
  assertEquals(number.ctas, ['start', 'join'])
  assertEquals(number.canonical, 'https://yaks.app/')
  assertEquals(email.sends, ['post', '/login'])
  assertEquals(email.type, 'email')
  assertEquals(email.hint.includes(CODE_NOTE), false)
})
