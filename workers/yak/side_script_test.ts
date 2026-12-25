// The kit's sidebar behavior over the forms the server renders on Manage
// and beside a conversation. Separate releases can bind the same document.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { docs } from '@yaks/ux/vocab'
import { bindSidebar } from '@yaks/ux/sidebar-browser'
import { desk } from './desk-pages.ts'
import { frame } from '@yaks/dashboard/frame'

let manage = () =>
  desk({ space: 'dana', apps: [], name: 'dana', person: 'person' }, {}).text()

let page = (
  html: string,
  name: 'sidebar' | 'aside',
  answers = true,
  copies = 1,
) => {
  let { document, window } = parseHTML(html)
  let saved = new Map<string, string>()
  let localStorage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  }
  Object.defineProperty(document, 'defaultView', {
    value: Object.create(window, {
      localStorage: { value: localStorage },
      location: { value: new URL('https://yaks.app/manage/dana/apps') },
    }),
  })
  let front = client(loadVocab(docs), [], { vault: false, wireVault: false })
  let sent: string[] = []
  let stops = Array.from(
    { length: copies },
    () =>
      bindSidebar(document, () => front, (_form, body) => {
        sent.push(body.get(name)!)
        return Promise.resolve(answers)
      }),
  )
  let field = document.querySelector<HTMLInputElement>(
    `form[data-side] [name=${name}]`,
  )!
  let form = field.closest('form')!
  let submitted: string[] = []
  form.submit = () => void submitted.push(field.value)
  let button = form.querySelector('button')!
  return {
    sent,
    submitted,
    press: async () => {
      let event = new window.Event('submit', {
        cancelable: true,
        bubbles: true,
      })
      form.dispatchEvent(event)
      assert(event.defaultPrevented)
      await Promise.resolve()
    },
    close: () => {
      for (let stop of stops) stop()
      front.close()
    },
    shut: () => !!document.querySelector('.Shell-shut'),
    rail: () =>
      document.getElementById('menu')!.classList.contains('Sidebar-rail'),
    navs: () =>
      [...document.querySelectorAll('#menu .SideNav')].map((n) =>
        n.classList.contains('SideNav-rail')
      ),
    label: () => button.getAttribute('aria-label'),
    tip: () => button.dataset.tip,
    expanded: () => button.getAttribute('aria-expanded'),
  }
}

test('the page with a fold loads its sidebar behavior', async () => {
  let { document } = parseHTML(await manage())
  assert(
    document.querySelector('script[type=module][src$="/_inbox-actions.js"]'),
  )
  assertEquals(
    document.querySelector('#menu')?.getAttribute('data-sidebar'),
    'person',
  )
})

test('the fold collapses the side and opens it once across releases', async () => {
  let p = page(await manage(), 'sidebar', true, 2)
  assertEquals([p.rail(), p.expanded()], [false, 'true'])
  await p.press()
  assertEquals(p.rail(), true)
  assert(p.navs().every(Boolean))
  assertEquals(p.expanded(), 'false')
  assertEquals(p.label(), 'Expand the sidebar')
  assertEquals(p.tip(), p.label())
  await p.press()
  assertEquals(p.rail(), false)
  assert(!p.navs().some(Boolean))
  assertEquals(p.label(), 'Collapse the sidebar')
  assertEquals(p.tip(), p.label())
  assertEquals(p.sent, ['collapsed', 'open'])
  assertEquals(p.submitted, [])
  p.close()
})

test('a fold that could not be sent is sent as the form', async () => {
  let p = page(await manage(), 'sidebar', false)
  await p.press()
  assertEquals(p.submitted, ['collapsed'])
  p.close()
})

test('the aside’s toggle puts it away, then opens it', async () => {
  let root = renderToString(h(
    'div',
    null,
    frame({
      side: h('aside', { id: 'menu', 'data-sidebar': 'person' }),
      title: 'Hazel',
      content: 'The conversation.',
      aside: { label: 'conversation panel', content: 'Helpers', back: '/' },
    }),
  ))
  let p = page(`<html><body>${root}</body></html>`, 'aside')
  let seen = () => [p.shut(), p.expanded(), p.label()]
  assertEquals(seen(), [false, 'true', 'Hide the conversation panel'])
  await p.press()
  assertEquals(seen(), [true, 'false', 'Show the conversation panel'])
  await p.press()
  assertEquals(seen(), [false, 'true', 'Hide the conversation panel'])
  assertEquals(p.sent, ['shut', 'open'])
  p.close()
})
