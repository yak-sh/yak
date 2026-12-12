// yak.sh for an agent: `llms.txt` (the llmstxt.org convention), the page as
// Markdown (`index.md`), and `setup.md`, the steps that set yak and yaks.app
// up. Each is drawn from the sections the page draws (site.ts) when it is
// asked for (worker.ts), so an agent reads what the page says, and what the
// guides on yaks.app and the READMEs in the repository say is linked, not
// copied. For a search engine, `robots.txt` welcomes every crawler and names
// `sitemap.xml`, which lists the page and each of these that is its own
// canonical address. `install` is the script `curl … | sh` runs
// (install.ts). The blog (blog.ts) is its index at `blog`, each post's page
// at `blog/<slug>` and the post's Markdown at `blog/<slug>.md`.
import { ADD, ANCHORS, INSTALL, SECTIONS } from './site.ts'
import { SCRIPT } from './install.ts'
import {
  address,
  escaped,
  index,
  markdown,
  page as post,
  POSTS,
} from './blog.ts'

type Section = (typeof SECTIONS)[number]

/** A page an agent reads: its content type, its text, and, where another
 * page is the one to index, that page's address. */
export type Doc = { type: string; text: string; canonical?: string }

/** The source in a legible viewport when a person opens it in a browser,
 * with `base` the address the site is served under. */
export let reading = (name: string, doc: Doc, base: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escaped(name)} · yak.sh</title>
<link rel="icon" href="${base}icon.png">
<link rel="stylesheet" href="${base}gouache.css">
<link rel="stylesheet" href="${base}style.css"></head>
<body><main class="Doc"><nav class="Doc_Nav"><a href="${base}">yak.sh</a>
<a href="?raw=1">Raw source</a></nav><h1>${escaped(name)}</h1>
<pre class="Doc_Source">${escaped(doc.text)}</pre></main></body></html>`

// The blocks only the page acts on: what a beat shows, its letters and the
// session it starts. The commands and calls around them stay.
const STAGED = /\n*```(declared|outbox|reply|session|packages)\n[\s\S]*?\n```/g

/** A section's body as Markdown: a part's rule between its heading's words
 * and what it holds is dropped, and so are the page's own blocks. */
let body = (s: Section) =>
  s.body.replace('\n\n---\n\n', '\n\n').replace(STAGED, '').trim()

let section = (s: Section, depth = 2) =>
  `${'#'.repeat(depth)} ${s.title}\n\n${body(s)}`

/** The part linked from the page as `#anchor`. */
let part = (anchor: string) => SECTIONS.find((s) => ANCHORS[s.eid] == anchor)!

/** A part's heading, then what it says beside it. */
let said = (anchor: string) =>
  `${part(anchor).title} ${body(part(anchor)).split('\n\n')[0]}`

let [hero, ...rest] = SECTIONS

/** A link as llms.txt lists one: a name, where, and a line on what is there. */
let link = ([url, name, line]: string[]) => `- [${name}](${url}): ${line}`

let more = (base: string) =>
  [
    [
      `${base}index.md`,
      'yak.sh as Markdown',
      'the home page: tasks, edges, queries, rules, effects and memories, each with the commands it runs',
    ],
    [
      'https://yaks.app/agent.md',
      'Connect your AI agent to yaks.app',
      'the steps for Claude, ChatGPT, Claude Code, Codex, Cursor and other assistants',
    ],
    [
      'https://yaks.app/llms.txt',
      'yaks.app for agents',
      'the guide to everything a yaks app can do, a page per subject',
    ],
    [
      'https://github.com/yak-sh/yak/blob/main/packages/cli/README.md',
      'The yak command',
      'configs, plugins, `yak serve`, `--host` and signing in',
    ],
    [
      'https://github.com/yak-sh/yak/blob/main/packages/README.md',
      'The @yaks packages',
      'what each package is for, with a README each',
    ],
  ].map(link)

let llms = (base: string) =>
  [
    '# yak.sh',
    '',
    `> ${hero.body}`,
    '',
    'Install the CLI with `' + INSTALL +
    '`. Run `yak help` to see the commands.',
    '',
    'Add the packages with `' + ADD + '`.',
    '',
    said('packages'),
    '',
    said('yak'),
    '',
    '## Set up',
    '',
    link([
      `${base}setup.md`,
      'Set up yak and yaks.app',
      'install yak, start it in a project, sign in to yaks.app, connect Claude Code or Codex, put a first app online, and run a graph of your own, with a command for each step',
    ]),
    '',
    '## Read more',
    '',
    ...more(base),
    '',
    '## Blog',
    '',
    ...POSTS.map((p) =>
      link([`${address(base, p)}.md`, p.title, p.description])
    ),
    '',
    '## Optional',
    '',
    link([
      'https://github.com/yak-sh/yak',
      'Source',
      'the repository, Apache-2.0',
    ]),
    link([
      'https://jsr.io/@yaks',
      'Packages on JSR',
      'published TypeScript packages',
    ]),
    '',
  ].join('\n')

let setup = (base: string) =>
  [
    '# Install yak and the @yaks packages',
    `> ${hero.body}`,
    'Choose one installation method for the CLI or the packages. The local graph and the package example work without an account. Connecting to yaks.app is optional and requires signing in.',
    section(part('install')),
    section(part('packages')),
    section(part('yak')),
    section(part('own-graph')),
    section(part('yaks-app')),
    '## Read more',
    more(base).join('\n'),
    '',
  ].join('\n\n')

let page = () =>
  [section(hero, 1), ...rest.map((s) => section(s)), ''].join('\n\n')

let robots = (base: string) =>
  `User-agent: *\nAllow: /\n\nSitemap: ${base}sitemap.xml\n`

/** The page at `base`, and every doc indexed at its own address. */
let sitemap = (base: string, docs: Record<string, Doc>) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...[
      base,
      ...Object.entries(docs).flatMap(([name, doc]) =>
        doc.canonical ? [] : [`${base}${name}`]
      ),
    ].map((url) => `  <url><loc>${url}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n')

/** Every page an agent or a crawler reads, by its path under `base`, the
 * address the site is served under. */
export let pages = (base: string): Record<string, Doc> => {
  let docs: Record<string, Doc> = {
    'llms.txt': { type: 'text/plain', text: llms(base) },
    'setup.md': { type: 'text/markdown', text: setup(base) },
    'index.md': { type: 'text/markdown', text: page(), canonical: base },
    blog: { type: 'text/html', text: index(base) },
    ...Object.fromEntries(POSTS.flatMap((p) => [
      [`blog/${p.slug}`, { type: 'text/html', text: post(base, p) }],
      [`blog/${p.slug}.md`, {
        type: 'text/markdown',
        text: markdown(p),
        canonical: address(base, p),
      }],
    ])),
  }
  return {
    ...docs,
    install: { type: 'text/plain', text: SCRIPT },
    'robots.txt': { type: 'text/plain', text: robots(base) },
    'sitemap.xml': { type: 'application/xml', text: sitemap(base, docs) },
  }
}
