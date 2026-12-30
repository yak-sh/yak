import { equal, ok, test } from '@yaks/testing'
import {
  assetLoads,
  assetMaps,
  assetUrl,
  sheetImports,
  sheetJoined,
  unfoundSaid,
  withPack,
} from './asset-url.ts'
import type { LinkRewriter } from './page-links.ts'
import { type Assets, IMPORTS } from '@yaks/platform/fingerprint'

let P = 'https://yaks.app/__m/p.js'
let a = { sha: '', original: '', type: '' }
let assets: Assets = {
  'main.ts': { ...a, module: 'm' },
  'lib/n.ts': { ...a, module: 'n' },
  [IMPORTS]: {
    ...a,
    imports: { preact: P },
    graph: { './main.ts': ['./lib/n.ts'], './lib/n.ts': ['preact'], [P]: [] },
  },
}
let page = '<head></head><script type="module" src="./main.ts"></script>'
let mapOf = (html: string) =>
  JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)![1])
    .imports

test('a packed page loads its pack, its chunks and its packages, and none of its own modules', () => {
  let html = assetMaps(
    page,
    '/box/',
    '/box/',
    'r',
    () => false,
    '/box/',
    null,
    () => true,
    withPack(assets, {
      entries: { 'main.ts': 'pack-0.js' },
      files: { 'pack-0.js': 'e', 'chunk-x.js': 'c' },
      links: { 'pack-0.js': ['./chunk-x.js'], 'chunk-x.js': ['preact'] },
    }),
  )
  let map = mapOf(html)
  equal(map['/box/main.ts'], '/box/pack-0.js?v=e')
  equal(map['/box/chunk-x.js'], '/box/chunk-x.js?v=c')
  let preloads = [...html.matchAll(/modulepreload" href="([^"]+)"/g)]
    .map(([, href]) => href)
  equal(preloads, ['/box/chunk-x.js?v=c', P])
})

test("a page's reference to a pack's file stays at the app's root", () => {
  let packed = withPack(assets, {
    entries: { 'main.ts': 'pack-0.js' },
    files: { 'pack-0.js': 'e', 'chunk-x.js': 'c' },
    links: { 'pack-0.js': ['./chunk-x.js'], 'chunk-x.js': [] },
  })
  let at = (ref: string) =>
    assetUrl(
      ref,
      '/box/',
      '/box/',
      'r',
      () => false,
      '/box/',
      () => true,
      packed,
    )
  equal(
    [at('/box/chunk-x.js?v=c'), at('./main.ts')],
    ['/box/chunk-x.js?v=c', '/box/pack-0.js?v=e'],
  )
})

// A page's loads are moved after its map and preloads are written, so what
// they already name passes through again.
test('a compiled module is named once, whichever script shares its name', () => {
  let [ts, js] = ['a', 'b'].map((c) => c.repeat(64))
  let both: Assets = {
    'main.ts': { ...a, module: ts },
    'main.js': { ...a, module: js },
    [IMPORTS]: { ...a, imports: {} },
  }
  let at = (ref: string) =>
    assetUrl(ref, '/', '/', 'r', () => false, '/', () => true, both)
  equal([at('./main.ts'), at('./main.js')], [
    `/main.js?v=${ts}`,
    `/main.js?v=${js}`,
  ])
  equal(at(at('./main.ts')), at('./main.ts'))
})

test('a pack refused, or none, leaves the page on its modules', () => {
  for (let pack of [null, { refused: 'computes an import' }]) {
    let html = assetMaps(
      page,
      '/box/',
      '/box/',
      'r',
      () => false,
      '/box/',
      null,
      () => true,
      withPack(assets, pack),
    )
    equal(mapOf(html)['/box/main.ts'], '/box/main.js?v=m')
    ok(html.includes('href="/box/lib/n.js?v=n"'), html)
  }
})

// A release whose scripts reach some of what it holds: main.ts imports
// lib/n.ts and later views.ts, which later imports marked; marked's package
// imports hl. Nothing reaches other.ts, x_test.ts or `unused`.
let M = 'https://yaks.app/__m/md.js', H = 'https://yaks.app/__m/hl.js'
let U = 'https://yaks.app/__m/u.js'
let wide = (later?: Record<string, string[]>): Assets => ({
  'main.ts': { ...a, module: 'm' },
  'lib/n.ts': { ...a, module: 'n' },
  'views.ts': { ...a, module: 'v' },
  'other.ts': { ...a, module: 'o' },
  'x_test.ts': { ...a, module: 't' },
  [IMPORTS]: {
    ...a,
    imports: { preact: P, marked: M, hl: H, unused: U },
    graph: {
      './main.ts': ['./lib/n.ts'],
      './lib/n.ts': ['preact'],
      './views.ts': [],
      './other.ts': ['unused'],
      './x_test.ts': ['./main.ts'],
      [P]: [],
      [U]: [],
    },
    ...later ? { later } : {},
  },
})
let reaching = {
  './main.ts': ['./views.ts'],
  './views.ts': ['marked'],
  [M]: ['hl'],
}
let named = (html: string, assets: Assets) =>
  Object.keys(mapOf(
    assetMaps(html, '/', '/', 'r', () => false, '/', null, () => true, assets),
  )).filter((key) => !key.startsWith('/api/')).sort()

test("a page's map names only what its scripts may load", () => {
  equal(named(page, wide(reaching)), [
    '/lib/n.ts',
    '/main.ts',
    '/views.ts',
    'hl',
    'marked',
    'preact',
  ])
  let inline = '<script type="module">import "preact"; import("/views.ts")' +
    '</script>'
  equal(named(inline, wide(reaching)), ['/views.ts', 'hl', 'marked', 'preact'])
  let rooted = { ...reaching, './views.ts': ['/other.ts'] }
  equal(named(page, wide(rooted)).includes('unused'), true)
})

test('a page whose scripts may load anything, or whose release does not say, names everything', () => {
  let all = named(page, wide())
  equal(all.length, 9)
  equal(named(page, wide({ ...reaching, './views.ts': ['*'] })), all)
  for (
    let html of [
      '<script>import(name)</script>',
      '<script type="importmap">{"imports":{}}</script>' + page,
    ]
  ) equal(named(html, wide(reaching)).length, 9)
})

test("a packed page's map names what its pack may load", () => {
  let packed = (later?: Record<string, string[]>) =>
    withPack(wide(reaching), {
      entries: { 'main.ts': 'pack-0.js' },
      files: { 'pack-0.js': 'e', 'chunk-x.js': 'c' },
      links: { 'pack-0.js': ['./chunk-x.js'], 'chunk-x.js': [] },
      ...later ? { later } : {},
    })
  equal(named(page, packed({ 'chunk-x.js': ['marked'] })), [
    '/chunk-x.js',
    '/main.ts',
    '/pack-0.js',
    'hl',
    'marked',
  ])
  equal(named(page, packed()).length, 11)
})

test('a folder key a release kept at a module is left out of the map', () => {
  // No `later`, so the page names everything its release does.
  let kept: Assets = {
    ...assets,
    [IMPORTS]: {
      ...assets[IMPORTS],
      imports: { preact: P, 'preact/': P, 'icons/': 'https://cdn.test/i/' },
    },
  }
  let map = mapOf(
    assetMaps(page, '/', '/', 'r', () => false, '/', null, () => true, kept),
  )
  equal([map.preact, map['preact/'], map['icons/']], [
    P,
    undefined,
    'https://cdn.test/i/',
  ])
})

// What a refused release says of each file it lacks: where else the file is,
// in the live release and in the other open drafts.
test('a release missing a file says where else the file is', () => {
  let queue = {
    file: 'admin/admin.js',
    ref: './queue.js',
    missing: 'admin/queue.js',
    imports: true,
  }
  let said = (
    version: number | null,
    live: Record<string, string>,
    siblings: [string, Record<string, string>][],
  ) => unfoundSaid([queue], version, live, siblings, 'd1').text.split('\n')[1]
  let held = { 'admin/queue.js': 'sha' }
  let lacks = 'admin/admin.js imports ./queue.js, and there is no ' +
    'admin/queue.js in the release candidate.'
  equal(
    said(1, {}, [['d2', {}]]),
    `${lacks} Absent in live v1. Absent from every other open draft.`,
  )
  equal(
    said(1, {}, [['d2', held], ['d3', {}]]),
    `${lacks} Absent in live v1. Present in open draft d2.`,
  )
  equal(
    said(2, held, [['d2', held], ['d3', held]]),
    `${lacks} Present in live v2. Present in open drafts d2, d3.`,
  )
  equal(
    said(null, {}, []),
    `${lacks} There is no live release. Absent from every other open draft.`,
  )
  let many = Array.from({ length: 22 }, (_, i) => ({ ...queue, ref: `${i}` }))
  let lines = unfoundSaid(many, 1, {}, [], 'd1').text.split('\n')
  equal(
    lines[0],
    'nothing went live: this release is missing files its pages load:',
  )
  equal(lines.at(-2), 'and 2 more')
  equal(
    lines.at(-1),
    'Write each one with app_files(draft: "d1"), or change the reference, ' +
      'then deploy again.',
  )
})

test("a page links the sheets its scripts' toolkit modules link, ahead of its own, so it paints once", () => {
  let S = 'https://yaks.app/__m/s.js'
  let K = 'https://yaks.app/__m/b/wear-linen.css'
  let kit: Assets = {
    ...assets,
    'kit.js': { ...a, module: 'k' },
    [IMPORTS]: {
      ...a,
      imports: { preact: P, '@yaks/ui/stock': S },
      graph: {
        './main.ts': ['./lib/n.ts'],
        './lib/n.ts': ['preact'],
        './kit.js': ['@yaks/ui/stock'],
        [P]: [],
        [S]: [],
      },
      sheets: { [S]: [K] },
    },
  }
  let maps = (html: string, assets: Assets) =>
    assetMaps(html, '/', '/', 'r', () => false, '/', null, () => true, assets)
  let own = '<head><link rel="stylesheet" href="./theme.css"></head>'
  let html = maps(own + '<script type="module" src="./kit.js"></script>', kit)
  let links = [...html.matchAll(/rel="stylesheet" href="([^"]+)"/g)]
    .map(([, href]) => href)
  equal(links, [K, './theme.css'])
  // A page that never reaches the kit links nothing more.
  equal(
    maps(own + '<script type="module" src="./main.ts"></script>', kit)
      .includes(K),
    false,
  )
})

declare let HTMLRewriter: { new (): LinkRewriter }
let css = (sha: string, links: string[] = []) => ({
  ...a,
  sha,
  type: 'text/css; charset=utf-8',
  links,
})
let styled: Assets = {
  'ui/all.css': css('s0', ['ui/theme.css', 'ui/a b.css', 'gone.css']),
  'ui/theme.css': css('s1', ['ui/base.css', 'ui/dot.png']),
  'ui/a b.css': css('s2', ['ui/base.css', 'ui/all.css']),
  'ui/base.css': css('s3'),
  'ui/dot.png': { ...a, sha: 's4', type: 'image/png' },
}
let loaded = (html: string) => {
  let move = (ref: string) =>
    assetUrl(
      ref,
      '/box/',
      '/box/',
      'r',
      () => false,
      '/box/',
      () => true,
      styled,
    )
  let imports = (ref: string) =>
    sheetImports(
      ref,
      '/box/',
      '/box/',
      () => false,
      '/box/',
      () => true,
      styled,
    )
  return assetLoads(new HTMLRewriter(), move, (s) => s, false, imports)
    .transform(new Response(html)).text()
}
let preload = (sha: string, path: string, more = '') =>
  `<link rel="preload" as="style" href="/box/api/assets/${sha}/${path}"${more}>`

test('a page preloads each sheet its stylesheet imports, at any depth, once', async () => {
  let link = '<link rel="stylesheet" href="ui/all.css">'
  let tags = preload('s1', 'ui/theme.css') + preload('s2', 'ui/a%20b.css') +
    preload('s3', 'ui/base.css')
  let sent = '<link rel="stylesheet" href="/box/api/assets/s0/ui/all.css">'
  equal(await loaded(link + link), sent + tags + sent)
})

test("a preload keeps its stylesheet's media, and none is made for a sheet not in use", async () => {
  ok((await loaded('<link rel=stylesheet media="print" href="ui/theme.css">'))
    .endsWith(preload('s3', 'ui/base.css', ' media="print"')))
  for (
    let link of [
      '<link rel="alternate stylesheet" href="ui/all.css">',
      '<link rel="stylesheet" disabled href="ui/all.css">',
      '<link rel="stylesheet" href="https://cdn.test/ui/all.css">',
      '<link rel="stylesheet" href="ui/base.css">',
    ]
  ) ok(!(await loaded(link)).includes('preload'), link)
})

test('a stylesheet link names its joined file, and no preloads', async () => {
  let assets = { ...styled, '__sheets/ui/all.css': css('j') }
  let at = (ref: string) =>
    sheetJoined(ref, '/box/', '/box/', () => false, '/box/', () => true, assets)
  let html = await assetLoads(
    new HTMLRewriter(),
    (ref) => ref,
    (s) => s,
    false,
    () => ['no'],
    at,
  ).transform(new Response('<link rel="stylesheet" href="ui/all.css">')).text()
  equal(
    html,
    '<link rel="stylesheet" href="/box/api/assets/j/__sheets/ui/all.css">',
  )
  equal(at('ui/theme.css'), null)
})

test('a page preloads the JSON its pack imports, at the address the import asks for', () => {
  let html = assetMaps(
    page,
    '/box/',
    '/box/',
    'r',
    () => false,
    '/box/',
    null,
    () => true,
    withPack({ ...assets, 'data.json': { ...a } }, {
      entries: { 'main.ts': 'pack-0.js' },
      files: { 'pack-0.js': 'x' },
      links: { 'pack-0.js': ['./data.json', './gone.json'] },
    }),
  )
  ok(
    html.includes(
      '<link rel="modulepreload" as="json" href="/box/data.json">',
    ),
    html,
  )
  equal(html.includes('gone.json'), false)
})

test('a preload of JSON stays where the import asks for it when the page moves to its release', async () => {
  let move = (ref: string) => `/box/api/assets/r/${ref}`
  let sent = (html: string) =>
    assetLoads(new HTMLRewriter(), move, (s) => s, false)
      .transform(new Response(html)).text()
  let json = '<link rel="modulepreload" as="json" href="/box/data.json">'
  equal(await sent(json), json)
  equal(
    await sent('<link rel="modulepreload" href="n.js">'),
    '<link rel="modulepreload" href="/box/api/assets/r/n.js">',
  )
})
