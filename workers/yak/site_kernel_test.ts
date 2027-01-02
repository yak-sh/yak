// The public site as the kernel serves it at the apex: the generated addresses
// and the guide read back through the assets binding. What the pages say is
// site_test.ts's, read from disk.

import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { PAGES, uriOf, WHOLE } from '../../plugins/yaks-app/guide.ts'
import { connector, kernel, meta, seed, unique } from './probe.ts'
import { ADDRESSES } from './seo.ts'
import type { Env } from './env.ts'
import * as site from './site.ts'
import { OPERATOR } from '@yaks/visits/variant'
import { UI_GUIDE } from '@yaks/serving/kept-page'
import { SHEETS } from '@yaks/site/ui-guide'
import { publicPage, type Site } from '@yaks/serving/public-site'
import { pageAt } from '@yaks/serving/kept'
import { FILE } from '@yaks/serving/release-file'
import { mint } from '@yaks/graph'
import { readAsset } from './testing.ts'
import { assets } from '../../packages/workerd/testing.ts'
import { clock } from '@yaks/workerd/timing'

test("an app's page is served with only the sheets it links, on every origin it answers at", async () => {
  let k = await kernel()
  let space = unique('kit')
  let app = 'controls'
  let host = `${space}.yaks.app`
  let custom = `${space}.test`
  let sheet = '/_app-guide.css'
  let { cookie, eids } = await seed(k, [{ slug: space, apps: [app] }])
  let agent = connector(k, cookie)
  await agent.tool('app_files', {
    space,
    app,
    path: 'index.html',
    content: '<html><head></head><body><button>Save</button></body></html>',
  })
  let preview = new URL(String(
    (await agent.answer('app_preview', {
      space,
      app,
      screenshot: false,
    })).value?.url,
  ))
  let apex = await k.at('yaks.app', sheet)
  assertEquals(apex.status, 200)
  let css = await apex.text()
  let loaded = async (name: string, path: string) => {
    let page = await k.at(name, path)
    assertEquals(page.status, 200)
    let { document } = parseHTML(await page.text())
    assertEquals(document.querySelectorAll('link[rel=stylesheet]').length, 0)
    assertEquals(document.documentElement.hasAttribute('data-yak-kit'), false)
    // The guide's own sheet answers at the same address on every origin.
    let styles = await k.at(name, sheet)
    assertEquals(styles.status, 200)
    assertStringIncludes(styles.headers.get('content-type') ?? '', 'text/css')
    assertEquals(await styles.text(), css)
    let etag = styles.headers.get('etag')
    assert(etag)
    let held = await k.at(name, sheet, { headers: { 'if-none-match': etag } })
    assertEquals(held.status, 304)
    // Releases from before `@yaks/ui/stock` link the sheet by this address.
    let linked = await k.at(name, '/_app-controls.css')
    assertEquals(linked.status, 200)
    assertStringIncludes(linked.headers.get('content-type') ?? '', 'text/css')
    let controls = await linked.text()
    assertStringIncludes(
      controls,
      '@layer yak-defaults, yak-app, yak-controls;',
    )
    assertEquals(controls.includes('@layer kit-base'), false)
    let gone = await k.at(name, '/_app-defaults.css')
    await gone.body?.cancel()
    assert(gone.status >= 400, `${name} answered ${gone.status}`)
  }
  await loaded(preview.host, preview.pathname)
  await agent.tool('app_deploy', { space, app })
  await loaded(host, `/${app}/`)
  await meta(k).apply([{
    hostname: {
      name: custom,
      serves: eids[`${space}/${app}`],
      stage: 'active',
    },
  }])
  await loaded(custom, '/')
})

test('a page written by hand keeps its own styles as written, and its guide wears the kit', async () => {
  let k = await kernel()
  let space = unique('kit')
  let app = 'old'
  let host = `${space}.yaks.app`
  let { cookie } = await seed(k, [{ slug: space, apps: [app] }])
  let agent = connector(k, cookie)
  let theme = ':root { --accent: seagreen; } button { padding: 40px; }'
  let inline = '@import "paint.css" print; button { width: 100%; }'
  for (
    let [path, content] of Object.entries({
      'index.html': `<html><head>
        <link rel="stylesheet" href="paint.css" media="screen">
        <style>${inline}</style>
      </head><body><button>Save</button></body></html>`,
      'paint.css': theme,
    })
  ) await agent.tool('app_files', { space, app, path, content })
  let preview = new URL(String(
    (await agent.answer('app_preview', { space, app, screenshot: false }))
      .value?.url,
  ))

  let opened = async (mount: string) => {
    let read = (path: string) => k.at(host, path)
    let sheets = async (path: string) => {
      let page = await read(path)
      assertEquals(page.status, 200)
      let { document } = parseHTML(await page.text())
      return document
    }
    let page = await sheets(mount)
    assertEquals(page.documentElement.hasAttribute('data-yak-kit'), false)
    let [local, ...more] = page.querySelectorAll('link[rel=stylesheet]')
    assertEquals(more.length, 0)
    assertEquals(local.getAttribute('media'), 'screen')
    let own = new URL(local.getAttribute('href')!, `https://${host}${mount}`)
    assert(own.pathname.endsWith('/paint.css'), own.pathname)
    assertEquals(await (await read(own.pathname)).text(), theme)
    assertEquals(page.querySelector('style')?.textContent, inline)

    let guide = await sheets(mount + 'style-guide')
    let [kit] = guide.querySelectorAll('link[rel=stylesheet]')
    assertEquals(kit.getAttribute('href'), `https://${host}/_app-guide.css`)
    assert(guide.querySelector('#kit-specimens'))
    assert(guide.querySelector('#guide-light'))
    assert(guide.querySelector('#guide-dark'))
    let examples = await read('/_app-specimens.js')
    assertEquals(examples.status, 200)
    assertStringIncludes(await examples.text(), 'IconButton')
  }

  await opened(preview.pathname)
  let line = await k.at(host, preview.pathname + 'api/line', {
    headers: { origin: 'null' },
  })
  assertEquals(line.status, 200)
  assertEquals(line.headers.get('access-control-allow-origin'), '*')
  assertEquals(await line.json(), { number: null, campaign: null })
  let post = await k.at(host, preview.pathname + 'api/line', {
    method: 'POST',
  })
  assertEquals(post.status, 405)
  await post.body?.cancel()

  await agent.tool('app_deploy', { space, app })
  await opened(`/${app}/`)
})

test('public Site serves the same fallback guide when it keeps a release page', async () => {
  let space = { eid: mint(), slug: 'ada', store: 'ada', tier: 'plus' as const }
  let app = {
    eid: mint(),
    slug: 'boxes',
    title: 'Boxes',
    access: 'public',
    home: false,
    first: [],
    worker: '',
    source: `ada/.releases/boxes/${mint()}`,
    version: 1,
    store: 'ada/boxes',
  }
  let entry = '<head><title>Boxes</title></head><body>Boxes app</body>'
  let site = {
    directory: () => ({
      formerly: () => Promise.resolve(null),
      former: () => Promise.resolve(null),
      page: () => Promise.resolve({ space, app, home: null }),
    }),
    withFiles: () => ({
      host: {
        ASSETS: assets(readAsset),
        script: (name) => `/${name}`,
        client: () => null,
        releaseAssets: () => Promise.resolve({}),
        pageLinks: () => Promise.resolve((url: string) => url),
        failed: (error) => {
          throw error
        },
      },
      read: () => (path) =>
        Promise.resolve(
          path == '/_redirects'
            ? new Response(null, { status: 404 })
            : new Response(entry, {
              headers: { 'content-type': 'text/html', [FILE]: 'index.html' },
            }),
        ),
      copy: () => Promise.resolve(null),
      partial: () => () => Promise.resolve(null),
      alias: (_req, _app, _at, _path, page) => Promise.resolve(page),
      asset: () => Promise.resolve(null),
      refresh: () => {},
      module: () => Promise.resolve(new Response(null, { status: 404 })),
    }),
  } satisfies Site
  let req = new Request(pageAt('ada.yaks.app', '/boxes/style-guide', null))
  let page = await publicPage(req, site, clock())
  assertEquals(page?.status, 200)
  let document = parseHTML(await page!.text()).document
  assertEquals(document.title, 'Boxes style guide')
  assert(document.querySelector('#kit-specimens'))
})

// The generated addresses, through the kernel, at the apex and not on a space's
// hostname — where robots.txt is the customer's own file (@yaks/platform/routes) and always
// has been.
test('the apex answers the crawler and the model', async () => {
  let k = await kernel()
  try {
    let robots = await k.at('yaks.app', '/robots.txt')
    assertEquals(robots.status, 200)
    assertEquals(
      robots.headers.get('content-type'),
      'text/plain; charset=utf-8',
    )
    let text = await robots.text()
    assertStringIncludes(text, 'User-agent: ClaudeBot')
    assertStringIncludes(text, 'Sitemap: https://yaks.app/sitemap.xml')

    // The icon a browser asks of every site, answered with the platform's.
    let icon = await k.at('yaks.app', '/favicon.ico', { redirect: 'manual' })
    assertEquals(icon.status, 302)
    assertStringIncludes(icon.headers.get('location') ?? '', 'favicon-32')

    // Where to report a security problem (RFC 9116), at the one address a
    // researcher or a scanner looks for it.
    let sec = await k.at('yaks.app', '/.well-known/security.txt')
    assertEquals(sec.status, 200)
    assertEquals(sec.headers.get('content-type'), 'text/plain; charset=utf-8')
    let contact = await sec.text()
    assertStringIncludes(contact, 'Contact: mailto:hello@yaks.app')
    assertStringIncludes(contact, 'Preferred-Languages: en')
    assertStringIncludes(
      contact,
      'Canonical: https://yaks.app/.well-known/security.txt',
    )
    assert(/\nExpires: \d{4}-/.test(contact), contact)

    let map = await k.at('yaks.app', '/sitemap.xml')
    assertEquals(map.status, 200)
    assertStringIncludes(
      map.headers.get('content-type') ?? '',
      'application/xml',
    )
    let xml = await map.text()
    for (let url of ADDRESSES) assertStringIncludes(xml, `<loc>${url}</loc>`)

    // The index, and the whole guide in one fetch — both read the guide's
    // files back through the assets binding, so this proves the addresses are
    // the ones that serve.
    let indexPage = await k.at('yaks.app', '/llms.txt')
    let index = await indexPage.text()
    assertStringIncludes(index, `- [The guide](${WHOLE}):`)
    for (let p of PAGES) assertStringIncludes(index, uriOf(p.slug))

    let whole = await (await k.at('yaks.app', '/llms-full.txt')).text()
    assertStringIncludes(whole, '# Building a yaks app')
    // And it says the name outright, once, at the top (T-34302, b63b2a32).
    assertStringIncludes(whole, 'The platform is yaks.app')
    for (let p of PAGES) {
      assertStringIncludes(whole, `<!-- ${uriOf(p.slug)} -->`)
    }

    // The documentation, drawn from those same files (docs.ts, T-37752): the
    // map, one subject, the technical page beside them, and the 301s the
    // addresses they moved from answer.
    let map2 = await (await k.at('yaks.app', '/docs')).text()
    let mapDoc = parseHTML(map2).document
    assertEquals(
      mapDoc.querySelector('h1#building-a-yaks-app')?.textContent,
      'Building a yaks app',
    )
    assert(mapDoc.querySelector('a[href="/docs/querying"]'))
    let onePage = await k.at('yaks.app', '/docs/querying')
    let one = await onePage.text()
    assertStringIncludes(
      one,
      '<title>Query Syntax · yaks.app</title>',
    )
    // Every page of the documentation reads beside the list of them, and a
    // drawn page also beside its own sections, linked by the ids the renderer
    // put on those headings (T-37774).
    let nav = (html: string) =>
      parseHTML(html).document.querySelector('nav[aria-label="Documentation"]')
    assert(nav(one), 'the documentation beside the page')
    let oneDoc = parseHTML(one).document
    let sections = oneDoc.querySelector('nav[aria-label="On this page"]')
    assert(sections, 'the page’s own sections')
    let jump = sections.querySelector('a[href^="#"]')?.getAttribute('href')
    assert(jump, 'a link to a section')
    assert(oneDoc.querySelector(jump), 'the section linked from the contents')
    let tech = await (await k.at('yaks.app', '/docs/technical')).text()
    assertEquals(
      parseHTML(tech).document.querySelector('h1#technical-details')
        ?.textContent,
      'Technical Details',
    )
    let here = nav(tech)?.querySelector('[aria-current="page"]')
    assertEquals(here?.getAttribute('href'), '/docs/technical')
    assertEquals(here?.textContent, 'Technical Details')

    let publicPages: [string, Response][] = [
      ['/robots.txt', robots],
      ['/.well-known/security.txt', sec],
      ['/sitemap.xml', map],
      ['/llms.txt', indexPage],
      ['/docs/querying', onePage],
    ]
    for (let [path, page] of publicPages) {
      let etag = page.headers.get('etag') ?? ''
      assert(etag, `${path} has a deploy validator`)
      let again = await k.at('yaks.app', path, {
        headers: { 'if-none-match': etag },
      })
      assertEquals(again.status, 304, path)
      assertEquals(await again.text(), '', path)
      let head = await k.at('yaks.app', path, { method: 'HEAD' })
      assertEquals(head.status, 200, path)
      assertEquals(head.headers.get('etag'), etag, path)
      assertEquals(await head.text(), '', path)
      assertEquals(again.headers.get('etag'), etag, path)
      assertStringIncludes(
        page.headers.get('cache-control') ?? '',
        'public, max-age=',
        path,
      )
    }
    assertStringIncludes(
      sec.headers.get('cache-control') ?? '',
      'max-age=60',
    )
    let mdAsked = await k.at('yaks.app', '/docs/querying', {
      headers: { accept: 'text/markdown' },
    })
    assertStringIncludes(
      mdAsked.headers.get('content-type') ?? '',
      'text/html',
    )
    assertEquals(mdAsked.headers.get('etag'), onePage.headers.get('etag'))
    await mdAsked.body?.cancel()
    let htmlAsked = await k.at('yaks.app', '/llms.txt', {
      headers: { accept: 'text/html' },
    })
    assertStringIncludes(
      htmlAsked.headers.get('content-type') ?? '',
      'text/plain',
    )
    assertEquals(htmlAsked.headers.get('etag'), indexPage.headers.get('etag'))
    await htmlAsked.body?.cancel()

    // And the whole rule, against the server that serves it: `.md` on a
    // page's own address is the file, served by the assets binding, and the
    // page is that same text drawn (T-37793).
    for (let at of ['/docs', '/docs/querying', '/docs/technical']) {
      let file = await k.at('yaks.app', `${at}.md`, { redirect: 'manual' })
      assertEquals(file.status, 200, `${at}.md`)
      assertStringIncludes(
        file.headers.get('content-type') ?? '',
        'markdown',
        `${at}.md`,
      )
      let lead = /^# (.+)$/m.exec(await file.text())![1]
      let { document } = parseHTML(await (await k.at('yaks.app', at)).text())
      assertEquals(document.querySelector('h1')?.textContent, lead, at)
    }

    for (
      let [was, now] of [
        ['/technical', '/docs/technical'],
        ['/guide.md', '/docs.md'],
        ['/guide/querying.md', '/docs/querying.md'],
      ]
    ) {
      let moved = await k.at('yaks.app', was, { redirect: 'manual' })
      await moved.body?.cancel()
      assertEquals(moved.status, 301, was)
      assertEquals(
        moved.headers.get('location'),
        `https://yaks.app${now}`,
        was,
      )
    }

    // A space with no app of that name has nothing to serve there, and the
    // apex's file is not borrowed for it.
    let theirs = await k.at('jeff.yaks.app', '/robots.txt')
    assert(!(await theirs.text()).includes('Sitemap: https://yaks.app'))
    // And `/.well-known/` on a space's hostname is the platform's, with
    // nothing of ours to say there (@yaks/platform/routes `platform`).
    let none = await k.at('jeff.yaks.app', '/.well-known/security.txt')
    await none.text()
    assertEquals(none.status, 404)

    // The public pages include listings and the static pages, so their
    // rendered bodies carry a short bound and their own ETags. A review ticket
    // and sign-in stay live.
    for (let path of ['/', '/gallery', '/pricing', '/docs', '/docs/querying']) {
      let first = await k.at('yaks.app', path)
      assertEquals(first.status, 200, path)
      assertEquals(
        first.headers.get('cache-control'),
        'public, max-age=30, must-revalidate',
        path,
      )
      let etag = first.headers.get('etag') ?? ''
      assert(etag.startsWith('W/"'), path)
      await first.body?.cancel()
      let again = await k.at('yaks.app', path, {
        headers: { 'if-none-match': etag },
      })
      assertEquals(again.status, 304, path)
      assertEquals(await again.text(), '', path)
    }
    let review = await k.at('yaks.app', '/gallery/review?t=nope')
    assertEquals(review.status, 400)
    assertEquals(review.headers.get('cache-control'), 'private, no-store')
    await review.body?.cancel()
    let login = await k.at('yaks.app', '/login')
    assertEquals(login.headers.get('cache-control'), 'private, no-store')
    await login.body?.cancel()
  } finally {
    await k.stop()
  }
})

let wanted = '12345678-1234-1234-1234-123456789abc'
let override = `yak="${wanted}"`
let seen: Headers[] = []
let forwardingEnv = {
  SITE: {
    fetch: (request: Request) => {
      seen.push(request.headers)
      let version =
        request.headers.get('Cloudflare-Workers-Version-Overrides') == override
          ? wanted
          : 'previous'
      return Promise.resolve(
        new Response('site', { headers: { 'x-yak-version': version } }),
      )
    },
  },
} as Env
let forwarded = ['/', '/gallery', '/integrations'].flatMap((path) =>
  ['GET', 'HEAD'].map((method) => ({
    path,
    method,
    request: new Request(`https://yaks.app${path}`, {
      method,
      headers: {
        'Cloudflare-Workers-Version-Overrides': override,
        'cache-control': 'no-cache',
        'if-none-match': '"site-validator"',
        cookie: 'yak_session=person-one',
      },
    }),
  }))
)

test('the anonymous site subrequest preserves deployment version overrides without forwarding credentials', async () => {
  seen.length = 0
  for (let { path, method, request } of forwarded) {
    let response = await site.forward(request, forwardingEnv, path)
    assertEquals(response.headers.get('x-yak-version'), wanted)
    assertEquals(await response.text(), method == 'HEAD' ? '' : 'site')
  }
  assertEquals(seen.length, 6)
  for (let [i, headers] of seen.entries()) {
    assertEquals(headers.get('Cloudflare-Workers-Version-Overrides'), override)
    assertEquals(headers.get('cache-control'), 'no-cache')
    assertEquals(
      headers.get('if-none-match'),
      forwarded[i].path == '/' ? null : '"site-validator"',
    )
    assertEquals(headers.get('authorization'), null)
    assertEquals(headers.get('cookie'), null)
  }
})

let firstEnv = { CF_VERSION_METADATA: { id: 'previous' } }
let nextEnv = { CF_VERSION_METADATA: { id: wanted } }
let validationRequest = (etag = '') =>
  new Request('https://site.invalid/yaks.app/', {
    headers: { 'if-none-match': etag },
  })
let validationPages = Array.from(
  { length: 5 },
  () => new Response('same site'),
)

test('a site validator changes with the deployment even when its page is unchanged', async () => {
  let first = await site.validated(
    validationRequest(),
    validationPages[0],
    firstEnv,
    '/',
  )
  assertEquals(await first.text(), 'same site')
  let etag = first.headers.get('etag')!
  assertEquals(first.headers.get('x-yak-version'), 'previous')
  let same = await site.validated(
    validationRequest(etag),
    validationPages[1],
    firstEnv,
    '/',
  )
  assertEquals(same.status, 304)
})

test('an unchanged site page revalidates against its new deployment', async () => {
  let first = await site.validated(
    validationRequest(),
    validationPages[2],
    firstEnv,
    '/',
  )
  let body = await first.text()
  let etag = first.headers.get('etag')!
  let changed = await site.validated(
    validationRequest(etag),
    validationPages[3],
    nextEnv,
    '/',
  )
  assertEquals(changed.status, 200)
  assertEquals(await changed.text(), body)
  assertEquals(changed.headers.get('x-yak-version'), wanted)
  let current = changed.headers.get('etag')!
  assertEquals(current == etag, false)
  let validated = await site.validated(
    validationRequest(current),
    validationPages[4],
    nextEnv,
    '/',
  )
  assertEquals(validated.status, 304)
  assertEquals(validated.headers.get('x-yak-version'), wanted)
})

// The Operator page asks for email until its form is named in the filing.
test('the Operator page asks for email even when texting is enabled', async () => {
  let texting = {
    TEXT_SIGNUP: 'on',
    TELNYX_API_KEY: 'a-key',
    PHONE_SENDER: { via: 'telnyx', number: '+18885550100' },
  } as unknown as Env
  assertEquals(await site.drawn({} as Env, OPERATOR), `${OPERATOR}-email`)
  assertEquals(await site.drawn(texting, OPERATOR), `${OPERATOR}-email`)
  assertEquals(await site.drawn({} as Env, '/'), '/')
})

test("Site keeps the stranger's sign-in card, with its validator", async () => {
  let env = { APEX: 'yaks.app' } as unknown as Env
  let ask = (etag = '') =>
    site.fetch(
      new Request(site.at(env, '/login'), {
        headers: { 'if-none-match': etag },
      }),
      env,
    )
  let card = await ask()
  assertEquals(card.status, 200)
  assertEquals(
    card.headers.get('cache-control'),
    'public, max-age=30, stale-while-revalidate=86400, stale-if-error=0',
  )
  let { document } = parseHTML(await card.text())
  let sheet = document.querySelector('link[rel=stylesheet]')!.getAttribute(
    'href',
  )
  assertEquals(card.headers.get('link'), `<${sheet}>; rel=preload; as=style`)
  assertEquals(document.querySelector('script[src$="/_dates.js"]'), null)
  let form = document.querySelector('form')!
  assertEquals(form.getAttribute('action'), '/login')
  assertEquals(form.querySelector('[name=return]'), null)
  let again = await ask(card.headers.get('etag')!)
  assertEquals(again.status, 304)
})

// Both style guides are public: the site's own, and the kit's whole guide
// beside it (ui-guide.ts), each kept from search. A visitor signed out reads
// them, never the sign-in card a space's address would send them to.
test('a visitor signed out reads both style guides', async () => {
  let k = await kernel()
  try {
    let own = await k.at('yaks.app', '/style-guide', { redirect: 'manual' })
    assertEquals(own.status, 200)
    let { document } = parseHTML(await own.text())
    assertEquals(
      document.querySelector('meta[name="robots"]')?.getAttribute('content'),
      'noindex, follow',
    )
    assert(document.querySelector(`a[href="${UI_GUIDE}"]`))

    let at = (query = '') =>
      k.at('yaks.app', UI_GUIDE + query, { redirect: 'manual' })
    let kit = await at()
    assertEquals(kit.status, 200)
    assertEquals(kit.headers.get('x-robots-tag'), 'noindex, follow')
    let guide = parseHTML(await kit.text()).document
    let groups = [...guide.querySelectorAll('.Catalog_Heading')]
      .map((h) => h.textContent)
    for (let group of ['Controls', 'Lists', 'UX base']) {
      assert(groups.includes(group), `no ${group} in ${groups}`)
    }
    let sheets = (doc: Document) =>
      [...doc.querySelectorAll('link[rel="stylesheet"]')]
        .map((l) => new URL(l.getAttribute('href')!).pathname)

    assertEquals(sheets(guide), [
      '/_guide.theme.clover.css',
      '/_guide.skin.clover.css',
    ])
    // Each part is shown as the iPhone draws it too, beside the browser's.
    let button = guide.getElementById('Button')!
    let phones = [...button.querySelectorAll('.Gallery-beside')]
      .map((g) => g.querySelectorAll('.Gallery_Stage')[1])
    assert(phones.length && phones.every((s) => s.innerHTML.trim()))

    // Each theme and skin a tab offers dresses the page in its own sheets,
    // and every one answers.
    let dressed = parseHTML(
      await (await at('?theme=rosepine&skin=paper'))
        .text(),
    ).document
    assertEquals(sheets(dressed), [
      '/_guide.theme.rosepine.css',
      '/_guide.skin.paper.css',
    ])
    for (let sheet of SHEETS) {
      let css = await k.at('yaks.app', `/${sheet}`)
      assertEquals(css.status, 200, sheet)
      assert((await css.text()).length > 1000, sheet)
    }
  } finally {
    await k.stop()
  }
})
