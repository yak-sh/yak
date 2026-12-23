import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { everforest } from './everforest.ts'
import { kits, stylesheet, themes } from './kit.ts'
import { beside, type Kit } from './theme.ts'

test("a theme's colours are its stylesheet's dark ones", async () => {
  for (let [theme, { css, colors }] of Object.entries(themes)) {
    let text = await (await fetch(css())).text()
    let said = Object.fromEntries(
      [...text.matchAll(/--([\w-]+):\s*light-dark\([^,]+,\s*([^)]+)\)/g)]
        .map(([, k, v]) => [k, v]),
    )
    let { hues, ...named } = colors
    let want = {
      ...named,
      ...Object.fromEntries(hues.map((h, i) => [`hue-${i}`, h])),
    }
    for (let [name, hex] of Object.entries(want)) {
      assertEquals(said[name], hex, `${theme} --${name}`)
    }
  }
})

test("a browser without light-dark() still gets every theme's colours", async () => {
  for (let [theme, value] of Object.entries(themes)) {
    let css = await stylesheet({ kits, theme: value })
    let [, lacking = ''] = css.split('@supports not (color: light-dark(')
    let [, dark = ''] = lacking.split('prefers-color-scheme: dark')
    for (let [name, hex] of Object.entries(value.colors)) {
      if (typeof hex != 'string') continue
      assert(dark.includes(`--${name}: ${hex};`), `${theme} --${name}`)
    }
    assert(!lacking.slice(0, lacking.indexOf('@media')).includes('light-dark'))
  }
})

test('a browser gets the theme, then every part', async () => {
  let css = await stylesheet({ kits, theme: everforest })
  assert(css.indexOf('--bg:') < css.indexOf('.Dot {'))
  assert(css.includes('.Menu_Item-danger'))
})

test('a stylesheet resolves when read, and says its address as a string', () => {
  let at = beside('file:///kit/mod.ts')
  assertEquals(at('./Tile.css')().href, 'file:///kit/Tile.css')
  assertEquals(String(at('./Tile.css')), 'file:///kit/Tile.css')
})

test('a kit that names its sheets by URL, as published apps did, is read', async () => {
  let css = new URL('data:text/css,.Old%7B%7D')
  let kit = { Old: { ...kits.base.Card, css } } as unknown as Kit
  let got = await stylesheet({ kits: { kit }, theme: everforest })
  assert(got.includes('.Old{}'))
})
