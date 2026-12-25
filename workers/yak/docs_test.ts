// The documentation pages (docs.ts, T-37752): the guide's own markdown drawn
// as pages of this site. What can rot here is the join between the two —
// a subject offered in the contents with no markdown behind it, a page whose
// heading never reaches its title, a guide link that still lands on a file a
// browser downloads — so each is asserted against the files themselves.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { headings, parse } from '@yaks/markdown'
import { front } from '@yaks/yaml'
import { parseHTML } from 'linkedom'
import {
  AGENT,
  CONTENTS,
  DOCS,
  drawingAt,
  drawn,
  PATH,
  pathOf,
} from '../../plugins/yaks-app/docs.ts'
import { answer } from './docs.ts'
import { docFile } from '../../plugins/yaks-app/files.ts'
import { claudeAdd } from '@yaks/connector/agent-guide'
import type { Env } from './env.ts'
import { PAGES } from '../../plugins/yaks-app/guide.ts'
import { esc } from '@yaks/html/escape'
import { KEEP } from '@yaks/platform/versions'

// The assets binding, answering out of public/ the way it does in the Worker.
let site = () =>
  ({
    ASSETS: {
      fetch: async (req: Request) => {
        let at = docFile(new URL(req.url).pathname)
        try {
          return new Response(await Deno.readTextFile(at))
        } catch {
          return new Response('', { status: 404 })
        }
      },
    },
  }) as unknown as Env

let got = async (path: string) => {
  let said = await answer(new Request(`https://yaks.app${path}`), site(), path)
  assert(said, `nothing answered ${path}`)
  return said
}

let read = async (path: string) => (await got(path)).text()

test('/docs draws the guide with a link to every page', async () => {
  let html = await read('/docs')
  assertStringIncludes(html, `<title>${esc(DOCS.title)}</title>`)
  assertStringIncludes(
    html,
    '<link rel="canonical" href="https://yaks.app/docs">',
  )
  let document = parseHTML(html).document
  // The guide's own heading, drawn rather than written here, and only one.
  // It wears the anchor the renderer names it by, like every heading here.
  assertEquals(
    document.querySelector('h1#building-a-yaks-app')?.textContent,
    'Building a yaks app',
  )
  assertEquals((html.match(/<h1[\s>]/g) ?? []).length, 1)
  for (let p of CONTENTS) {
    assertEquals(
      document.querySelector(`a[href="${pathOf(p.slug)}"]`)?.textContent,
      p.title,
    )
  }
  // The technical page is one of them, and the one rule is said at the foot
  // for the reader who wants the file rather than the page.
  assertEquals(
    document.querySelector('a[href="/docs/technical"]')?.textContent,
    'Technical Details',
  )
  assertEquals(
    document.querySelector('a[href="/docs.md"]')?.textContent,
    '/docs.md',
  )
  // A guide page is linked at the page beside this one, never at its .md.
  assertStringIncludes(html, 'href="/docs/querying"')
  assertEquals(html.includes('https://yaks.app/docs/querying.md'), false)
})

// A page is titled by the heading it opens with, which is the page's own name
// for itself and the same words as the title it is filed under.
let heading = (slug: string) =>
  /^# (.+)$/m.exec(
    Deno.readTextFileSync(
      new URL(`../../plugins/yaks-app/public/docs/${slug}.md`, import.meta.url),
    ),
  )![1]

test('every guide page draws under its own heading', async () => {
  for (let p of CONTENTS) {
    let html = await read(pathOf(p.slug))
    let name = heading(p.slug)
    let { document } = parseHTML(html)
    assertEquals(document.title, `${name} · yaks.app`)
    assertEquals(
      document.querySelector('meta[name=description]')?.getAttribute('content'),
      p.description,
    )
    assertEquals((html.match(/<h1[\s>]/g) ?? []).length, 1, p.slug)
    // The document itself, not its frontmatter: the heading opens the
    // article, which is what the sidebar and the contents list sit beside.
    assertEquals(
      document.querySelector('article .Body')?.firstElementChild?.localName,
      'h1',
    )
    assertEquals(document.querySelector('article h1')?.textContent, name)
    assertEquals(
      document.querySelector('.Docs_Back a')?.textContent,
      '← Documentation',
    )
    assertStringIncludes(html, '<nav class="Nav"')
  }
})

// The sidebar is the whole documentation, on every page of it, with the page
// being read marked — a list that goes stale the day a page is added is the
// thing this asserts against CONTENTS itself.
// The side's links, and the one marked as the page being read: read from
// what stands before the document, since a whole page is slow to parse.
let sidebar = (html: string) => {
  let side = html.slice(html.indexOf('<main'), html.indexOf('<article'))
  let nav = parseHTML(side).document.querySelector(
    'nav.Page_Side[aria-label="Documentation"]',
  )
  let hrefs = (q: string) =>
    [...nav?.querySelectorAll(q) ?? []].map((a) => a.getAttribute('href'))
  return { links: hrefs('a'), current: hrefs('a[aria-current="page"]') }
}

test('every page of the documentation carries the whole list beside it', async () => {
  for (let at of [PATH, ...CONTENTS.map((p) => pathOf(p.slug))]) {
    let nav = sidebar(await read(at))
    assertEquals(nav.links, [PATH, ...CONTENTS.map((p) => pathOf(p.slug))], at)
    // Exactly one entry is the page being read, and it is this one.
    assertEquals(nav.current, [at], at)
  }
})

// What is on the page, linked by the ids the renderer gave those very
// headings (@yaks/markdown). A contents list whose links land nowhere is
// worse than none, so both halves are asserted against the same file.
let fileAt = (path: string) => Deno.readTextFileSync(docFile(path))

let sourceOf = (path: string) => front(fileAt(path), path).body

test('a page lists its own sections, and every one of them is there', async () => {
  for (let p of CONTENTS) {
    let html = await read(pathOf(p.slug))
    let { document } = parseHTML(html)
    let toc = document.querySelector('nav[aria-label="On this page"] ul')
    let inside = headings(parse(sourceOf(`/docs/${p.slug}.md`)))
      .filter((v) => v.depth == 2 || v.depth == 3)
    assertEquals(!!toc, inside.length > 1, p.slug)
    if (toc) {
      assertEquals(
        [...toc.querySelectorAll('a')].map((a) => a.getAttribute('href')),
        inside.map((v) => `#${v.id}`),
        p.slug,
      )
    }
    // And the headings themselves wear those ids.
    for (let v of inside) {
      assert(document.querySelector(`h${v.depth}[id="${v.id}"]`))
    }
  }
})

// The technical page is drawn from its own markdown like every other page,
// and it is the page the guide does not offer: no `guide` row in the file, no
// row in PAGES, and the words still reach the page.
test('the technical page is markdown drawn like the rest', async () => {
  assertEquals(PAGES.find((p) => p.slug == 'technical'), undefined)
  assertEquals(
    front(fileAt('/docs/technical.md'), 'technical.md').meta.guide,
    undefined,
  )
  let html = await read(pathOf('technical'))
  assertStringIncludes(html, '<title>Technical Details · yaks.app</title>')
  assertEquals(sidebar(html).current, [pathOf('technical')])
  // The frame's width is asked for on the body, and the document is the
  // article inside it (T-37785).
  assertStringIncludes(html, '<body class="Docs">')
  assertStringIncludes(html, '<main class="Page">')
  assertStringIncludes(html, '<article class="Page_Body Prose">')
  assertEquals((html.match(/<main[\s>]/g) ?? []).length, 1)
  assertEquals((html.match(/<h1[\s>]/g) ?? []).length, 1)
  // A number read off the code is on the page.
  assertStringIncludes(html, `${KEEP} versions`)
})

// The whole rule, on one page: the `.md` address is the file, the address
// without it is that same file drawn, and neither redirects to the other.
test('a page and its markdown are one text at two addresses', async () => {
  for (let at of [PATH, ...CONTENTS.map((p) => pathOf(p.slug))]) {
    let text = sourceOf(`${at}.md`)
    // Nothing is drawn for the `.md` address: it is a file under public/.
    assertEquals(
      await answer(
        new Request(`https://yaks.app${at}.md`),
        site(),
        `${at}.md`,
      ),
      null,
      at,
    )
    // And the page is that file's own words, heading and all.
    let html = await read(at)
    let lead = /^# (.+)$/m.exec(text)![1]
    assertStringIncludes(html, `>${esc(lead)}</h1>`, at)
  }
})

// Every address these moved from answers a 301 rather than a 404: the links
// are in the world and in the resource list a connector cached (T-37793).
test('the addresses the documentation moved from redirect to it', async () => {
  for (
    let [was, now] of [
      ['/technical', '/docs/technical'],
      ['/guide.md', '/docs.md'],
      ['/guide/querying.md', '/docs/querying.md'],
      ['/guide/nope.md', '/docs/nope.md'],
    ]
  ) {
    let said = await got(was)
    assertEquals(said.status, 301, was)
    assertEquals(said.headers.get('location'), `https://yaks.app${now}`, was)
  }
})

// A moved address keeps its query, so a shared link's `ref` arrives too.
test('a documentation move keeps the query', async () => {
  for (
    let [was, now] of [
      ['/technical', '/docs/technical'],
      ['/guide/querying.md', '/docs/querying.md'],
    ]
  ) {
    let req = new Request(`https://yaks.app${was}?ref=hn`)
    let said = await answer(req, site(), was)
    assertEquals(
      said!.headers.get('location'),
      `https://yaks.app${now}?ref=hn`,
    )
  }
})

// The link a person pastes into their agent (T-135903): a browser gets the
// page, an agent's fetch gets the markdown, and both are public/agent.md.
let asked = async (accept: string) => {
  let said = await answer(
    new Request(`https://yaks.app${AGENT.path}`, { headers: { accept } }),
    site(),
    AGENT.path,
  )
  assert(said)
  assertEquals(said.headers.get('vary'), 'accept')
  return { type: said.headers.get('content-type'), text: await said.text() }
}

test('the agent link is the markdown to an agent and a page to a browser', async () => {
  let text = sourceOf(`${AGENT.path}.md`)
  for (let accept of ['', '*/*', 'text/markdown, text/plain']) {
    assertEquals(await asked(accept), {
      type: 'text/markdown; charset=utf-8',
      text,
    })
  }
  let page = await asked('text/html,application/xhtml+xml,*/*;q=0.8')
  assertStringIncludes(page.type!, 'text/html')
  assertStringIncludes(page.text, `<title>${esc(AGENT.title)}</title>`)
  assertStringIncludes(page.text, '>Connect yaks.app</h1>')
  assertEquals(page.text.includes('Docs_Nav'), false)
  // The steps it hands Claude's person are the connect page's own link, and
  // the jump it offers lands on a heading the page has.
  assertStringIncludes(text, claudeAdd({}))
  let jump = /\]\(#([\w-]+)\)/.exec(text)![1]
  assertStringIncludes(page.text, `id="${jump}"`)
})

test('the drawn pages stop where the files start', async () => {
  for (let path of ['/docs/nothing', '/help', '/guide/querying']) {
    assertEquals(
      await answer(new Request(`https://yaks.app${path}`), site(), path),
      null,
      path,
    )
  }
})

// The build's drawings (assets.ts `drawn`), from the same markdown: one of
// each kind, the map, a subject and the agent's page.
let kinds = [PATH, pathOf('copy'), AGENT.path]
let markdown = (file: string) => Deno.readTextFile(docFile(file))
let drawings = new Map(
  await Promise.all(
    kinds.map(async (p) => [drawingAt(p), await drawn(p, markdown)] as const),
  ),
)
let built = (APEX?: string) => {
  let files = site()
  return {
    APEX,
    ASSETS: {
      fetch: (req: Request) => {
        let file = drawings.get(new URL(req.url).pathname)
        return file ? new Response(file) : files.ASSETS.fetch(req)
      },
    },
  } as unknown as Env
}

test('a page the build drew is the page its markdown draws, at any apex', async () => {
  for (let APEX of [undefined, 'yaks.fyi']) {
    for (let path of kinds) {
      let at = (env: Env) =>
        answer(
          new Request(`https://yaks.app${path}`, {
            headers: { accept: 'text/html' },
          }),
          env,
          path,
        ).then((r) => r!.text())
      assertEquals(
        await at(built(APEX)),
        await at({ ...site(), APEX } as Env),
        `${APEX} ${path}`,
      )
    }
  }
})
