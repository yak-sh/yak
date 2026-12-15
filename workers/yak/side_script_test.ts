// The side's fold (public/side.js, sidebar.ts `fold`), pressed as a person
// would on a dashboard page: the side collapses to its icons at once and the
// choice is sent to be kept; pressed again it opens. Where it could not be
// sent, the form goes as it would without the script.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { desk } from './desk-pages.ts'
import { frame } from './frame.ts'

let code = await Deno.readTextFile(
  new URL('./public/side.js', import.meta.url),
)

let page = async (answers = true, copies = 1) => {
  let html = await desk({ space: 'dana', apps: [], name: 'dana' }, {}).text()
  let { document } = parseHTML(html)
  let submits: ((e: Event) => Promise<void>)[] = []
  let sent: string[] = []
  for (let i = 0; i < copies; i++) {
    new Function('document', 'addEventListener', 'fetch', code)(
      document,
      (_type: string, fn: (e: Event) => Promise<void>) => submits.push(fn),
      (_to: string, init: { body: URLSearchParams }) => (
        sent.push(init.body.get('sidebar')!),
          answers
            ? Promise.resolve({ ok: true })
            : Promise.reject(new TypeError('offline'))
      ),
    )
  }
  let form = document.querySelector('form[data-side]')! as HTMLFormElement
  let submitted = 0
  form.submit = () => void submitted++
  let button = form.querySelector('button')!
  return {
    script: document.querySelector('script[src$="/side.js"]'),
    sent,
    submitted: () => submitted,
    press: () => {
      let event = new Event('submit', { cancelable: true })
      Object.defineProperty(event, 'target', { value: button })
      return Promise.all(submits.map((submit) => submit(event)))
    },
    rail: () =>
      document.getElementById('menu')!.classList.contains('Sidebar-rail'),
    navs: () =>
      [...document.querySelectorAll('#menu .SideNav')].map((n) =>
        n.classList.contains('SideNav-rail')
      ),
    said: () => [button.getAttribute('aria-label'), button.dataset.tip],
    expanded: () => button.getAttribute('aria-expanded'),
  }
}

test('the page with a fold loads its script in its own module scope', async () => {
  assertEquals((await page()).script?.getAttribute('type'), 'module')
})

test('the fold collapses the side and opens it once across releases', async () => {
  let p = await page(true, 2)
  assertEquals([p.rail(), p.expanded()], [false, 'true'])
  await p.press()
  assertEquals(p.rail(), true)
  assert(p.navs().every(Boolean))
  assertEquals(p.expanded(), 'false')
  assertEquals(p.said(), ['Expand the sidebar', 'Expand the sidebar'])
  await p.press()
  assertEquals(p.rail(), false)
  assert(!p.navs().some(Boolean))
  assertEquals(p.said(), ['Collapse the sidebar', 'Collapse the sidebar'])
  assertEquals(p.sent, ['collapsed', 'open'])
  assertEquals(p.submitted(), 0)
})

test('a fold that could not be sent is sent as the form', async () => {
  let p = await page(false)
  await p.press()
  assertEquals(p.submitted(), 1)
})

// The aside's toggle (frame.ts `toggle`) the same way: it is put away at
// once, the choice sent, and opened again.
test('the aside’s toggle puts it away, then opens it', async () => {
  let { document } = parseHTML(
    `<html><body>${
      renderToString(h(
        'div',
        null,
        frame({
          side: null,
          title: 'Hazel',
          content: 'The conversation.',
          aside: { label: 'conversation panel', content: 'Helpers', back: '/' },
        }),
      ))
    }</body></html>`,
  )
  let on: Record<string, (e: unknown) => Promise<void>> = {}
  let sent: string[] = []
  new Function('document', 'addEventListener', 'fetch', code)(
    document,
    (type: string, fn: (e: unknown) => Promise<void>) => on[type] = fn,
    (_to: string, init: { body: URLSearchParams }) => (
      sent.push(init.body.get('aside')!), Promise.resolve({ ok: true })
    ),
  )
  let button = document.querySelector('.Frame_Bar form[data-side] button')!
  let seen = () => [
    document.querySelector('.Shell')!.classList.contains('Shell-shut'),
    button.getAttribute('aria-expanded'),
    button.getAttribute('aria-label'),
  ]
  let press = () => on.submit({ target: button, preventDefault() {} })
  assertEquals(seen(), [false, 'true', 'Hide the conversation panel'])
  await press()
  assertEquals(seen(), [true, 'false', 'Show the conversation panel'])
  await press()
  assertEquals(seen(), [false, 'true', 'Hide the conversation panel'])
  assertEquals(sent, ['shut', 'open'])
})
