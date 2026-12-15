import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { block } from './el.ts'
import { Body } from './Body.ts'
import { SideNav } from './SideNav.ts'
import { Tabs } from './Tabs.ts'
import { MessageQuote } from './Transcript.ts'
import { Turns } from './Turns.ts'
import { Surface } from './Surface.ts'
import { sheet, sheets } from './kit.ts'
import { linen } from './linen.ts'
import { pencil } from './pencil.ts'
import type { Composition } from './theme.ts'

// No base kit, named skin entry or appearance CSS for this component.
let Receipt = block(Surface, 'Receipt', {
  Action: Surface.Press,
  Choices: Surface.Raised,
  Value: Surface.Well,
})
let composition: Composition = {
  theme: linen,
  skin: pencil,
  kits: {
    extra: {
      Receipt: {
        Component: Receipt,
        css: () =>
          new URL('data:text/css,.Receipt { display: grid; gap: 1em }'),
        description: 'A receipt',
        sheet: () => ({ Receipt: { gap: true } }),
        specimens: () => [],
      },
    },
  },
}
let styles = await sheets(composition)
let css = styles.map(([, css]) => css).join('\n')
let { document } = parseHTML(
  `<html><head><style>${css}</style></head><body>${
    renderToString(
      h(
        Receipt,
        {},
        h(Receipt.Action, { type: 'button' }, 'Print'),
        h(Receipt.Choices, {}, 'Choices'),
        h(Receipt.Value, { value: '42' }),
      ),
    )
  }</body></html>`,
)
let cssRules = [...document.querySelector('style')!.sheet!.cssRules]
let rules = cssRules.filter((rule) => rule.type == 1) as CSSStyleRule[]
// Read declarations through the emitted selector, so this fails when a new
// class falls outside the shared drawing rule. This does not render pixels.
let matching = (part: string, property: string, pseudo = '') => {
  let node = document.querySelector(part)!
  return rules.filter(({ selectorText, style }) => {
    if (!selectorText.endsWith(pseudo) || !style.getPropertyValue(property)) {
      return false
    }
    let selector = selectorText.slice(0, selectorText.length - pseudo.length)
    return !/::|:(hover|active|focus-visible|disabled)/.test(selector) &&
      node.matches(selector)
  })
}

test('a component absent from the skin inherits its surface paint in a subset kit', () => {
  assertEquals(styles.map(([name]) => name), ['theme', 'Surface', 'Receipt'])
  assertEquals(pencil.Receipt, undefined)
  assert(matching('.Receipt', 'background').length)
  assert(matching('.Receipt', 'border', '::after').length)
  assert(matching('.Receipt_Action', 'box-shadow', '::before').length)
  // Its hatch is cut by nothing but its own corners, whatever their radius.
  assertEquals(matching('.Receipt_Action', 'clip-path', '::before'), [])
  assertEquals(
    matching('.Receipt_Action', 'border-radius', '::before')
      .map((rule) => rule.style.getPropertyValue('border-radius')),
    ['inherit'],
  )
  assert(matching('.Receipt_Choices', 'box-shadow').length)
  assert(matching('.Receipt_Value', 'box-shadow').length)
  let tokens = rules.find((rule) =>
    rule.style.getPropertyValue('--raised-hatch') == 'var(--hatch)'
  )!
  assertEquals(tokens.style.getPropertyValue('--edge-filter'), 'var(--drawn)')
  assertEquals(tokens.style.getPropertyValue('--raised-hatch'), 'var(--hatch)')
  assert(sheet(composition).Surface_Press)
  assert(sheet(composition).Surface_Well)
})

// Linkedom has no pointer. Match the emitted state selectors against a
// button carrying the corresponding attributes, including nested rules.
let statePaint = (action: Element, property: string) => {
  let paints = (
    state: 'hover' | 'active' | 'focus-visible',
    list = cssRules,
    parent = '',
  ): boolean =>
    list.some((rule) => {
      if (rule.type == 4) {
        let media = rule as CSSMediaRule
        return media.media.mediaText == '(hover: hover) and (pointer: fine)' &&
          paints(state, [...media.cssRules], parent)
      }
      if (rule.type != 1) return false
      let { selectorText, style, cssRules: children } = rule as CSSStyleRule
      let selector = selectorText.replaceAll('&', parent)
      if (children?.length && paints(state, [...children], selector)) {
        return true
      }
      return selector.includes(':' + state) && !selector.includes('::') &&
        !!style.getPropertyValue(property) &&
        action.matches(
          selector.replace(/:(hover|active|disabled|focus-visible)\b/g, '[$1]'),
        )
    })
  return paints
}

test('a press replaces hover until release and leaves unavailable actions alone', () => {
  let action = document.querySelector('.Receipt_Action')!.cloneNode(
    false,
  ) as HTMLElement
  let paints = statePaint(action, 'background')
  action.setAttribute('hover', '')
  assert(paints('hover'))
  action.setAttribute('active', '')
  assert(!paints('hover'))
  assert(paints('active'))
  action.removeAttribute('active')
  assert(paints('hover'))
  for (let attr of ['disabled', 'aria-busy', 'aria-pressed']) {
    action.setAttribute(attr, 'true')
    assert(!paints('hover'))
    action.setAttribute('active', '')
    assert(!paints('active'))
    action.removeAttribute('active')
    action.removeAttribute(attr)
  }
})

test('only links in prose take the link underline on hover and focus', () => {
  let link = { href: '#row-original' }
  let { document } = parseHTML(renderToString(
    h(
      'div',
      {},
      h('a', link, 'Original'),
      h(Body.Link, link, 'Original'),
      h(Turns.Who, link, 'You'),
      h(MessageQuote, { id: 'original', sender: 'You', text: 'A message' }),
    ),
  ))
  let [anchor, prose, open, quote] = document.querySelectorAll('a')
  assertEquals(document.querySelector('.Turns_Who')?.closest('a'), null)
  assertEquals(open.getAttribute('href'), link.href)
  assertEquals(quote.getAttribute('href'), link.href)
  for (let state of ['hover', 'focus-visible'] as const) {
    for (let part of [anchor, prose, open, quote]) {
      part.setAttribute(state, '')
      assertEquals(
        statePaint(part, 'text-decoration-line')(state),
        part == anchor || part == prose,
      )
      part.removeAttribute(state)
    }
  }
})

test('navigation tabs brighten and press without the link underline', () => {
  let link = { href: '/archive' }
  let { document } = parseHTML(renderToString(
    h(
      'div',
      {},
      h(SideNav.Link, link, 'Archive'),
      h(Tabs, { mod: 'page' }, h(Tabs.Tab, link, 'Archive')),
    ),
  ))
  let [side, page] = document.querySelectorAll('a')
  for (let tab of [side, page]) {
    let paints = statePaint(tab, 'background-color')
    tab.setAttribute('hover', '')
    assert(!statePaint(tab, 'text-decoration-line')('hover'))
    assert(paints('hover'))
    tab.setAttribute('active', '')
    assert(!paints('hover'))
    assert(paints('active'))
  }
})
