import { equal, ok, test } from '@yaks/testing'
import { digest } from '@yaks/graph/sha256'
import { type Assets, fingerprints } from './fingerprint.ts'
import { JOINED, joinedSheets } from './joined-sheets.ts'

let store = (config = {}) => {
  let text: Record<string, string> = {}
  let reads = 0
  let write = async (css: string) => {
    let sha = await digest(new TextEncoder().encode(css))
    text[sha] = css
    return sha
  }
  let read = (sha: string) => (reads++, Promise.resolve(text[sha]))
  let release = async (files: Record<string, string>, previous?: Assets) => {
    let named: Record<string, string> = {}
    for (let [path, css] of Object.entries(files)) {
      named[path] = await write(css)
    }
    let assets = await fingerprints(named, config, read, write, previous)
    reads = 0
    let joined = await joinedSheets(assets, read, write, previous)
    return { assets, joined, reads, css: (at: string) => text[joined[at]?.sha] }
  }
  return release
}
let all = JOINED + 'ui/all.css'

let nested = {
  'ui/all.css': "@import './a.css';@import './b.css' print;.T{top:0}",
  'ui/a.css': "@import '../base/reset.css';.A{background:url(dot.png)}",
  'ui/b.css': "@import '../base/reset.css';.B{left:0}",
  'base/reset.css': '.R{background:url("../ui/dot.png")}',
  'ui/dot.png': 'dot',
}
let made = await store()(nested)
test('a sheet is joined with its imports in the order they apply, under their conditions', () => {
  let dot = `../../../${made.assets['ui/dot.png'].sha}/ui/dot.png`
  let css = made.css(all).replaceAll(/\n/g, '').replaceAll(/["']/g, '')
  let reset = `.R{background:url(${dot})}`
  equal(
    css,
    `${reset}.A{background:url(${dot})}@media print{${reset}.B{left:0}}.T{top:0}`,
  )
  equal(
    Object.keys(made.joined).sort(),
    ['a', 'all', 'b'].map((name) => `${JOINED}ui/${name}.css`),
  )
})

let release = store()
let first = await release(nested)
let had = { ...first.assets, ...first.joined }
let same = await release(nested, had)
let edited = await release({ ...nested, 'base/reset.css': '.R{top:1px}' }, had)
test('a joined sheet is made again only once something in it changed', () => {
  equal([same.reads, same.joined], [0, first.joined])
  ok(edited.css(all).includes('.R{top:1px}'))
})

for (
  let [why, css] of [
    ['an open block', '.A{top:0'],
    ['a namespace', '@namespace url(x);.A{top:0}'],
    [
      "another site's import inside an import",
      "@import 'https://a.test/x.css';",
    ],
  ]
) {
  let left = await store()({ 'all.css': "@import './a.css';", 'a.css': css })
  test(`a sheet importing ${why} is left as it is written`, () => {
    equal(left.joined[JOINED + 'all.css'], undefined)
  })
}

let open = (list: string[]) =>
  store({ assets: { public: list } })({
    'all.css': "@import './a.css';",
    'a.css': '.A{top:0}',
  })
let [some, every] = [await open(['all.css']), await open(['all.css', 'a.css'])]
test('a joined sheet is public only where everything in it is', () => {
  equal(some.joined[JOINED + 'all.css'].public, undefined)
  equal(every.joined[JOINED + 'all.css'].public, true)
})
