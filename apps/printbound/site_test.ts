import { equal, ok, test } from '@yaks/testing'
import { guide as illustration } from '@yaks/print/illustration'
import { parseHTML } from 'linkedom'
import { relative } from '@yaks/store/request'
import { custom, extra, money } from './offer.ts'
import { memory } from './storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { story, storybook } from './storybook.ts'
import { GUIDES, site } from './site.ts'

// The app's files as its FILES binding hands them over.
let reads: string[] = []
let env = {
  FILES: {
    fetch: async (path: string) => {
      reads.push(path)
      let file = new URL('.' + path, import.meta.url)
      try {
        return new Response(await Deno.readTextFile(file))
      } catch {
        return new Response('not found', { status: 404 })
      }
    },
  },
}
// The app's two addresses: under its space, and at its own domain.
let PLACES: [string, Record<string, string>][] = [
  ['https://checks.yaks.app/printbound-preview/', {
    'x-yak-app': 'printbound-preview',
  }],
  ['https://printbound.net/', {
    'x-yak-app': 'printbound',
    'x-yak-mount': '/',
  }],
]
let ask = (
  at: string,
  place = PLACES[1],
  method = 'GET',
  headers: Record<string, string> = {},
) =>
  site(
    relative(
      new Request(place[0] + at, {
        method,
        headers: { ...place[1], ...headers },
      }),
    ),
    env,
  )
let page = async (
  at: string,
  place = PLACES[1],
  headers: Record<string, string> = {},
) => {
  let answer = await ask(at, place, 'GET', headers)
  equal(answer?.status, 200)
  equal(answer!.headers.get('content-type'), 'text/html; charset=utf-8')
  return parseHTML(await answer!.text()).document
}
let hrefs = (document: Document, within: string) =>
  [...document.querySelectorAll(within + ' a[href]')].map((a) =>
    a.getAttribute('href')!
  )
let css = (document: Document) =>
  [...document.querySelectorAll('link[rel=stylesheet]')].map((link) =>
    link.getAttribute('href')!
  )

test('the home page links its studio, guides, look and pictures from the address it is opened at', async () => {
  for (let place of PLACES) {
    let home = await page('', place), base = place[0]
    let hero = home.querySelector('.Hero')!
    ok(hero.textContent!.includes(`$${custom.subtotal / 100}`))
    ok(hero.querySelector(`a[href="${base}#pdf"]`))
    let chat = hero.querySelector('a.Button-go')!.getAttribute('href')
    equal(chat, base + 'make-your-book')
    ok(hrefs(home, '#faq details').includes(chat!))
    let offer = home.querySelector(`#pricing a[href="${chat}"]`)
    let card = offer!.closest('article')!
    equal(
      card.querySelector('strong')!.textContent,
      `$${custom.subtotal / 100}`,
    )
    ok(card.textContent!.includes(`${custom.pages}-page`))
    equal(css(home), [base + 'look/spellbound.css'])
    let rules = home.querySelector('style')!.textContent!
    let kit = rules.indexOf('.Button {')
    ok(kit >= 0 && rules.indexOf('.Button-go,') > kit)
    let links = hrefs(home, 'body')
    for (
      let to of [
        'studio#new',
        'make-a-picture-book-in-chatgpt',
        'print-from-chatgpt-or-claude',
        '#how',
        '#chat',
      ]
    ) {
      ok(links.includes(base + to), to)
    }
    ok(links.every((href) => /^(#main$|https:|mailto:)/.test(href)))
    equal(
      [...hero.querySelectorAll('.PhotoProof img')].map((img) =>
        img.getAttribute('src')
      ),
      [base + 'img/maya-photo.webp', base + 'img/maya-book.webp'],
    )
    // garden.js opens the sample book on this cover.
    equal(
      home.querySelector('.Reader .Leaves')!.getAttribute('data-cover'),
      base + 'img/cover.webp',
    )
  }
})

test('the home page offers a photo start only when the editor and platform can use it', async () => {
  let { db, binding } = memory(manifest)
  let platform = true
  let APP = {
    fetch: (path: string, init?: RequestInit) =>
      path === '/pay/references/ready'
        ? Promise.resolve(new Response(null, { status: platform ? 200 : 503 }))
        : binding.fetch(path, init),
  }
  let photoStart = async () => {
    let response = await site(new Request(PLACES[1][0]), { ...env, APP })
    let { document } = parseHTML(await response!.text())
    return /photo/i.test(
      document.querySelector('.Hero a.Button-go')!.textContent!,
    )
  }
  equal(await photoStart(), false)
  await db.apply([{
    entity: { eid: crypto.randomUUID() },
    custom_photos: { ready: true },
  }])
  equal(await photoStart(), true)
  platform = false
  equal(await photoStart(), false)
})

test('the home page sends a book through the same door as send-your-book, the book first', async () => {
  for (let place of PLACES) {
    let [home, send] = await Promise.all(
      ['', 'send-your-book'].map((at) => page(at, place)),
    )
    let [brief, whole] = [home, send].map((d) =>
      d.querySelector('form[data-send]')!
    )
    equal(brief.getAttribute('action'), whole.getAttribute('action'))
    let names = (f: Element) =>
      [...f.querySelectorAll('[name]:not([name=yak-trap])')].map((c) =>
        c.getAttribute('name')
      )
    let book = brief.querySelector('input[name]')!
    equal(book.getAttribute('type'), 'file')
    ok(book.hasAttribute('required'))
    ok(book.closest('.Drop_Zone'))
    ok(names(brief).every((name) => names(whole).includes(name)))
    equal(
      names(brief).length,
      whole.querySelectorAll('[name][required]').length,
    )
    ok(home.querySelector(`script[src="${place[0]}send.ts"]`))
  }
})

test('a link to the app stays in the tab on its pages and the studio’s bar', async () => {
  for (let place of PLACES) {
    for (let at of ['', 'terms', 'studio', 'send-your-book']) {
      let opened = await page(at, place)
      let own = [...opened.querySelectorAll('a[href^="' + place[0] + '"]')]
      ok(own.length > 0, at)
      ok(own.every((a) => !a.hasAttribute('target')), at)
    }
  }
})

test('every guide and policy renders its released text without a file request', async () => {
  let before = reads.length
  for (let name of GUIDES) {
    let guide = await page(name)
    let source = await Deno.readTextFile(
      new URL(`./pages/${name}.md`, import.meta.url),
    )
    equal(
      guide.querySelector('.Cover h1')!.textContent,
      /^title: (.*)$/m.exec(source)![1],
    )
    let words = guide.querySelector('.Body')!.textContent!
    ok(words.trim().length > 100, name)
    ok(!guide.documentElement.outerHTML.includes('deno-fmt'))
  }
  equal(reads.length, before)
})

test('a guide links the app from its address, its own headings in place, and copies its prompt', async () => {
  for (let place of PLACES) {
    let guide = await page('make-a-picture-book-in-chatgpt', place)
    let links = hrefs(guide, '.Body')
    ok(links.includes(place[0] + 'print-your-chatgpt-book'))
    ok(links.some((href) => href.startsWith('#')))
    ok(links.every((href) => /^(#|https:|mailto:)/.test(href)), links.join())
    let prompt = guide.querySelector('.Prompt')!
    equal(prompt.querySelector('button[data-copy]')!.textContent, 'Copy')
    let text = prompt.querySelector('pre')!.textContent!
    ok(text.includes(story()))
    ok(text.includes(illustration))
    equal(
      guide.querySelector('script[src]')!.getAttribute('src'),
      place[0] + 'copy.js',
    )
  }
})

test('the gift prompt leads an assistant without a connector to the shared guide', async () => {
  for (let place of PLACES) {
    let home = await page('', place)
    let prompt = home.querySelector('.Inspiration pre')!.textContent!
    ok(prompt.includes(home.querySelector('.Cloth strong')!.textContent!))
    ok(!prompt.includes(home.querySelector('.Cloth em')!.textContent!))
    let guide = home.querySelector('link[rel=help]')!.getAttribute('href')!
    ok(prompt.includes(guide))
    let response = await ask(guide.slice(place[0].length), place)
    ok((await response!.text()).includes(storybook()))
  }
})

test('a doubled slash, a trailing slash and .html name the same page', async () => {
  for (let at of ['/terms', 'terms/', 'terms.html']) {
    let terms = await page(at)
    equal(terms.querySelector('h1')!.textContent, 'Terms of Service')
    ok(hrefs(terms, 'footer').includes('https://printbound.net/privacy'))
  }
})

test('the theme and skin are served as separate release files', async () => {
  ok(
    (await (await ask('look/spellbound.css'))!.text()).includes('--night-900:'),
  )
  ok((await (await ask('look/skin.css'))!.text()).includes('.Button-go,'))
})

test('the studio’s page file wears the bar and the foot', async () => {
  let studio = await page('studio', PLACES[0])
  ok(studio.querySelector('header [data-account]'))
  ok(studio.querySelector('main#desk'))
  ok(hrefs(studio, 'footer').includes(PLACES[0][0] + 'terms'))
  ok(studio.querySelector('script[type=module][src$="studio.ts"]'))
  equal(css(studio), css(await page('', PLACES[0])))
})

test('the studio asks only a visitor not signed in to sign in', async () => {
  for (let place of PLACES) {
    let link = (await page('studio/new', place))
      .querySelector('header [data-account]')!
    let to = new URL(link.getAttribute('href')!)
    equal(to.origin + to.pathname, place[0] + '_yaks/signin')
    equal(to.searchParams.get('return'), place[0] + 'studio/new')
    ok(!link.hasAttribute('target'))
  }
  let person = { 'x-yak-person': crypto.randomUUID() }
  ok(
    !(await page('studio', PLACES[1], person)).querySelector('[data-account]'),
  )
  ok(
    hrefs(await page('studio/new', PLACES[1], person), 'header')
      .includes(PLACES[1][0] + 'studio'),
  )
  let answer = await ask('studio', PLACES[1], 'GET', person)
  equal(answer!.headers.get('cache-control'), 'private, no-store')
})

test('the custom book listings and written form do not offer unavailable photo uploads', async () => {
  let intake = await page('make-your-book')
  let listing = (await (await ask('llms.txt'))!.text()).split('\n')
    .find((line) => line.includes(PLACES[1][0] + 'make-your-book'))
  for (
    let text of [
      ok(listing),
      intake.querySelector('meta[name=description]')!.getAttribute('content')!,
      intake.querySelector('noscript')!.textContent!,
    ]
  ) equal(/photo/i.test(text), false)
})

test('files that name the app say the address it is opened at', async () => {
  for (let name of ['llms.txt', 'sitemap.xml', 'robots.txt']) {
    let text = await (await ask(name, PLACES[0]))!.text()
    ok(text.includes(PLACES[0][0]), name)
    ok(!text.includes('__APP_BASE__'), name)
  }
})

test('the storefront, guides and assistant listing show the same starting prices', async () => {
  let prices = (text: string) =>
    [...new Set(text.match(/\$(?:12|19|23|24|30|34|49)(?:\.\d+)?\b/g))].sort()
  for (
    let [path, expected] of [
      ['', ['$12', '$19', '$34']],
      ['print-your-chatgpt-book', ['$12', '$34']],
      ['llms.txt', ['$12', '$19', '$34']],
    ] as const
  ) {
    let response = await ask(path)
    equal(prices(await response!.text()), [...expected], path)
  }
  equal(
    prices((await page('make-a-picture-book-in-chatgpt')).body.textContent!),
    ['$34'],
  )
  equal(
    prices((await page('print-from-chatgpt-or-claude')).body.textContent!),
    ['$12'],
  )
})

test('wherever a price is chosen, the page says what an extra copy costs', async () => {
  let hardcover = money(extra('hardcover')), paperback = money(extra('text'))
  for (
    let [path, prices] of [
      ['', [hardcover, paperback]],
      ['make-your-book', [hardcover]],
      ['make-a-picture-book-in-chatgpt', [hardcover]],
      ['print-from-chatgpt-or-claude', [hardcover, paperback]],
      ['print-your-chatgpt-book', [hardcover, paperback]],
      ['llms.txt', [hardcover, paperback]],
    ] as const
  ) {
    let text = await (await ask(path))!.text()
    for (let price of prices) {
      ok(new RegExp(`\\${price}(?!\\d)`).test(text), `${path} ${price}`)
    }
  }
})

test('HEAD answers without a body, and the door reads no source or saved book', async () => {
  let head = await ask('privacy.html', PLACES[0], 'HEAD')
  equal(head?.status, 200)
  equal(await head!.text(), '')
  let count = reads.length
  for (
    let at of [
      'source.ts',
      'worker.ts',
      'vocab.json',
      'pages/terms.md',
      'look/links.ts',
      'studio/book?id=private',
      'fonts/%2e%2e/worker.ts',
      'img/..%2fworker.ts',
    ]
  ) equal(await ask(at), null, at)
  equal(await ask('terms', PLACES[1], 'POST'), null)
  equal(reads.length, count)
  await ask('fonts/fraunces-latin.woff2')
  equal(reads.at(-1), '/fonts/fraunces-latin.woff2')
})
