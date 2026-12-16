import { equal, test } from '@yaks/testing'
import { onScreen } from '@yaks/render/screen'
import { parseHTML } from 'linkedom'
import { readScreen, screenSummary, screenTarget } from './screen.ts'

let page = (body: string) =>
  parseHTML('<html><body>' + body + '</body></html>')
    .document as unknown as Document

test('a render describes its region and current rows, including the data it chose', () => {
  let doc = page(`<aside class="Shell_Aside"><section>
    <h2>Watching</h2><div>Wake me up</div>
  </section></aside>`)
  let list = doc.querySelector('section')!
  let item = doc.querySelector('div')!
  let row = { title: 'Wake me up', standing: 'waiting' }
  let mark = (el: Element, attrs: Record<string, string>) => {
    for (let [name, value] of Object.entries(attrs)) {
      el.setAttribute(name, value)
    }
  }
  mark(
    list,
    onScreen('watching', { label: 'Watching', purpose: 'Upcoming work' }),
  )
  mark(item, onScreen('next', { eid: 'wake', data: row }))
  equal(screenSummary(doc), 'Watching [ref=watching]')
  equal(readScreen(doc)?.children?.[0].role, 'right sidebar')
  let work = readScreen(doc, 'watching')!
  equal(work.purpose, 'Upcoming work')
  equal(work.children?.at(-1), {
    role: 'div',
    ref: 'next',
    eid: 'wake',
    text: 'Wake me up',
    data: row,
  })
  equal(screenTarget(doc, 'wake') === item, true)
  equal(readScreen(doc, 'wake'), readScreen(doc, 'next'))
  item.remove()
  equal(screenTarget(doc, 'wake'), null)
  equal(readScreen(doc, 'next'), null)
})

test('private and hidden subtrees never contribute to parent labels or text', () => {
  let doc = page(`<h2>Public <span data-private>secret</span></h2>
    <div data-sensitive><button id="sealed">secret</button></div>
    <input value="secret"><textarea>secret</textarea>
    <select><option>secret</option></select>
    <div contenteditable>secret</div><h3 hidden>secret</h3>
    <p style="display:none">secret</p>
    <script>secret</script><template>secret</template>
    <details><summary>Open</summary><span id="folded">secret</span></details>`)
  equal(screenSummary(doc), 'Public')
  equal(JSON.stringify(readScreen(doc)).includes('secret'), false)
  equal(screenTarget(doc, 'sealed'), null)
  equal(readScreen(doc, 'folded'), null)
  equal(screenTarget(doc, 'folded')?.localName, 'span')
})

test('named regions take precedence in short summaries, even after long pages', () => {
  let doc = page(
    Array.from(
      { length: 5 },
      (_, i) => '<h2>' + 'Heading '.repeat(7) + i + '</h2>',
    ).join('') +
      '<section data-screen="watching" data-screen-label="Watching"></section>',
  )
  equal(screenSummary(doc).startsWith('Watching'), true)
  equal(screenSummary(doc).length <= 240, true)
})

test('a card and its controls are addressable by heading and accessible name', () => {
  let doc = page(
    `<div class="Card"><header data-yak-heading><h2>Orders</h2></header>
    <button aria-label="Add an order"></button></div>`,
  )
  let card = readScreen(doc)!.children![0]
  equal(card.label, 'Orders')
  equal(screenTarget(doc, card.ref!)?.className, 'Card')
  let add = card.children!.at(-1)!
  equal(screenTarget(doc, add.ref!) === doc.querySelector('button'), true)
  equal(screenTarget(doc, '"] , button'), null)
})

test('a field can be located by its label without reading a draft or its data', () => {
  let doc = page(
    `<textarea aria-label="Reply" data-screen-data='"secret"'>secret</textarea>
    <input type="hidden" id="token" value="secret">
    <input placeholder="Search" value="secret">
    <select id="picker"><option>secret</option></select>`,
  )
  let [reply, search, picker] = readScreen(doc)!.children!
  equal(reply.label, 'Reply')
  equal(search.label, 'Search')
  equal(picker.ref, 'picker')
  equal(screenTarget(doc, reply.ref!)?.localName, 'textarea')
  equal(screenTarget(doc, 'token'), null)
  equal(JSON.stringify(readScreen(doc)).includes('secret'), false)
})

test('headings outside the viewport remain readable but stay out of the outline', () => {
  let doc = page('<h2 id="early">Earlier</h2><h2 id="now">Current</h2>')
  Object.defineProperty(doc, 'defaultView', {
    value: { innerWidth: 390, innerHeight: 844 },
  })
  for (let el of doc.querySelectorAll('h2')) {
    let y = el.id == 'early' ? -30 : 30
    el.getBoundingClientRect =
      () => ({ left: 0, right: 80, top: y, bottom: y + 20 } as DOMRect)
  }
  equal(screenSummary(doc), 'Current')
  equal(readScreen(doc, 'early')?.offscreen, true)
})

test('an empty card or a displaced empty state is not a highlight target', () => {
  let doc = page(
    `<section data-yak-container id="empty"><h2 data-yak-heading>Title</h2></section>
    <div data-yak-container><p>Row</p><div data-yak-empty id="fallback">Empty</div></div>`,
  )
  equal(screenTarget(doc, 'empty'), null)
  equal(screenTarget(doc, 'fallback'), null)
})
