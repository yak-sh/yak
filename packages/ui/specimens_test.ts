// A fill is a url() in a custom property, and a sheet rule resolves that url
// against the stylesheet that names the file. An inline style resolves it
// against the document, so below the root the texture asks for a file the
// page does not serve (T-7899). No specimen paints a fill inline: a fill is a
// class, and its rule is in a sheet.
import { assert } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup as draw } from 'react-dom/server'
import { kit } from './kit.ts'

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
