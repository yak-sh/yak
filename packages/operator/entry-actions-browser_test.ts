import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { markup } from '@yaks/html'
import { menuOf, MoreMenu } from '@yaks/ux/context-menu'
import { contextMenus } from '@yaks/ux/context-menu-browser'
import { equal, test } from '@yaks/testing'
import {
  entryActions,
  entryMenuId,
  type ReplyReference,
} from './entry-actions.ts'
import { entryPresses } from './entry-actions-browser.ts'

let page = () => {
  let id = entryMenuId('soup')
  let text = 'Try the lentil soup.'
  let actions = entryActions({
    id: 'soup',
    text,
    entries: ['soup'],
    hidden: false,
  })
  let entry = h(
    'div',
    menuOf(id),
    h('p', {}, 'Try the ', h('strong', {}, 'lentil'), ' soup.'),
    h(MoreMenu, { id, label: 'Entry actions', actions }),
  )
  let { document, Event } = parseHTML(
    `<html><body>${markup(entry)}<p>Elsewhere</p></body></html>`,
  )
  let replies: ReplyReference[] = []
  let controller = new AbortController()
  entryPresses(document, {
    signal: controller.signal,
    quote: (quote) => replies.push(quote),
    link: () => '',
    archive: () => Promise.resolve(),
    failure: () => (e) => {
      throw e
    },
  })
  let word = document.querySelector('strong')!
  let select = (text: string, at: Node = word.firstChild!) => {
    Object.assign(document, {
      getSelection: () => ({
        isCollapsed: !text,
        rangeCount: 1,
        getRangeAt: () => ({
          commonAncestorContainer: at,
          getBoundingClientRect: () => new DOMRect(40, 100, 120, 30),
        }),
        containsNode: (node: Node) => node.contains(at),
        toString: () => text,
        removeAllRanges: () => select(''),
      }),
    })
    document.dispatchEvent(new Event('selectionchange'))
  }
  let popup = () =>
    [...document.querySelectorAll('button')].find((b) =>
      b.textContent == 'Quote reply'
    )
  return { document, word, replies, select, popup, controller }
}

test('Reply attaches the entire message by id', () => {
  let { document, replies } = page()
  let button = document.querySelector<HTMLButtonElement>('[data-entry-quote]')!
  equal(button.textContent, 'Reply')
  button.click()
  equal(replies, [{ id: 'soup', text: 'Try the lentil soup.' }])
})

test('Quote reply attaches only the selection and leaves the native context menu available', () => {
  let { document, word, replies, select, popup } = page()
  contextMenus(document)
  select('lentil')
  let menu = new document.defaultView!.Event('contextmenu', {
    bubbles: true,
    cancelable: true,
  })
  word.dispatchEvent(menu)
  equal(menu.defaultPrevented, false)
  popup()!.click()
  equal(replies, [{ id: 'soup', text: 'lentil' }])
  equal(popup(), undefined)
})

test('the selection action disappears when the selection ends, crosses items or the page closes', () => {
  let { document, select, popup, controller } = page()
  select('lentil')
  equal(!!popup(), true)
  select('')
  equal(popup(), undefined)
  select('lentil soup. Elsewhere', document.body)
  equal(popup(), undefined)
  select('lentil')
  controller.abort()
  equal(popup(), undefined)
})
