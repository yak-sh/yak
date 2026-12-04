// The documentation pages (T-37752). Owner, 2026-09-22: "can we also create a
// docs page? `technical` is close... maybe we rename that to `Documentation`?
// anyone technical would gravitate there anyway"
//
// One rule, everywhere (T-37793). Owner, 2026-09-22: "the lack of symmetry
// here is killing me. adding `.md` should get you the markdown page.
// presumably they should be the exact same text. `/docs` is `/docs.md`
// rendered as html". So a page of the documentation is at `/docs/<slug>`, its
// markdown at `/docs/<slug>.md`, and the map at `/docs` and `/docs.md`. The
// markdown IS the page: public/docs.md and public/docs/<slug>.md, which the
// assets binding serves as files at the `.md` addresses, and this file renders
// at the addresses without them. No HTML is written beside the markdown, so a
// guide edit is a documentation edit: the deploy's build draws each page from
// it (`DRAWINGS`, assets.ts `drawn`), into a file of the build's own.
//
// The technical page (public/docs/technical.md) is drawn from its own markdown
// like any other. The guide does not OFFER it — it answers a person asking
// where this runs, not an agent building an app — so it says no `guide` row in
// its frontmatter, it is no connector resource, and `TECHNICAL` below is the
// one place that knows it is there. Every number on it is read off the code:
// if the code stops being true, the page is wrong and gets fixed, so it says as
// little as it can and points at the guide for the rest. The file is served as
// it is written at /docs/technical.md, so it carries no comments.
//
// `/technical` and the old `/guide` addresses answer 301, for the links
// already in the world and the resource list a connector cached.
import type { Token } from '@yaks/markdown'
import { front } from '@yaks/yaml'
import { Body, contents, SideNav } from '@yaks/ui/parts'
import { createElement as h, type ReactNode } from 'react'
import type { H } from '@yaks/render'
import type { Env } from './env.ts'
import { type Page, PAGES } from './guide.ts'
import { apex, type Host, hosted, url } from '@yaks/platform/host'
import { publicPage } from '@yaks/platform/kept'
import { drawn as drawnPage, head } from './shell.ts'
import { markup } from './html.ts'
import { asset } from './sheets.ts'

export let PATH = '/docs'

// What `/docs` says about itself. A drawn page has no file to read a title and
// a line back out of, so seo.ts lists it from here (`RENDERED`).
export let DOCS = {
  path: PATH,
  title: 'Documentation · yaks.app',
  description:
    'Everything an app on yaks.app can do: frontend data, queries, files, ' +
    'email, backend code, domains — the same guide an assistant reads.',
}

// The technical page's row. Every other page says this much in its own
// frontmatter (M-34605), read back by gen.ts; this one is no guide page, so
// the row it is listed and drawn by is written here instead.
let TECHNICAL: Page = {
  slug: 'technical',
  title: 'Technical Details',
  brief: 'hosting, storage, limits and exports',
  description:
    'Where yaks.app runs, where data is stored, what an app can do, ' +
    'and its current limitations.',
}

// The link a person pastes into their own agent (T-135903): the page tells
// the agent how to connect itself to yaks.app, and which one step to hand back
// to the person where it can't. It is public/agent.md, drawn here for a
// browser. An agent's fetch that does not ask for HTML gets the markdown
// itself, so the link a person pastes needs no `.md`.
export let AGENT = {
  path: '/agent',
  title: 'Connect your AI agent to yaks.app',
  description:
    'Paste this link into Claude, ChatGPT or another AI agent, and it ' +
    'connects itself to yaks.app.',
}

/** Every page of the documentation, in the order the contents offers them. */
export let CONTENTS: Page[] = [...PAGES, TECHNICAL]

export let pathOf = (slug: string) => `${PATH}/${slug}`

/** The guide's subject pages, drawn here (seo.ts `addresses`). */
export let DRAWN = PAGES.map((p) => pathOf(p.slug))

/** The markdown every one of these pages is drawn from: the same address plus
 * `.md`, which is the whole rule and what the sitemap lists. */
export let MARKDOWN = [PATH, ...CONTENTS.map((p) => pathOf(p.slug))]
  .map((path) => `${path}.md`)

/** The technical page as the site lists it (seo.ts `RENDERED`), the way the
 * gallery and the map are listed: drawn, so there is no file to read a title
 * and a line back out of. */
export let TECH = {
  path: pathOf(TECHNICAL.slug),
  title: `${TECHNICAL.title} · yaks.app`,
  description: TECHNICAL.description,
}

// The markdown links its own pages by their `.md` addresses, which is what an
// agent fetches. On a page of the site those links should land on the page
// beside this one, so the `.md` comes off while it renders — the files are
// untouched. Both link forms the pages use are covered: the angle-bracket form,
// which has to become a titled link because a relative address is no autolink,
// and an ordinary link's target.
let LABEL: Record<string, string> = Object.fromEntries(
  CONTENTS.map((p) => [p.slug, p.title]),
)

let linked = (source: string) =>
  source
    .replace(
      /<https?:\/\/[^\s<>]*\/docs\/(\w+)\.md>/g,
      (all, slug) => LABEL[slug] ? `[${LABEL[slug]}](${pathOf(slug)})` : all,
    )
    .replace(/<https?:\/\/[^\s<>]*\/docs\.md>/g, `[The guide](${PATH})`)
    .replace(
      /\]\(https?:\/\/[^\s()]*\/docs\/(\w+)\.md([^\s()]*)\)/g,
      (all, slug, rest) => LABEL[slug] ? `](${pathOf(slug)}${rest})` : all,
    )
    .replace(/\]\(https?:\/\/[^\s()]*\/docs\.md([^\s()]*)\)/g, `](${PATH}$1)`)

/** The document's own name: the first top-level heading it opens with. */
let titled = (tokens: Token[]) => {
  let lead = tokens.find((t) => t.type == 'heading' && t.depth == 1)
  return lead && lead.type == 'heading' ? lead.text : ''
}

// The renderer, loaded when a page is drawn: marked builds its grammar when
// it loads, and seo.ts imports this file for the addresses alone, so a static
// import had every cold start pay for it (T-37977).
let marked = () => import('@yaks/markdown')
type Md = Awaited<ReturnType<typeof marked>>

let PARTS: Record<string, string> = {
  section: 'Prose_Section',
  h2: 'Prose_Heading',
  h3: 'Docs_Subheading',
  p: 'Prose_Text',
  li: 'Prose_Item',
  ul: 'Prose_List',
  ol: 'Docs_List',
  a: 'Prose_Link',
  address: 'Prose_Address',
  code: 'Prose_Code',
  pre: 'Docs_Pre',
  blockquote: 'Docs_Quote',
}

let prose: H<ReactNode> = (tag, props, ...children) => {
  let { class: classes, ...rest } = props ?? {}
  return h(tag, {
    ...rest,
    className: [PARTS[tag], classes].filter(Boolean).join(' '),
  }, ...children)
}

// A guide is on the platform's site, so a link to another opens in a new tab.
let said = (md: Md, env: Host, tokens: Token[]) =>
  tokens.length
    ? h(Body, {}, ...md.blocks(tokens, prose, { site: [apex(env)] }))
    : null

// The contents: every subject with the phrase it is offered by, and the one
// rule at the foot of it, since a reader who wants the file rather than the
// page is the reader this whole guide was written for.
let map = () =>
  h(
    'nav',
    { className: 'Docs_Pages', 'aria-label': 'Contents' },
    h('h2', { className: 'Prose_Heading' }, 'The pages'),
    h(
      'ul',
      { className: 'Docs_PagesList' },
      CONTENTS.map((p) =>
        h(
          'li',
          { key: p.slug, className: 'Prose_Item Docs_PagesItem' },
          h('a', { className: 'Prose_Link', href: pathOf(p.slug) }, p.title),
          ' — ',
          p.brief,
        )
      ),
    ),
    h(
      'p',
      { className: 'Prose_Text Note Note-small' },
      'Add ',
      h('code', { className: 'Prose_Code' }, '.md'),
      " to any page's address for the markdown an assistant reads: ",
      h('a', { className: 'Prose_Link', href: `${PATH}.md` }, `${PATH}.md`),
      '.',
    ),
  )

let back = h(
  'p',
  { className: 'Prose_Text Docs_Back' },
  h('a', { className: 'Prose_Link', href: PATH }, '← Documentation'),
)

// The sidebar every page of the documentation wears: the whole list, in the
// order CONTENTS gives it, with the page being read marked. It is the SideNav
// the management portal wears (@yaks/ui `SideNav`), because a reader who has
// learned to move through their own pages already knows how to move through
// these. The map itself is the first entry — a reader on a subject page needs
// the way back more than they need a row that says nothing.
let side = (slug: string) => {
  let link = (href: string, face: string, on: boolean) =>
    h(SideNav.Link, {
      key: href,
      href,
      mod: on && 'on',
      'aria-current': on ? 'page' : undefined,
    }, face)
  return h(
    SideNav,
    { className: 'Page_Side Docs_Nav', 'aria-label': 'Documentation' },
    link(PATH, 'Overview', slug == ''),
    h(SideNav.Rule, {}),
    CONTENTS.map((p) => link(pathOf(p.slug), p.title, p.slug == slug)),
  )
}

// What lights the section being read in the contents list.
let lights = (env: Host) =>
  `\n<script type="module" src="${asset(env, '_contents.js')}"></script>`

// What is on THIS page: its own sections, so a long subject can be crossed
// without scrolling it, the one being read lit (@yaks/ui `Contents`). The ids
// are the renderer's (@yaks/markdown `headings`), which is why nothing here
// has to slugify anything itself. A page with one section is a page that
// needs no contents list.
let onPage = (md: Md, tokens: Token[]) => {
  let rows = md.headings(tokens).filter((v) => v.depth == 2 || v.depth == 3)
  return rows.length < 2 ? null : contents({
    class: 'Page_Aside Docs_Contents',
    entries: rows.map((v) => ({ id: v.id, label: v.text, sub: v.depth == 3 })),
  })
}

/** A page of the documentation as its markdown draws it: its title, its
 * `main`, and whether that lists the page's own sections (`onPage`), which the
 * script lighting them is loaded for. Parsing and rendering the markdown is
 * the whole cost of a page, and none of it is the host's but the addresses,
 * which `hosted` swaps after, so the build draws each page once (`DRAWINGS`)
 * and a request only wears it (`worn`). */
export type Drawing = { title: string; main: string; listed: boolean }

// One documentation page, drawn. `lead` is the document's own heading, kept
// first so the page has exactly one h1; anything handed in as `under` sits
// between it and the rest of the document. A page outside the documentation
// passes no `slug`, and wears no sidebar.
let drawing = (
  md: Md,
  env: Host,
  title: string,
  tokens: Token[],
  under: ReactNode = null,
  slug?: string,
): Drawing => {
  let lead = tokens.findIndex((t) => t.type == 'heading' && t.depth == 1)
  let listed = onPage(md, tokens)
  return {
    title,
    listed: !!listed,
    main: markup(h(
      'main',
      { className: 'Page' },
      slug == null ? null : side(slug),
      listed,
      h(
        'article',
        { className: 'Page_Body Prose' },
        said(md, env, tokens.slice(0, lead + 1)),
        under,
        said(md, env, tokens.slice(lead + 1)),
      ),
    )),
  }
}

/** Where a markdown file's text comes from: the deploy's files when a page
 * is asked for, public/ when the build draws it. Null for no such file. */
type Read = (file: string) => Promise<string | null>

// The markdown, as the site serves it: the same file the `.md` address
// answers with, rewritten for this deployment's own host the way every other
// text asset is (index.ts). A page's frontmatter is the row the connector
// lists it by (gen.ts), not part of the document, so it comes off.
let source = async (read: Read, env: Host, file: string) => {
  let text = await read(file)
  return text == null ? null : hosted(front(text, file).body, env)
}

// The deploy's own files, through the assets binding.
let served = (env: Pick<Env, 'ASSETS' | 'APEX'>): Read => async (file) => {
  let got = await env.ASSETS.fetch(new Request(url(env, file)))
  if (got.ok) return got.text()
  await got.body?.cancel()
  return null
}

// The slug of a subject page at `path`, '' for the map, undefined for no
// page of the documentation.
let slugOf = (path: string) => {
  if (path == PATH) return ''
  let slug = path.startsWith(`${PATH}/`) ? path.slice(PATH.length + 1) : ''
  return CONTENTS.some((p) => p.slug == slug) ? slug : undefined
}

// The page at `path`, drawn from its markdown: the map, a subject, or the
// agent's page. Null where there is no such page or no markdown behind it.
let draw = async (
  read: Read,
  env: Host,
  path: string,
): Promise<Drawing | null> => {
  let slug = path == AGENT.path ? undefined : slugOf(path)
  if (slug == null && path != AGENT.path) return null
  let text = await source(
    read,
    env,
    slug == null ? `${AGENT.path}.md` : slug ? `/docs/${slug}.md` : '/docs.md',
  )
  if (text == null) return null
  let md = await marked()
  let tokens = md.parse(linked(text), { breaks: false })
  if (slug == null) return drawing(md, env, AGENT.title, tokens)
  if (!slug) return drawing(md, env, DOCS.title, tokens, map(), '')
  let row = CONTENTS.find((p) => p.slug == slug)!
  let title = `${titled(tokens) || row.title} · yaks.app`
  return drawing(md, env, title, tokens, back, slug)
}

/** Every page the build draws: the map, each subject, and the agent's page. */
export let DRAWINGS = [PATH, ...CONTENTS.map((p) => pathOf(p.slug)), AGENT.path]

/** Where the build keeps the drawing of the page at `path`, among the
 * deploy's files. */
export let drawingAt = (path: string) => `/_docs${path}.json`

/** The drawing of the page at `path` as the build keeps it, from the markdown
 * `read` gives. It is drawn for yaks.app; a deployment at another apex has
 * its addresses swapped as it is worn. */
export let drawn = async (path: string, read: Read) => {
  let page = await draw(read, {}, path)
  if (!page) throw new Error(`no markdown draws ${path}`)
  return JSON.stringify(page)
}

declare const YAK_DOCS: Record<string, string> | undefined

// The drawings Site carries in its own code (bundle.ts `carried`), by path.
// Reading one from the deploy's files is a colo's first read of that file,
// which waits 100-460 ms; the kernel, which carries none, still reads it.
let CARRIED: Record<string, string> = typeof YAK_DOCS == 'undefined'
  ? {}
  : YAK_DOCS

// The page at `path` as the build drew it, else drawn now: a run without the
// build's files (a test, `wrangler dev`) draws each page as it is asked.
let built = async (
  env: Pick<Env, 'ASSETS' | 'APEX'>,
  path: string,
): Promise<Drawing | null> => {
  let file = CARRIED[path] ?? await served(env)(drawingAt(path))
  if (file == null) return draw(served(env), env, path)
  let page = JSON.parse(file) as Drawing
  return { ...page, main: hosted(page.main, env) }
}

// A drawing worn as a page of this deployment: its head, its canonical
// address, the site's header and foot around its `main`.
let worn = (env: Host, path: string, description: string, page: Drawing) =>
  drawnPage(
    head(env, page.title, description, url(env, path)) +
      (page.listed ? lights(env) : ''),
    page.main,
    { body: 'Docs' },
  )

// Where the documentation used to live (T-37793). The move is a move, so the
// old addresses redirect rather than answer: a `.md` under /guide is the same
// page's markdown under /docs, whatever slug it names, and a page that went
// away 404s at the new address the way it would have at the old one.
let MOVED = /^\/guide(\/[\w.-]+)?\.md$/

/** `/docs`, `/docs/<slug>`, and the 301s the addresses these moved from
 * answer. Null for anything else, so the assets are reached as they were. */
export let answer = async (
  req: Request,
  env: Pick<Env, 'ASSETS' | 'APEX' | 'CF_VERSION_METADATA'>,
  path: string,
): Promise<Response | null> => {
  // A moved address keeps its query, so a shared link's `ref` arrives too.
  let search = new URL(req.url).search
  if (path == '/technical') {
    return Response.redirect(url(env, pathOf('technical')) + search, 301)
  }
  let moved = MOVED.exec(path)
  if (moved) {
    let to = url(env, `${PATH}${moved[1] ?? ''}.md`) + search
    return Response.redirect(to, 301)
  }
  if (req.method != 'GET' && req.method != 'HEAD') return null
  if (path == AGENT.path) {
    let raw = !(req.headers.get('accept') ?? '').includes('text/html')
    return await publicPage(
      req,
      env,
      path,
      async () => {
        let said: Response
        if (raw) {
          let text = await source(served(env), env, `${AGENT.path}.md`)
          if (text == null) return null
          said = new Response(text, {
            headers: { 'content-type': 'text/markdown; charset=utf-8' },
          })
        } else {
          let page = await built(env, path)
          if (!page) return null
          said = worn(env, path, AGENT.description, page)
        }
        said.headers.set('vary', 'accept')
        return said
      },
      undefined,
      raw ? 'md' : '',
    )
  }
  let slug = slugOf(path)
  if (slug == null) return null
  let description = slug
    ? CONTENTS.find((p) => p.slug == slug)!.description
    : DOCS.description
  return await publicPage(req, env, path, async () => {
    let page = await built(env, path)
    return page && worn(env, path, description, page)
  })
}
