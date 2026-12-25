// The site's pages as drawn from the home app's copy, and as a served page is
// filled from a release of it (page-copy.ts): the two agree, so a snippet
// changed on the page is what a visitor reads.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parse, read, set, slots } from '@yaks/copy'
import { parseHTML } from 'linkedom'
import '../binding-probe.ts'
import { type Copy, filled } from '@yaks/serving/page-copy'
import { COPY } from './copy.ts'
import { page, PAGES } from './mod.ts'

let committed = await Deno.readTextFile(
  new URL('../../../apps/home/copy.json', import.meta.url),
)
// A page as a browser reads it: the rewriter writes a tag it touched its own
// way (`<meta … />`), which is the same element.
let dom = (html: string) => parseHTML(html).document.toString()
let served = async (name: string, copy: Copy) =>
  dom(await filled(new Response(page(name)), copy).text())

test('every page, filled from the copy it was drawn from, is as drawn', async () => {
  for (let name of Object.keys(PAGES)) {
    assertEquals(await served(name, COPY), dom(page(name)), name)
  }
})

// The box draws the pages the home app releases and the deploy's build draws
// the Worker's own, on another day and in another zone. A released page is
// served only where the two are one drawing (drawing.ts).
test('a page is one drawing whatever day and zone it is drawn in', () => {
  let real = Date.now
  for (let name of Object.keys(PAGES)) {
    let html = page(name)
    try {
      Date.now = () => real() + 40 * 86_400_000
      assertEquals(page(name), html, name)
    } finally {
      Date.now = real
    }
    let unzoned = parseHTML(html).document.querySelectorAll(
      'time.Time:not([data-zone])',
    )
    assertEquals([...unzoned].map(String), [], name)
  }
})

// Every snippet reworded, its slots turned round.
let reworded = (copy: Copy): Copy =>
  Object.fromEntries(
    Object.entries(copy).map(([key, value]) => [
      key,
      typeof value == 'string'
        ? ['New words', ...slots(value).reverse().map((s) => `%{${s}}`)]
          .join(' ')
        : Array.isArray(value)
        ? [...value.map((item) => `New ${item}`), 'One more']
        : reworded(value),
    ]),
  )
let drawingOf = (html: string) =>
  parseHTML(html).document.querySelector('meta[name="yak-drawing"]')
    ?.getAttribute('content')

// A word saved with the pencil is carried into git as copy.json alone, and the
// next deploy draws it while the release's page is as it was.
test('new words leave a page the same drawing', () => {
  let copy = reworded(COPY)
  for (let name of Object.keys(PAGES)) {
    let redrawn = page(name, copy)
    assert(drawingOf(redrawn), name)
    assertEquals(drawingOf(redrawn), drawingOf(page(name)), name)
    assert(redrawn != page(name), name)
  }
})

test('a snippet changed in the copy is what the served page says', async () => {
  let copy = parse(set(committed, {
    'home.hello.title': 'Ask for an app',
    'home.cost.note': 'Your space is %{yours}, and it is free.',
    'home.description': 'Apps, built by asking.',
    'frame.nav.pricing': 'Plans',
  }))
  let { document } = parseHTML(await served('index.html', copy))
  let at = (selector: string) => document.querySelector(selector)!
  assertEquals(at('#hello label').textContent, 'Ask for an app')
  let note = at('[data-copy="home.cost.note"]')
  assertEquals(
    note.textContent,
    'Your space is yourname.yaks.app, and it is free.',
  )
  assertEquals(note.querySelector('.Address_Name')?.textContent, 'yourname')
  assertEquals(
    at('meta[name="description"]').getAttribute('content'),
    'Apps, built by asking.',
  )
  assertEquals(at('.Nav a[href="#cost"]').textContent, 'Plans')
})

test('one edit to the Pro credit reaches both home pages and pricing', async () => {
  let credit = 'A one-time building credit followed by monthly AI use.'
  let copy = parse(set(committed, { 'home.cost.pro.credit': credit }))
  for (let name of ['index.html', 'build.html', 'pricing.html']) {
    let { document } = parseHTML(await served(name, copy))
    let card = document.querySelector('.Plan-pro')!
    assertEquals(card.querySelector('.Plan_List li')?.textContent, credit, name)
  }
})

let dataOf = (html: string) =>
  JSON.parse(
    parseHTML(html).document.querySelector(
      'script[type="application/ld+json"]',
    )!.textContent!,
  )

test('the FAQ fills its questions, answers and slots from the release', async () => {
  let copy = parse(set(committed, {
    'help.ask.title': 'What can I ask?',
    'help.ask.lead': 'Try asking: %{said}',
    'help.ask.says.app': 'A "list" for me & my friends',
  }))
  let before = dataOf(page('help.html'))
  let after = dataOf(await served('help.html', copy))
  let at = before.mainEntity.findIndex((q: { name: string }) =>
    q.name == read(COPY, 'help.ask.title')
  )
  assertEquals(after.mainEntity[at].name, 'What can I ask?')
  assertEquals(
    after.mainEntity[at].acceptedAnswer.text,
    'Try asking: “A "list" for me & my friends”',
  )
  before.mainEntity[at] = after.mainEntity[at]
  assertEquals(after, before)
})

test('released copy changes an offer description without changing its price or schema', async () => {
  let credit = 'A building credit with "quotes", & a <tag>.'
  let copy = parse(set(committed, { 'home.cost.pro.credit': credit }))
  for (let name of ['index.html', 'build.html']) {
    let original = dataOf(page(name))
    let updated = dataOf(await served(name, copy))
    let at = updated['@graph'].findIndex((item: { '@type': string }) =>
      item['@type'] == 'SoftwareApplication'
    )
    let before = original['@graph'][at].offers.at(-1)
    let after = updated['@graph'][at].offers.at(-1)
    assertStringIncludes(after.description, credit)
    before.description = after.description
    assertEquals(updated, original, name)
  }
})
