// A fill is a url() in a custom property, and a sheet rule resolves that url
// against the stylesheet that names the file. An inline style resolves it
// against the document, so below the root the texture asks for a file the
// page does not serve (T-7899). No specimen paints a fill inline: a fill is a
// class, and its rule is in a sheet.
import { assert } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup as draw } from 'react-dom/server'
import { clover, cloverSkin } from './clover.ts'
import { composition, kit, sheets } from './kit.ts'
import { pencil } from './pencil.ts'

let painted = /var\(--[\w-]*fill|var\(--(texture|grain)\b/

test('no specimen in the kit paints a fill or the texture in an inline style', () => {
  for (let [part, { specimens }] of Object.entries(kit)) {
    for (let [label, node] of specimens?.() ?? []) {
      let { document } = parseHTML(`<body>${draw(node)}</body>`)
      for (let el of document.querySelectorAll('[style]')) {
        let style = el.getAttribute('style') ?? ''
        assert(!painted.test(style), `${part}, ${label}: ${style}`)
      }
    }
  }
})

// An app's guide draws these over the app's own theme, which may set colours
// for one scheme only: a specimen that forces the other mixes the two.
test("specimens take the page's colour scheme, and a password field has its form", () => {
  for (let [part, { specimens }] of Object.entries(kit)) {
    for (let [label, node] of specimens?.() ?? []) {
      let { document } = parseHTML(`<body>${draw(node)}</body>`)
      assert(
        !document.querySelector('[style*="color-scheme"]'),
        `${part}, ${label} forces a colour scheme`,
      )
      for (let field of document.querySelectorAll('input[type=password]')) {
        assert(field.closest('form'), `${part}, ${label}: no form`)
      }
    }
  }
})

// The guide is drawn from specimens, so a class a part's sheet styles, in the
// kit or under a skin, is seen there only when a specimen wears it.
let looks = {
  kit: composition,
  clover: { ...composition, theme: clover, skin: cloverSkin },
  pencil: { ...composition, skin: pencil },
}
let styled = Object.fromEntries(
  await Promise.all(
    Object.entries(looks).map(async ([look, c]) => [look, await sheets(c)]),
  ),
) as Record<string, [string, string][]>

test('every class a part is styled by is worn by a specimen', () => {
  let worn = new Set(
    Object.values(kit).flatMap(({ specimens }) =>
      (specimens?.() ?? []).flatMap(([, node]) =>
        [...draw(node).matchAll(/class="([^"]+)"/g)]
          .flatMap((m) => m[1].split(/\s+/))
      )
    ),
  )
  let missing = Object.entries(styled).flatMap(([look, parts]) =>
    parts.filter(([part]) => part != 'base' && Object.hasOwn(kit, part))
      .flatMap(([part, css]) =>
        [
          ...css.replace(/\/\*[\s\S]*?\*\//g, '')
            .matchAll(/\.([A-Z][\w-]*)/g),
        ].map((m) => m[1])
          .filter((c) => c.split(/[_-]/)[0] == part && !worn.has(c)).map((c) =>
            `${look}: .${c}`
          )
      )
  )
  assert(
    !missing.length,
    `no specimen wears ${[...new Set(missing)].join(', ')}`,
  )
})
