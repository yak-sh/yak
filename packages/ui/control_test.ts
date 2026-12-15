/** Every control stands one height a size, whatever it is and whatever the
 * skin: read through the kit's own stylesheet, a Field, a Select, a
 * Select.Button, a Button, an IconButton and a kit page's native ones in a
 * row are each as tall as the others. Under a coarse pointer both sizes
 * rise together to 44px (2.75rem), the touch target. */
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { gouache } from './gouache.ts'
import { kits, sheets, skins } from './kit.ts'
import { specimens } from './Select.ts'

let row = (name: string) => specimens().find(([said]) => said == name)![1]
let natives = h(
  'div',
  {},
  h('input', { 'aria-label': 'Name' }),
  h('select', { 'aria-label': 'Role' }, h('option', {}, 'Editor')),
  h('button', { type: 'button' }, 'Invite'),
  h('input', { type: 'submit', value: 'Save' }),
)
let rows = ['Every control', 'Every control, small']
// What each row, and the natives, stand at: by pointer, default then small.
let want = {
  fine: ['max(2.25rem, 0px)', 'max(2rem, 0px)'],
  coarse: ['max(2.75rem, 2.5rem)', 'max(2.75rem, 2.5rem)'],
}

let HEIGHTS = [
  'height',
  'min-height',
  'max-height',
  'block-size',
  'min-block-size',
  'max-block-size',
]

// A part that keeps its rendering across skins is parsed only once.
let parsed = new Map<string, CSSRuleList>()
let rulesFor = (css: string) => {
  let list = parsed.get(css)
  if (!list) {
    let { document } = parseHTML(`<style>${css}</style>`)
    list = document.querySelector('style')!.sheet!.cssRules
    parsed.set(css, list)
  }
  return list
}

// The page a browser gets: the kit's stylesheet, in `skin`, over the rows,
// under a fine or a coarse pointer.
let page = async (
  skin: keyof typeof skins | undefined,
  pointer: keyof typeof want,
) => {
  let css = await sheets({
    kits,
    theme: gouache,
    skin: skin ? skins[skin] : undefined,
  })
  let body = [...rows.map(row), natives]
    .map((node) => `<section>${renderToString(node)}</section>`).join('')
  let { document } = parseHTML(
    `<html data-yak-kit><body>${body}</body></html>`,
  )
  // Only the rules that say what is read here, each node matched once.
  let read = [
    ...HEIGHTS,
    'box-sizing',
    '--control-height',
    '--control-small',
    '--tap',
  ]
  // A media rule's own rules count where its query holds for `pointer`.
  let holds = (media: string) =>
    !/pointer:\s*coarse/.test(media) || pointer == 'coarse'
  let flat = (list: CSSRuleList): CSSRule[] =>
    [...list].flatMap((rule) =>
      rule.type == 4
        ? holds((rule as CSSMediaRule).media.mediaText)
          ? flat((rule as CSSMediaRule).cssRules)
          : []
        : [rule]
    )
  let rules = (css.flatMap(([, text]) => flat(rulesFor(text)))
    .filter((rule) => rule.type == 1) as CSSStyleRule[])
    .filter((rule) =>
      !/::|:(hover|active|focus|disabled)/.test(rule.selectorText) &&
      Array.from(rule.style).some((property) => read.includes(property))
    )
  let matched = new Map<Element, CSSStyleRule[]>()
  for (let rule of rules) {
    for (let node of document.querySelectorAll(rule.selectorText)) {
      let matches = matched.get(node) ?? []
      matches.push(rule)
      matched.set(node, matches)
    }
  }
  // What a node is given at rest: no pseudo-element, hover, focus or press.
  let given = (node: Element, property: string) => [
    ...(matched.get(node) ?? []).map((rule) =>
      rule.style.getPropertyValue(property).trim()
    )
      .filter(Boolean),
    ...[(node as HTMLElement).style?.getPropertyValue(property)]
      .filter(Boolean),
  ]
  // A custom property's value where it is read: its own or the nearest
  // ancestor's, the last said.
  let token = (node: Element | null, name: string): string =>
    !node ? '' : given(node, name).at(-1) ?? token(node.parentElement, name)
  let resolve = (node: Element, value: string): string =>
    value.includes('var(')
      ? resolve(
        node,
        value.replace(/var\((--[\w-]+)\)/g, (_, name) => token(node, name)),
      )
      : value
  // How tall a control stands, and that nothing else says otherwise.
  let height = (node: Element) => {
    let said = HEIGHTS.flatMap((property) =>
      given(node, property).map((value) => `${property}: ${value}`)
    )
    assertEquals(
      said,
      ['block-size: max(var(--control-height), var(--tap))'],
      node.outerHTML,
    )
    assertEquals(given(node, 'box-sizing').at(-1), 'border-box')
    return resolve(node, said[0].slice('block-size: '.length))
  }
  return { document, height }
}

let pointers = Object.keys(want) as (keyof typeof want)[]
for (let skin of [undefined, ...Object.keys(skins) as (keyof typeof skins)[]]) {
  for (let pointer of pointers) {
    test(`every control in a row stands one height a size, ${skin ?? 'unskinned'}, ${pointer} pointer`, async () => {
      let { document, height } = await page(skin, pointer)
      let [def, small, native] = [...document.querySelectorAll('section')]
      let [tall, short] = want[pointer]
      for (
        let [section, stands] of [[def, tall], [small, short]] as const
      ) {
        let controls = [
          ...section.querySelectorAll(
            '.Field, .Select, .Select_Button, .Button',
          ),
        ]
        assertEquals(
          controls.map((node) =>
            ['IconButton', 'Field', 'Select', 'Select_Button', 'Button']
              .find((name) => node.classList.contains(name))
          ),
          ['Field', 'Select', 'Select_Button', 'Button', 'IconButton'],
        )
        assertEquals(controls.map(height), controls.map(() => stands))
      }
      let pressed = [...native.querySelectorAll('input, select, button')]
      assertEquals(pressed.map(height), pressed.map(() => tall))
    })
  }
}
