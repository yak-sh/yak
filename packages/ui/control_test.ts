/** Every control stands one height a size, whatever it is and whatever the
 * skin: read through the kit's own stylesheet, a Field, a Select, a
 * Select.Button, both Button variants, an IconButton and native controls in a
 * row are each as tall as the others. Under a coarse pointer both sizes
 * rise together to 44px (2.75rem), the touch target. */
import { assertEquals, assertNotEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { gouache } from './gouache.ts'
import { kits, sheets, skins } from './kit.ts'
import { specimens } from './Select.ts'
import { Card } from './Card.ts'
import { IconButton } from './IconButton.ts'
import { closeIcon } from './modal-head.ts'
import { Modal } from './Modal.ts'

let row = (name: string) => specimens().find(([said]) => said == name)![1]
let natives = h(
  'div',
  {},
  h('input', { 'aria-label': 'Name' }),
  h('select', { 'aria-label': 'Role' }, h('option', {}, 'Editor')),
  h('button', { type: 'button' }, 'Invite'),
  h('input', { type: 'submit', value: 'Save' }),
)
// A dialog's head, with an action beside what closes it.
let head = h(Modal.Head, {
  title: 'Weather',
  actions: h(IconButton, { as: Card.Action, of: closeIcon, label: 'More' }),
  close: { href: '#' },
})
let rows = ['Every control', 'Every control, small']
// What each row, and the natives, stand at: by pointer, default then small.
let want = {
  fine: ['max(2.25rem, 0px)', 'max(2rem, 0px)'],
  coarse: ['max(2.75rem, 2.5rem)', 'max(2.75rem, 2.5rem)'],
}

let controls = [
  'Field',
  'Select',
  'Select_Button',
  'Button',
  'Button-go',
  'IconButton',
]
let shape = [
  'padding',
  'padding-inline',
  'border-width',
  'border-radius',
  'box-shadow',
]
let HEIGHTS = [
  'height',
  'min-height',
  'max-height',
  'block-size',
  'min-block-size',
  'max-block-size',
]

let WIDTHS = [
  'width',
  'min-width',
  'max-width',
  'inline-size',
  'min-inline-size',
  'max-inline-size',
  'aspect-ratio',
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
  let body = [...rows.map(row), natives, head]
    .map((node) => `<section>${renderToString(node)}</section>`).join('')
  let { document } = parseHTML(
    `<html data-yak-kit><body>${body}</body></html>`,
  )
  // Only the rules that say what is read here, each node matched once.
  let read = [
    ...HEIGHTS,
    ...WIDTHS,
    ...shape,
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
  let geometry = (node: Element) =>
    Object.fromEntries(
      shape.map((property) => [property, given(node, property).at(-1)]),
    )
  // Every size a node is given, whichever rule gives it.
  let sizes = (node: Element) =>
    [...HEIGHTS, ...WIDTHS].map((property) => [
      property,
      given(node, property).map((value) => resolve(node, value)),
    ])
  return { document, height, geometry, sizes }
}

let pointers = Object.keys(want) as (keyof typeof want)[]
for (let skin of [undefined, ...Object.keys(skins) as (keyof typeof skins)[]]) {
  for (let pointer of pointers) {
    test(`every control in a row stands one height a size, ${skin ?? 'unskinned'}, ${pointer} pointer`, async () => {
      let { document, height, geometry } = await page(skin, pointer)
      let [def, small, native] = [...document.querySelectorAll('section')]
      let [tall, short] = want[pointer]
      for (
        let [section, stands] of [[def, tall], [small, short]] as const
      ) {
        let parts = [
          ...section.querySelectorAll(
            '.Field, .Select, .Select_Button, .Button',
          ),
        ]
        let names = parts.map((node) =>
          controls.findLast((name) => node.classList.contains(name))
        )
        assertEquals(names, controls)
        assertEquals(parts.map(height), parts.map(() => stands))
        let face = (name: string) => geometry(parts[names.indexOf(name)])
        let button = face('Button')
        assertEquals(button, face('Button-go'))
        for (let name of ['Select', 'Select_Button']) {
          let choice = face(name)
          for (let key of ['border-width', 'border-radius', 'box-shadow']) {
            assertEquals(choice[key], button[key], name + ' ' + key)
          }
        }
        assertNotEquals(face('Field')['box-shadow'], button['box-shadow'])
      }
      let pressed = [...native.querySelectorAll('input, select, button')]
      assertEquals(pressed.map(height), pressed.map(() => tall))
    })
  }
}

for (let skin of [undefined, ...Object.keys(skins) as (keyof typeof skins)[]]) {
  for (let pointer of pointers) {
    test(`a dialog head's actions stand one size, ${skin ?? 'unskinned'}, ${pointer} pointer`, async () => {
      let { document, sizes } = await page(skin, pointer)
      let [more, close, ...rest] = [
        ...document.querySelectorAll('.Modal_Head .Button'),
      ]
      assertEquals(rest, [])
      assertEquals(close.classList.contains('Modal_Close'), true)
      assertEquals(sizes(close), sizes(more))
    })
  }
}
