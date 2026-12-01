// yak.sh's blog: technical posts on how yak and the @yaks packages are built.
// A post is Markdown drawn from a file or a measurement in the repository,
// and links to it. The worker answers the index at `blog`, each post's page at
// `blog/<slug>` and its Markdown at `blog/<slug>.md` (docs.ts `pages`), so a
// post's address, title, description and canonical link come from this file
// alone. The Markdown is drawn as HTML by @yaks/markdown, with the same
// `Body_*` classes the home page's prose wears.
import { parse, render } from '@yaks/markdown'
import type { H } from '@yaks/render'
import { LOGO, painted } from './site.ts'

/** A post: where it lives under `blog/`, what it is called and says in a
 * line, the day it was published, and its Markdown. */
export type Post = {
  slug: string
  title: string
  description: string
  date: string
  body: string
}

let REPO = 'https://github.com/yak-sh/yak'
let MAIN = `${REPO}/blob/main`

// The commit the post's figures were counted at.
let COUNTED = '19ec52b031f6428027e9f050685ae1a487ca9356'

let fence = (lang: string, ...lines: string[]) =>
  ['```' + lang, ...lines, '```'].join('\n')

let packages: Post = {
  slug: 'yaks-packages',
  title: 'The @yaks packages: 143 packages built on one graph',
  description:
    'How the 143 @yaks packages share one data model: entities, components and bundles in @yaks/graph, a vocabulary per package, storage given to the graph, and effects that run after a commit.',
  date: '2026-12-01',
  body: [
    'The yak repository holds 143 TypeScript packages under [`packages/`](' +
    `${REPO}/tree/main/packages), each named \`@yaks/…\`. They share one data model, defined by @yaks/graph, and a package that keeps records declares their components in it. This post describes the model and counts the packages, components and effects built on it. Every figure comes from a command you can run in a checkout of the repository; each command is shown after a \`$\`, with its output below it.`,
    fence(
      'sh',
      "$ git ls-files 'packages/*/package.json' | xargs jq -r .name | grep -c '^@yaks/'",
      '143',
    ),
    '## Entities, components and bundles',
    "An **entity** is a record identified by its **eid**. It has no type of its own. A **component** is a named object of properties attached to an entity, such as `doc: { title, body }`, and what an entity is follows from the components it carries: a task is an entity with a `task` component, and it carries `doc` as well for its title and text. A **bundle** is one entity's components as a JSON object. Reads return bundles, and a write is a list of bundles, a **batch**, that `apply()` commits in one transaction.",
    `[packages/README.md](${MAIN}/packages/README.md) opens with this example. It stores one document in memory and reads it back with a query:`,
    fence(
      'ts',
      "import { docDoc } from '@yaks/doc'",
      "import { graph } from '@yaks/graph'",
      "import { ram } from '@yaks/ram'",
      "import { loadVocab } from '@yaks/vocab'",
      '',
      'let vocab = loadVocab([docDoc])',
      'let g = graph({ storage: ram(vocab), vocab })',
      'await g.apply([{',
      "  entity: { eid: 'first-note' },",
      "  doc: { title: 'Getting started', body: 'A document stored as components.' },",
      '}])',
      `console.log(await g.read('.doc.title="Getting started"'))`,
    ),
    `The full set of terms is in [@yaks/graph's data model](${MAIN}/packages/graph/README.md#data-model).`,
    '## A vocabulary per package',
    `A **vocabulary** declares the components a graph accepts and the type of each property. A package ships its vocabulary as a \`vocab.json\` file beside its code: @yaks/doc declares \`doc\`, @yaks/task declares \`task\`, and an application passes the vocabularies of the packages it uses to \`loadVocab()\`. The format is described in [@yaks/vocab](${MAIN}/packages/vocab/README.md).`,
    'There are 88 `vocab.json` files under `packages/`, and together they declare 464 distinct components:',
    fence(
      'sh',
      "$ git ls-files 'packages/*/vocab.json' | wc -l",
      '88',
      "$ git ls-files 'packages/*/vocab.json' | xargs jq -r '.[\"$defs\"] | to_entries[] | select(.value.component == true) | .key' | sort -u | wc -l",
      '464',
    ),
    '## Storage is given to the graph',
    "@yaks/graph's `package.json` lists six dependencies: @yaks/fp, @yaks/id, @yaks/match, @yaks/query, @yaks/trace and @yaks/vocab. None of them stores data. A graph is given a **storage** adapter when it is made, and the same code runs on each:",
    [
      `- [@yaks/ram](${MAIN}/packages/ram/README.md) holds bundles in a JavaScript \`Map\`, for tests and browser state.`,
      `- [@yaks/sqlite](${MAIN}/packages/sqlite/README.md) builds a SQLite schema from the vocabulary.`,
      `- [@yaks/d1](${MAIN}/packages/d1/README.md) stores the same schema in a Cloudflare D1 database.`,
    ].join('\n'),
    'Since the graph depends on no adapter, a test can give it `ram()` and run in memory, and a server can give it SQLite. 91 of the 143 packages list @yaks/graph as a direct dependency:',
    fence(
      'sh',
      "$ git ls-files 'packages/*/package.json' | xargs jq -r 'select(.dependencies[\"@yaks/graph\"]) | .name' | wc -l",
      '91',
    ),
    '## Effects run after the commit',
    `Work that reaches outside the graph, such as sending mail or calling another service's API, is not part of a transaction. An **effect** is declared in a vocabulary with \`effect: true\` and names the changes that owe it a run, for example \`post_announce: { effect: true, created: ['post'] }\`. A **handler** registered with [@yaks/effects](${MAIN}/packages/effects/README.md) does the work after the batch commits. A handler that fails is reported, and the batch it followed stays committed.`,
    'Since an effect is declared in the vocabulary, every process that loads the vocabulary knows what a commit owes. With the optional pool, runs are stored as `effect` components, so one process can claim and run work another process committed. The vocabularies declare 53 effects:',
    fence(
      'sh',
      "$ git ls-files 'packages/*/vocab.json' | xargs jq -r '.[\"$defs\"] | to_entries[] | select(.value.effect == true) | .key' | sort -u | wc -l",
      '53',
    ),
    '## Where the figures come from',
    `Each count above was taken at commit [\`${
      COUNTED.slice(0, 9)
    }\`](${REPO}/tree/${COUNTED}). Run the commands in a later checkout and they count what is there then. [packages/README.md](${MAIN}/packages/README.md) describes the packages and links to their READMEs.`,
  ].join('\n\n'),
}

/** Every post, newest first. */
export let POSTS: Post[] = [packages]

export let escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/** HTML built by @yaks/render's `h`: an element's markup, kept apart from
 * the text beside it, which is escaped. */
type Html = { html: string }

let VOID = new Set(['br', 'hr', 'img', 'input'])

let attrs = (props: Record<string, unknown> | null) =>
  Object.entries(props ?? {}).flatMap(([k, v]) =>
    v == null || v === false ? [] : [
      v === true ? ` ${k}` : ` ${k}="${escaped(String(v))}"`,
    ]
  ).join('')

let child = (c: unknown): string =>
  Array.isArray(c)
    ? c.map(child).join('')
    : c == null || typeof c == 'boolean'
    ? ''
    : typeof c == 'object'
    ? (c as Html).html
    : escaped(String(c))

let h: H<Html> = (tag, props, ...kids) => ({
  html: VOID.has(tag)
    ? `<${tag}${attrs(props)}>`
    : `<${tag}${attrs(props)}>${child(kids)}</${tag}>`,
})

/** A post's Markdown as HTML; a link off `site` opens in a new tab. */
export let drawn = (source: string, site: string) =>
  render(parse(source), h, { site: [site] }).html

/** A post's address under `base`, the address the site is served under. */
export let address = (base: string, post: Post) => `${base}blog/${post.slug}`

let day = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })

let nav = (base: string) =>
  `<nav class="Nav"><a class="Nav_Mark Nav_Link" href="${base}"><img class="Nav_Logo" src="${base}${painted()}" srcset="${
    LOGO.replace(/(^|, )/g, `$1${base}`)
  }" sizes="(max-width: 480px) 72px, 15vw" width="200" height="200" alt="">yak.sh</a>
<span class="Nav_Links"><a class="Nav_Link" href="${base}#install">Install</a>
<a class="Nav_Link" href="${base}#yaks-app">Hosting</a>
<a class="Nav_Link" href="https://yaks.app" target="_blank" rel="noopener">yaks.app</a>
<a class="Nav_Link" href="https://jsr.io/@yaks">Packages</a>
<a class="Nav_Link" href="${REPO}">GitHub</a>
<a class="Nav_Link" href="${base}blog">Blog</a></span></nav>`

/** A page of the blog: its head, the site's nav, and `main`. */
let sheet = (
  base: string,
  page: { title: string; description: string; url: string; type: string },
  main: string,
  alternate = '',
) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escaped(page.title)}</title>
<meta name="description" content="${escaped(page.description)}">
<link rel="canonical" href="${page.url}">
<meta name="theme-color" content="#f6f1e7">
<meta property="og:type" content="${page.type}">
<meta property="og:url" content="${page.url}">
<meta property="og:title" content="${escaped(page.title)}">
<meta property="og:description" content="${escaped(page.description)}">
<meta property="og:image" content="${base}og.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${base}icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@300..600&family=Geist+Mono:wght@400;500&display=optional">
${alternate}<link rel="stylesheet" href="${base}gouache.css">
<link rel="stylesheet" href="${base}paper.css">
<link rel="stylesheet" href="${base}style.css"></head>
<body><div class="Site">${nav(base)}
<main class="Post">${main}</main></div></body></html>`

/** The blog's index: every post, newest first, with its date and line. */
export let index = (base: string) =>
  sheet(
    base,
    {
      title: 'Blog · yak.sh',
      description:
        'Technical posts on how yak and the @yaks packages are built: the graph, its packages, and the code behind them.',
      url: `${base}blog`,
      type: 'website',
    },
    `<h1>Blog</h1>
<p class="Post_Lead">Technical posts on how yak and the @yaks packages are built. Each one links to the code and the figures it comes from.</p>
<ol class="Post_List">${
      POSTS.map((p) =>
        `<li class="Post_Entry"><time class="Post_Date" datetime="${p.date}">${
          day(p.date)
        }</time>
<a class="Post_Title" href="${address(base, p)}">${escaped(p.title)}</a>
<p class="Post_Line">${escaped(p.description)}</p></li>`
      ).join('\n')
    }</ol>`,
  )

/** A post's page. */
export let page = (base: string, post: Post) =>
  sheet(
    base,
    {
      title: `${post.title} · yak.sh`,
      description: post.description,
      url: address(base, post),
      type: 'article',
    },
    `<article><p class="Post_Back"><a href="${base}blog">Blog</a></p>
<h1>${escaped(post.title)}</h1>
<time class="Post_Date" datetime="${post.date}">${day(post.date)}</time>
${drawn(post.body, new URL(base).hostname)}</article>`,
    `<link rel="alternate" type="text/markdown" href="${
      address(base, post)
    }.md" title="${escaped(post.title)} as Markdown">\n`,
  )

/** A post as Markdown, for an agent. */
export let markdown = (post: Post) =>
  `# ${post.title}\n\n${post.date}\n\n${post.body}\n`
