import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { kit, stylesheet } from './kit.ts'
import { linen } from './linen.ts'
import { Shell } from './Shell.ts'
import { SideNav } from './SideNav.ts'

let base = { Shell: kit.Shell, SideNav: kit.SideNav, Layer: kit.Layer }
let css = await stylesheet({ theme: linen, kits: { base } })
let page = (mod?: string) =>
  h(
    Shell,
    { mod },
    h(
      SideNav.Edge,
      { id: mod ? 'folding' : 'menu', 'data-folding': mod },
      'Places',
    ),
    h(Shell.Main, null, 'Page'),
    h(Shell.Grip),
    h(Shell.Aside, { id: mod ?? 'open' }, 'Details'),
  )
let body = renderToStaticMarkup(h('main', null, page(), page('shut')))
let { document } = parseHTML(
  `<html><head><style>${css}</style></head><body>${body}</body></html>`,
)

// On a wide screen, read each edge's transition through the selectors
// matching the rendered parts. Linkedom does not resolve motion tokens.
let sheet = document.querySelector('style')!.sheet!
let timings = (reduce: boolean) => {
  let rules = [...sheet.cssRules].flatMap((rule) => {
    if (rule.type != 4) return [rule]
    let { media, cssRules } = rule as CSSMediaRule
    let skip = reduce ? /max-width|no-preference/ : /max-width|motion: reduce/
    return skip.test(media.mediaText) ? [] : [...cssRules]
  }).filter((r): r is CSSStyleRule => r.type == 1)
  let read = (node: Element, key: string) =>
    rules.findLast((r) =>
      r.style.getPropertyValue(key) && !r.selectorText.includes('::') &&
      node.matches(r.selectorText)
    )?.style.getPropertyValue(key) ?? ''
  return (id: string) => {
    let edge = document.getElementById(id)!
    let motion = read(edge, 'transition')
    let resolved = motion.replace(
      /var\((--[\w-]+)\)/g,
      (_, t) => read(document.documentElement, t),
    )
    let moving = motion.split(' ')[0]
    return {
      time: resolved.match(/[\d.]+m?s\b/)?.[0] ?? '0s',
      value: read(edge, moving),
    }
  }
}

let duration = timings(false)
let reduced = timings(true)
let left = duration('folding').time
let open = duration('open')
let shut = duration('shut')
let still = ['open', 'shut', 'folding'].map((id) =>
  parseFloat(reduced(id).time)
)

test('desktop edges fold and unfold together, instantly with reduced motion', () => {
  assertEquals(parseFloat(duration('menu').time), 0)
  assert(parseFloat(left) > 0)
  assert(open.value != shut.value)
  assertEquals([open.time, shut.time], [left, left])
  assertEquals(still, [0, 0, 0])
})
