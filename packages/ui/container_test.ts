import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Card } from './Card.ts'
import { contentsHidden } from './container.ts'
import { kit, skins, stylesheet } from './kit.ts'
import { linen } from './linen.ts'
import { Rows } from './Rows.ts'
import { Section } from './Section.ts'
import { Stack } from './Stack.ts'

let html = renderToStaticMarkup(h(
  'main',
  null,
  h(
    Stack,
    { id: 'parent' },
    h(Card, {
      id: 'helpers',
      title: 'Helpers',
      subtitle: 'Working on your apps',
      actions: h(Card.Action, { href: '#add' }, 'Add'),
    }, h(Rows, { id: 'rows' })),
  ),
  h(
    Section,
    {
      id: 'section',
      title: 'Sessions',
      empty: 'Start a session to see it here.',
    },
    h(Rows, { id: 'sessions' }),
  ),
  h(Card, {
    id: 'retained',
    title: 'Manage',
    actions: h(Card.Action, { type: 'button' }, 'Add'),
    empty: true,
  }),
  h(Card, { id: 'explicit', hidden: true, title: 'Contact' }, 'Email or call.'),
))

test('empty containers collapse through their parent and reveal as content arrives', async () => {
  let kits = {
    base: {
      base: kit.base,
      Card: kit.Card,
      Rows: kit.Rows,
      Section: kit.Section,
      Stack: kit.Stack,
    },
  }
  for (let [name, skin] of Object.entries(skins)) {
    let css = await stylesheet({ kits, theme: linen, skin })
    let { document } = parseHTML(`<style>${css}</style>${html}`)
    let rules = [...document.querySelector('style')!.sheet!.cssRules]
      .filter((rule) => rule.type == 1) as CSSStyleRule[]
    let at = (selector: string) => document.querySelector(selector)!
    let hidden = (selector: string) => {
      let el = at(selector)
      let styles = rules.filter((rule) =>
        // Pseudo-elements have their own display and cannot match an element.
        rule.style.display && !rule.selectorText.includes('::') &&
        el.matches(rule.selectorText)
      ).map((rule) => rule.style)
      let priority = styles.findLast((style) =>
        style.getPropertyPriority('display') == 'important'
      )
      let hidden = (priority ?? styles.at(-1))?.display == 'none'
      assertEquals(
        hidden,
        el.hasAttribute('hidden') || contentsHidden(el),
        name,
      )
      return hidden
    }
    assertEquals(hidden('#parent'), true, name)
    assertEquals(hidden('#helpers'), true, name)
    assertEquals(
      at('#helpers header').textContent,
      'HelpersWorking on your appsAdd',
    )
    assertEquals(at('#helpers header a').getAttribute('href'), '#add')
    assertEquals(hidden('#section'), false, name)
    assertEquals(hidden('#section [data-yak-empty]'), false, name)
    assertEquals(hidden('#retained'), false, name)
    assertEquals(hidden('#explicit'), true, name)
    at('#explicit').removeAttribute('hidden')
    assertEquals(hidden('#explicit'), false, name)

    let row = document.createElement('div')
    row.textContent = 'Index the notes'
    at('#rows').append(row)
    assertEquals(hidden('#helpers'), false, name)
    assertEquals(hidden('#parent'), false, name)
    at('#sessions').append(row)
    assertEquals(hidden('#section [data-yak-empty]'), true, name)
    assertEquals(hidden('#parent'), true, name)
    row.remove()
    assertEquals(hidden('#section [data-yak-empty]'), false, name)
  }
})
