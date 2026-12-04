import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { createElement as h, type ReactElement } from 'react'
import { Dot, everforest, Guide, kit, kits, Menu, sheet, Tabs } from '@yaks/ui'
import { print } from './print.ts'
import { compose } from './theme.ts'

// deno-lint-ignore no-control-regex -- the painter's colours, to read the words
let plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '')
let fg = (hex: string) =>
  `38;2;${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(';')}`
let dress = compose(sheet({ kits, theme: everforest }))

for (
  let [name, mod, want] of [
    ['default', [], `\x1b[${fg(everforest.colors.dim)}m●`],
    [
      'half active',
      ['half', 'active'],
      `\x1b[${fg(everforest.colors.active)}m◐`,
    ],
    [
      'check positive',
      ['check', 'positive'],
      `\x1b[${fg(everforest.colors.positive)}m✓`,
    ],
    [
      'alert negative',
      ['alert', 'negative'],
      `\x1b[${fg(everforest.colors.negative)};1m!`,
    ],
  ] as [string, string[], string][]
) {
  test(`a ${name} part paints its glyph in the theme's colour`, () => {
    assert(print(h(Dot, { mod }), 20, dress).includes(want), want)
  })
}

test('a terminal menu paints button items as rows separated by a rule', () => {
  // A menu's items are rows, as in a browser, though each is a button.
  let { Item, Rule } = Menu
  let menu: ReactElement = h(
    Menu,
    {},
    h(Item, {}, 'open'),
    h(Item, {}, 'copy'),
    h(Rule, {}),
    h(Item, { mod: 'danger' }, 'delete'),
  )
  assertEquals(plain(print(menu, 20, dress)).split('\n'), [
    'open',
    'copy',
    '────────',
    'delete',
  ])
})

test("a tab's badge stands beside its face, never over it", () => {
  let { Tab, Badge } = Tabs
  let tab = h(Tabs, {}, h(Tab, {}, 'Mail', h(Badge, {}, '12')))
  assertEquals(
    plain(print(tab, 20, dress)),
    'Mail 12',
  )
})

test('the style guide paints in a terminal', () => {
  let out = plain(
    print(h(Guide, null), 100, dress),
  )
  for (let label of ['Dot-ring', 'Id-retired', 'Stamp', 'Tip', 'table']) {
    assert(out.includes(label), label)
  }
})

test('the terminal guide paints external UI and UX specimens', () => {
  let dressed = {
    kits: {
      ...kits,
      external: {
        Extra: {
          ...kit.Dot,
          specimens: (): [
            string,
            ReactElement,
          ][] => [['ordinary', h('span', {}, 'outside')]],
        },
      },
    },
    theme: everforest,
    ux: {
      external: {
        description: 'Behaviours',
        components: {
          Select: {
            description: 'Controlled choice',
            specimens: (): [
              string,
              ReactElement,
            ][] => [['choice', h('span', {}, 'selected')]],
          },
        },
      },
    },
  }
  let text = plain(
    print(h(Guide, { composition: dressed }), 100, sheet(dressed)),
  )
  assert(text.includes('outside'))
  assert(text.includes('selected'))
})
