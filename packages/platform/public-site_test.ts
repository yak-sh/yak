import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { appTag, BROWSER, pageAt, shareable, TAGS } from './kept.ts'
import { passSite, preferSite } from './public-site-choice.ts'
import { publicPage, type Site } from './public-site.ts'
import { VERSION } from './release-file.ts'

test('public Site asks the route before sharing current release bytes', async () => {
  let release = mint()
  let path = `/boxes/api/assets/${release}/style.css`
  let req = new Request(pageAt('ada.yaks.app', path, null))
  let space = {
    slug: 'ada',
    store: 'ada.handle',
    eid: mint(),
    tier: 'plus' as const,
  }
  let app = {
    slug: 'boxes',
    eid: mint(),
    home: false,
    first: [],
    worker: '',
    source: `ada.handle/.releases/boxes/${release}`,
    access: 'public',
    version: 2,
    store: 'ada/boxes.handle',
  }
  let asked: string[] = []
  let compiled = 'a'.repeat(64)
  let site = {
    directory: () => ({
      formerly: () => Promise.resolve(null),
      former: () => Promise.resolve(null),
      page: () => Promise.resolve({ space, app, home: null }),
    }),
    withFiles: () => ({
      host: {} as ReturnType<Site['withFiles']>['host'],
      read: (_app, prefix) => (path) => {
        asked.push(prefix + path)
        return Promise.resolve(
          new Response('body { color: red }', {
            headers: { 'content-type': 'text/css', [VERSION]: 'version' },
          }),
        )
      },
      copy: () => Promise.resolve(null),
      partial: () => undefined,
      asset: () => Promise.resolve(null),
      alias: (_req, _app, _at, _path, page) => Promise.resolve(page),
      refresh: () => {},
      module: ({ name }) =>
        Promise.resolve(
          name == compiled
            ? new Response('export let view = 1')
            : new Response(null, { status: 404 }),
        ),
    }),
  } satisfies Site
  let clock = {
    time: <T>(_stage: string, work: () => Promise<T>) => work(),
    include: () => {},
  }
  let page = await publicPage(req, site, clock)
  assertEquals(await page?.text(), 'body { color: red }')
  assertStringIncludes(page?.headers.get(TAGS) ?? '', appTag(app.eid))
  assertEquals(asked, [app.source + '/style.css'])

  // The app's sign-in page is never shared, nor drawn here as the app's page.
  let signin = '/boxes/_yaks/signin'
  assertEquals(
    shareable(new Request(`https://ada.yaks.app${signin}`)),
    false,
  )
  assertEquals(
    await publicPage(
      new Request(pageAt('ada.yaks.app', signin, null)),
      site,
      clock,
    ),
    null,
  )
  assertEquals(asked.length, 1)

  // A script named by its compiled module is that module, kept for good.
  let script = (name: string) =>
    publicPage(
      new Request(
        pageAt('ada.yaks.app', '/boxes/view.ts', null, undefined, `?v=${name}`),
      ),
      site,
      clock,
    )
  let module = await script(compiled)
  assertEquals(await module?.text(), 'export let view = 1')
  assertEquals(
    module?.headers.get('content-type'),
    'text/javascript; charset=utf-8',
  )
  assertStringIncludes(module?.headers.get(BROWSER) ?? '', 'immutable')
  assertEquals((await script('f'.repeat(64)))?.status, 404)
  assertEquals(asked.length, 1)

  for (
    let [access, worker, fence] of [
      ['private', '', null],
      ['public', 'worker', null],
      ['public', '', 'pending'],
    ]
  ) {
    Object.assign(app, { access, worker, fence })
    assertEquals(await publicPage(req, site, clock), null)
  }
  assertEquals(asked.length, 1)
})

test('the gateway passes the same cache request to legacy Site', async () => {
  let req = new Request(pageAt('ada.yaks.app', '/boxes/', null))
  let asked: Request[] = []
  let route = preferSite({
    fetch: (r) => (asked.push(r), Promise.resolve(passSite())),
  }, {
    fetch: (r) => (asked.push(r), Promise.resolve(new Response('legacy'))),
  })
  assertEquals(await (await route(req)).text(), 'legacy')
  assertEquals(asked, [req, req])
})
