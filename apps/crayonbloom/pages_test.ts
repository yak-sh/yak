import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { placed } from './pages/chrome.ts'
import { ready } from './pages/free.ts'
import { home } from './pages/home.ts'
import { money, pricing, storyPages } from './offer.ts'
import { coloring } from './pages/themes.ts'
import samples from './pages/samples.json' with { type: 'json' }
import themes from './pages/themes.json' with { type: 'json' }

let drawn = async (response: Response) =>
  parseHTML(await response.text()).document
let hrefs = (document: Document, selector: string) =>
  [...document.querySelectorAll(selector)].map((a) => a.getAttribute('href'))

test('the home page sends an idea to the studio under its mount', async () => {
  let place = placed('https://checks.yaks.app/preview/', '/')
  let document = await drawn(home(place))
  let copy = document.body.textContent!
  ok(
    copy.includes(
      `${storyPages} coloring pages for ${money(pricing.paperback)}`,
    ),
  )
  ok(copy.includes(`Extra copies are ${money(pricing.extra.paperback)} each`))
  let form = document.querySelector('form#start')!
  equal(form.getAttribute('action'), '/preview/studio')
  equal(form.querySelector('textarea')!.getAttribute('name'), 'prompt')
  equal(
    hrefs(document, 'a[href*="?prompt="]'),
    samples.map((s) =>
      '/preview/studio?prompt=' + encodeURIComponent(s.prompt)
    ),
  )
  equal(
    hrefs(document, 'a[download]'),
    samples.map((s) => '/preview/art/line/' + s.file + '.png'),
  )
  equal(
    document.querySelector('script[type=module]')!.getAttribute('src'),
    '/preview/bloom.js',
  )
  equal(hrefs(document, 'link[rel=stylesheet]'), ['/preview/look/crayon.css'])
  let rules = document.querySelector('style')!.textContent!
  let kit = rules.search(/\.Button(?![-\w])/)
  let skin = rules.indexOf('.Button-go')
  ok(kit >= 0 && skin > kit)
})

test('a theme page offers each of its pages as a printable', async () => {
  let [theme] = themes
  let place = placed(
    'https://crayonbloom.com/coloring-pages/' + theme.slug,
    '/coloring-pages/' + theme.slug,
  )
  let document = await drawn(coloring(place)!)
  equal(document.querySelector('h1')!.textContent, theme.heading)
  equal(
    hrefs(document, 'figure a[href$=".pdf"]'),
    theme.pages.map((page) => page.pdf),
  )
  equal(
    document.querySelector('[aria-current=page]')!.textContent,
    'Coloring pages',
  )
  equal(coloring(placed('https://crayonbloom.com/x', '/x')), null)
})

test('a finished free page is one visitor’s, with its printable', async () => {
  let place = placed('https://crayonbloom.com/free_pages/t', '/free_pages/t')
  let response = ready(place, '/free_pages/t', 'A <b>fox</b>', true)
  equal(response.headers.get('cache-control'), 'no-store, private')
  let document = await drawn(response)
  equal(document.querySelector('.Lead_Lede')!.textContent, '“A <b>fox</b>”')
  ok(hrefs(document, 'main a').includes('/free_pages/t/download'))
  equal(
    document.querySelector('meta[name=robots]')!.getAttribute('content'),
    'noindex',
  )
})
