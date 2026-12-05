import { equal, ok, test } from '@yaks/testing'
import { assetMaps, assetUrl, withPack } from './asset-url.ts'
import { type Assets, IMPORTS } from './fingerprint.ts'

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
    equal(mapOf(html)['/box/main.ts'], '/box/main.ts?v=m')
    ok(html.includes('href="/box/lib/n.ts?v=n"'), html)
  }
})
