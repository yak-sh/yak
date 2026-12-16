import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { bindHighlights, highlight, highlightLink } from './highlight.ts'

let here = 'https://example.org/messages?folder=home'
let page = (url = here) => {
  let { document, window } = parseHTML(
    '<html><head></head><body><details><summary>Menu</summary>' +
      '<button data-screen="save + close">Save</button></details>' +
      '<p data-eid="item">News</p><p data-private id="private">Private</p></body></html>',
  )
  Object.defineProperty(document, 'URL', { value: url, writable: true })
  let doc = document as unknown as Document
  let stop = bindHighlights(doc)
  let seen = () => document.querySelector('[data-yak-highlight]')?.textContent
  let visit = (url: string, event = 'hashchange') => {
    Object.assign(document, { URL: url })
    let target = event == 'hashchange' ? window : document
    target.dispatchEvent(new window.Event(event))
  }
  return { doc, stop, seen, visit }
}

test('pointing opens a fold, scrolls, and links the same control without sharing the note', () => {
  let { doc, seen, stop } = page(here + '#ordinary')
  let scrolled = false
  doc.querySelector('button')!.scrollIntoView = () => scrolled = true
  let link = highlight(doc, 'save + close', '<b>Save the draft.</b>')
  equal(scrolled, true)
  equal(doc.querySelector('details')!.hasAttribute('open'), true)
  equal(seen(), 'Save')
  equal(
    doc.querySelector('[role=status]')!.textContent,
    '<b>Save the draft.</b>',
  )
  equal(doc.querySelector('b'), null)
  equal(link, here + '#highlight=save+%2B+close')
  let next = page(link!)
  equal(next.seen(), 'Save')
  equal(next.doc.querySelector('[role=status]'), null)
  next.stop()
  equal(highlight(doc, 'item'), here + '#highlight=item')
  equal(doc.querySelector('[role=status]'), null)
  equal(seen(), 'News')
  stop()
  equal(seen(), undefined)
})

test('fragment and page changes follow references, leaving ordinary anchors and private content alone', () => {
  let { doc, seen, stop, visit } = page()
  equal(highlight(doc, 'private'), null)
  equal(highlight(doc, 'absent'), null)
  visit(highlightLink(here, 'item'))
  equal(seen(), 'News')
  visit(here + '#ordinary')
  equal(seen(), undefined)
  visit(highlightLink(here, 'item'), 'yak-page')
  equal(seen(), 'News')
  doc.dispatchEvent(
    Object.assign(new doc.defaultView!.Event('keydown'), { key: 'Escape' }),
  )
  equal(seen(), undefined)
  stop()
  visit(highlightLink(here, 'item'))
  equal(seen(), undefined)
})

test('a deep link follows a late render and its replacement until dismissed', async () => {
  let { doc, seen, stop } = page(highlightLink(here, 'late'))
  let draw = async (text: string) => {
    doc.body.innerHTML = '<p data-screen="late">' + text + '</p>'
    await Promise.resolve()
  }
  await draw('First')
  equal(seen(), 'First')
  await draw('Second')
  equal(seen(), 'Second')
  doc.dispatchEvent(new doc.defaultView!.Event('click'))
  await draw('Third')
  equal(seen(), undefined)
  stop()
})
