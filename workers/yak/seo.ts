// What the apex says about itself to something that is not a person (T-34288):
// `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/llms-full.txt` and
// `/.well-known/security.txt`. The pages'
// own `<head>` carries the rest — title, description, canonical, Open Graph,
// JSON-LD — because that half belongs with the words it describes; this file is
// the site said as a LIST, which no single page can say.
//
// Owner, 2026-09-05: "can you also ensure we are maximizing SEO for engines and
// agents? i see them searching and getting mostly 'yik yak' app stuff". Two
// audiences, one address: a crawler that indexes and a model that reads. They
// want different files and the same truth, so both are generated from the same
// two lists — `SITE` here and `PAGES` in guide.ts — and neither can go stale
// against the other.
//
// The apex's. A space's hostname is the customer's face and its `robots.txt` is
// its own (@yaks/platform/routes): what a person publishes there is theirs to
// say. The door in kernel.ts calls `answer` only at the apex. Where a space's
// apps say nothing at `/robots.txt`, the platform's `spaceRobots` answers
// (@yaks/platform/ladder `last`).
import { AGENT, DOCS, DRAWN, MARKDOWN, TECH } from './docs.ts'
import { INTEGRATIONS } from './integrations.ts'
import type { Env } from './env.ts'
import { PAGES, uriOf, whole } from './guide.ts'
import { type Host, hosted, replyTo, spaceHost, url } from '@yaks/platform/host'
import { PITCH, PLATFORM } from '@yaks/platform/names'
import { VERSION } from '@yaks/platform/running'
import { publicPage } from '@yaks/platform/kept'
import { cleanPageHref } from '@yaks/client/router'

export let SITE_URL = url({})

let at = (path: string, env: Host = {}) => url(env, path)

// The connector's face, in one place (T-34415). Owner, 2026-09-05: the
// connector "provides no icon or description". Three things every connector
// form asks for — a name, a line, a square picture — said once and read by
// both audiences: the MCP `initialize` answer hands them to a client that
// reads `serverInfo` (preauth.ts, mcp.ts), and the connect instructions show
// them to a person who has to type them (pages.ts). The shape is MCP's
// `Implementation` — `title`, `description`, `websiteUrl` and `icons`, each
// `{src, mimeType, sizes}` — as of the 2025-11-25 revision, carried forward
// into 2026-07-28.
//
// The description is the site's own line and not a second one written for
// here: it is already the title of the home page and the alt of the share
// card, so a connector saying anything else would be the platform introducing
// itself two ways.
//
// ChatGPT reads none of this. Its connector form takes a name, a description
// and an icon TYPED IN, and OpenAI publishes no manifest a server can answer
// with (developers.openai.com/apps-sdk, read 2026-09-05; the `ai-plugin.json`
// that once did was retired when they moved to MCP). That is precisely why
// the same three things are ON the page beside the URL, ready to copy.
export let connector = (env: Host = {}) => ({
  name: PLATFORM,
  title: PLATFORM,
  version: VERSION,
  description: PITCH,
  websiteUrl: url(env),
  icons: [
    {
      src: at('/connector.svg', env),
      mimeType: 'image/svg+xml',
      sizes: ['any'],
    },
    {
      src: at('/connector-512.png', env),
      mimeType: 'image/png',
      sizes: ['512x512'],
    },
  ],
})

export let CONNECTOR = connector()

// The apex's public pages, in the order a stranger should meet them. Every one
// is a file in `public/` served at an extensionless path, and this is the list
// the sitemap and `llms.txt` are both built from.
//
// `style-guide.html` is deliberately absent and carries `robots: noindex`
// instead: it is the design reference, public because it costs nothing to be,
// and a search result for it helps nobody.
export let SITE = [
  '/',
  '/churches',
  '/organizations',
  '/townships',
  '/games',
  '/pricing',
  '/help',
  '/terms',
  '/privacy',
  '/acceptable-use',
  '/cookies',
]

// And the pages the WORKER draws (gallery.ts, T-34477), which are pages of
// this site in every way but the one: there is no file under `public/` to read
// a title and a line back out of. So both are written here, beside the list
// they belong to, and the page reads them from this constant rather than the
// other way round.
export let GALLERY = {
  path: '/gallery',
  title: 'The gallery — yaks apps people have made',
  description:
    'Explore apps made with yaks.app. Try one out or make it your own.',
}

// The documentation's front page is drawn too (docs.ts): the guide's markdown
// rendered as a page of this site. So is the technical page, which is the one
// of its subject pages the guide does not offer — the rest are named in
// `addresses` below rather than here, since a model asking llms.txt where the
// guide is wants the `.md` addresses, which the index already gives it a
// section of its own for.
export let RENDERED = [GALLERY, INTEGRATIONS, DOCS, TECH, AGENT]

// Every address the sitemap lists: the pages above, the ones the worker draws,
// then the same documentation as the markdown it is drawn from — every page's
// own address plus `.md` (docs.ts `MARKDOWN`), which is what the connector
// hands an agent (guide.ts). They are markdown rather than HTML and they are
// indexed anyway, which is the point of publishing them at a URL. Last, the
// pages read from the directory: each listed app's, the app itself where a
// stranger can open it, each listed skill's and each publisher's
// (publisher-page.ts `addresses`).
export let addresses = (env: Host = {}, listed: string[] = []) => [
  ...SITE.map((path) => at(path, env)),
  ...RENDERED.map((p) => at(p.path, env)),
  ...DRAWN.map((path) => at(path, env)),
  ...MARKDOWN.map((path) => at(path, env)),
  ...listed.map(cleanPageHref),
]

export let ADDRESSES = addresses()

// The crawlers named one by one. `*` allows everything already, so naming these
// grants nothing extra — it is a STATEMENT, and the several that read a robots
// file for training or retrieval consent (Google-Extended is only that; it
// governs no crawl) have no other place to read it. A named group REPLACES the
// wildcard group for that agent rather than adding to it, so each gets the
// same disallow list rather than a bare `Allow: /` that would quietly open the
// doors below to exactly the agents we most want here.
export let CRAWLERS = [
  'GPTBot',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Google-Extended',
  'Googlebot',
  'Bingbot',
  '*',
]

// What no crawler should spend itself on: the sign-in doors, which answer a
// form to nobody, and the machine doors, which answer JSON to a client that
// authenticated. None of them is a secret — a robots file grants nothing and
// hides nothing — they are simply not pages.
// `/gallery/review` is one of them and the gallery itself is not: the page is
// a list anybody may read, and the door under it answers one signed link out of
// one letter (gallery.ts). It is nobody's secret — a crawler holding no ticket
// is told the link expired — it is simply not a page.
export let CLOSED = ['/login', '/connect', '/mcp', '/api/', '/gallery/review']

export let robots = (env: Host = {}) =>
  [
    '# yaks.app — build, host and share web apps.',
    '# Crawling and reading here is welcome; the guide is at',
    `# ${whole(env)}, and ${at('/llms.txt', env)} is the short index of it.`,
    '',
    ...CRAWLERS.flatMap((agent) => [
      `User-agent: ${agent}`,
      'Allow: /',
      ...CLOSED.map((path) => `Disallow: ${path}`),
      '',
    ]),
    `Sitemap: ${at('/sitemap.xml', env)}`,
    '',
  ].join('\n')

// A space's hostname, or a custom domain on one, where none of its apps has a
// robots file of its own. Everything is crawlable but the store doors, which
// answer JSON, and the sitemap is the apex's: naming it here is what lets the
// apex's sitemap list this hostname's addresses (sitemaps.org "Sitemaps & Cross
// Submits"), so the gallery's apps are found at their own address, not only at
// their page on yaks.app. A private app sends a crawler to sign in, which the
// apex's robots file closes, and a preview says `noindex` (apps.ts
// `reporting`).
export let spaceRobots = (env: Host = {}) =>
  [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /*/api/',
    '',
    `Sitemap: ${at('/sitemap.xml', env)}`,
    '',
  ].join('\n')

// Where to report a security problem (RFC 9116). A researcher who finds one
// looks for this file before looking for a page, and an agent directory's
// terms ask a connector for an address vulnerabilities can be sent to. The
// address is the one a person already writes to (@yaks/platform/host `replyTo`) — a second
// inbox nobody watches is worse than no file at all.
//
// It is generated rather than a file under `public/` because `Expires` goes
// stale: the field has to name a moment less than a year away, and a date
// typed into a file is a date that quietly expires. Here it is a year from the
// day the request arrives, so it is never within a day of lapsing.
export let SECURITY = '/.well-known/security.txt'

export let security = (now: Date, env: Host = {}) => {
  // Midnight on the same day next year, so the answer is the same all day for
  // a cache to hold, and strictly under a year from the moment it was asked.
  let expires = new Date(
    Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate()),
  )
  return [
    `Contact: mailto:${replyTo(env)}`,
    `Expires: ${expires.toISOString()}`,
    'Preferred-Languages: en',
    `Canonical: ${at(SECURITY, env)}`,
    '',
  ].join('\n')
}

// The deploy's own timestamp as a sitemap `lastmod`. Cloudflare mints version
// metadata on every `wrangler deploy` (wrangler.toml `[version_metadata]`), so
// the date a page was last published is a fact the platform already holds and
// nothing has to be maintained by hand. Absent under `wrangler dev` and the
// probes, where the element is simply left off — a sitemap with no `lastmod` is
// valid, and a made-up date is worse than none.
export let deployed = (env: Env) => env.CF_VERSION_METADATA?.timestamp ?? null

let escaped = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export let sitemap = (
  lastmod: string | null,
  env: Host = {},
  listed: string[] = [],
) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...addresses(env, listed).map((url) =>
      `  <url><loc>${escaped(url)}</loc>${
        lastmod ? `<lastmod>${escaped(lastmod)}</lastmod>` : ''
      }</url>`
    ),
    '</urlset>',
    '',
  ].join('\n')

// What a page says about itself, read back out of the page (`<title>` and
// `<meta name=description>`). llms.txt wants a label and a sentence per link
// and both are already written down in the HTML, so they are read from there
// rather than kept a second time here, where the two copies would drift.
export let said = (html: string) => {
  // The pages are formatted, so both the title and the attribute below are
  // spread over several lines in the file they are read from.
  let flat = html.replace(/\s+/g, ' ')
  return {
    title: /<title\b[^>]*>([^<]*)<\/title>/.exec(flat)?.[1]?.trim() ?? '',
    description:
      /<meta name="description"[^>]* content="([^"]*)"/.exec(flat)?.[1]
        ?.trim() ?? '',
  }
}

let fetched = async (env: Env, url: string) => {
  let res = await env.ASSETS.fetch(new Request(url))
  return res.ok ? hosted(await res.text(), env) : ''
}

/** The llms.txt convention: what this is, then links with a line on each. */
export let llms = (
  site: { url: string; title: string; description: string }[],
  env: Host = {},
) =>
  [
    '# yaks.app',
    '',
    `> ${PITCH}`,
    '> Say what you need, or ask Claude or ChatGPT, and yaks.app builds the app',
    '> and keeps it online. Your Operator makes changes whenever you ask.',
    `> Your app lives at ${
      spaceHost(env, 'yourname')
    }, saves your data, and works in a browser.`,
    '',
    'An app is an index.html and the files beside it, served live, with a graph',
    'store behind it and no build step. An assistant connects over MCP at',
    `${at('/mcp', env)} and signs in before initialization and tool discovery.`,
    `Use ${
      at('/mcp?auth=mixed', env)
    } for signed-out tools with mixed authentication.`,
    `${at('/mcp?auth=required', env)} also requires sign-in.`,
    `An agent asked to connect itself reads ${at(AGENT.path, env)}.`,
    '',
    '## Pages',
    '',
    ...site.map((p) =>
      `- [${p.title}](${p.url})${p.description ? `: ${p.description}` : ''}`
    ),
    '',
    '## The guide',
    '',
    `- [The guide](${
      whole(env)
    }): the map of everything an app can do, briefly.`,
    ...PAGES.map((p) =>
      `- [${p.title}](${uriOf(p.slug, env)}): ${p.description}`
    ),
    '',
    '## Optional',
    '',
    `- [llms-full.txt](${
      at('/llms-full.txt', env)
    }): the guide and every page of it,`,
    '  concatenated, in one fetch.',
    '',
  ].join('\n')

// Every guide page after the guide itself, one document. Each part keeps its
// own `# ` heading, so the only thing added is the address it came from — a
// model that wants to link back, or fetch one page fresh, has it.
export let full = (parts: { url: string; text: string }[]) =>
  parts.map((p) => `<!-- ${p.url} -->\n\n${p.text.trim()}\n`).join(
    '\n\n---\n\n',
  )

// The addresses answered here. Null for anything else, so index.ts falls
// through to the assets the way it always did.
export let answer = async (
  req: Request,
  path: string,
  env: Env,
  drawnFrom: () => Promise<string[]> = () => Promise.resolve([]),
): Promise<Response | null> => {
  if (req.method != 'GET' && req.method != 'HEAD') return null
  if (path == '/robots.txt') {
    return await publicPage(req, env, path, () => text(robots(env)))
  }
  if (path == SECURITY) {
    let today = new Date()
    return await publicPage(
      req,
      env,
      path,
      () => text(security(today, env)),
      60,
      today.toISOString().slice(0, 10),
    )
  }
  if (path == '/sitemap.xml') {
    // The pages read from the directory are part of what the etag stands
    // for, so a newly listed app, skill or publisher is a new sitemap.
    let listed = await drawnFrom()
    return await publicPage(
      req,
      env,
      path,
      () => text(sitemap(deployed(env), env, listed), 'application/xml'),
      300,
      listed.length ? await digest(listed.join('\n')) : '',
    )
  }
  if (path == '/llms.txt') {
    return await publicPage(req, env, path, async () => {
      let pages = await Promise.all(SITE.map(async (path) => ({
        url: at(path, env),
        ...said(await fetched(env, at(path, env))),
      })))
      return text(llms([
        ...pages.filter((p) => p.title),
        // The drawn pages say their own title and line (above): there is no file
        // to read them out of, and a page missing from this list is a page a
        // model never learns is there.
        ...RENDERED.map((p) => ({ ...p, url: at(p.path, env) })),
      ], env))
    })
  }
  if (path == '/llms-full.txt') {
    return await publicPage(req, env, path, async () => {
      let all = [whole(env), ...PAGES.map((p) => uriOf(p.slug, env))]
      let parts = await Promise.all(
        all.map(async (url) => ({ url, text: await fetched(env, url) })),
      )
      return text(full(parts.filter((p) => p.text)))
    })
  }
  return null
}

let text = (body: string, type = 'text/plain') =>
  new Response(body, {
    headers: { 'content-type': `${type}; charset=utf-8` },
  })

let digest = async (s: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
    ),
  ].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')
