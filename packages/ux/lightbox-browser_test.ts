import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { Attachments } from '@yaks/ui/parts'
import { LightboxShell } from './lightbox.ts'
import { lightboxes } from './lightbox-browser.ts'

// A message's two pictures and a file, another message's picture, and the
// frame, as a page draws them. Linkedom has no modal dialogs or history, so
// the dialog and the history keep their own state.
let page = () => {
  let picture = (n: string) =>
    h(
      Attachments.Picture,
      { href: `?attachment=m&file=${n}`, id: `p${n}` },
      h(Attachments.Image, { src: `?attachment=m&file=${n}`, alt: `${n}.jpg` }),
    )
  let { document, window, Event } = parseHTML(
    `<html><body>${
      renderToString(
        h(
          'div',
          null,
          h(
            Attachments,
            null,
            picture('0'),
            h(Attachments.File, { href: '?attachment=m&file=1', id: 'pdf' }),
            picture('2'),
          ),
          h(Attachments, null, picture('9')),
          h(LightboxShell),
        ),
      )
    }</body></html>`,
  )
  let dialog = document.getElementById('lightbox') as HTMLDialogElement
  Object.assign(dialog, {
    open: false,
    showModal: () => dialog.open = true,
    close: () => {
      dialog.open = false
      dialog.dispatchEvent(new Event('close'))
    },
  })
  let states: unknown[] = [null]
  Object.defineProperty(window, 'history', {
    configurable: true,
    value: {
      get state() {
        return states.at(-1)
      },
      pushState: (s: unknown) => states.push(s),
      back: () => states.pop(),
    },
  })
  lightboxes(document)
  let press = (id: string, keys: Partial<MouseEvent> = {}) => {
    let event = Object.assign(
      new Event('click', { bubbles: true, cancelable: true }),
      { button: 0, ...keys },
    )
    document.getElementById(id)!.dispatchEvent(event)
    return event.defaultPrevented
  }
  let key = (key: string) =>
    dialog.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key }),
    )
  let q = (s: string) => dialog.querySelector(s) as HTMLElement
  let seen = () => ({
    open: dialog.open,
    src: (q('.Lightbox_Image') as HTMLImageElement).getAttribute('src'),
    count: q('.Lightbox_Count').textContent,
    prev: q('[data-lightbox-step="-1"]').hidden,
    next: q('[data-lightbox-step="1"]').hidden,
  })
  return { press, key, seen, q, states, dialog }
}

test('a picture opens over the page among its message’s pictures', () => {
  let { press, key, seen, q, states } = page()
  equal(press('p2'), true)
  equal(seen(), {
    open: true,
    src: '?attachment=m&file=2',
    count: '2 of 2',
    prev: false,
    next: true,
  })
  equal(states.length, 2)
  key('ArrowRight')
  equal(seen().src, '?attachment=m&file=2')
  key('ArrowLeft')
  equal([seen().src, seen().count, seen().prev], [
    '?attachment=m&file=0',
    '1 of 2',
    true,
  ])
  q('[data-lightbox-step="1"]').click()
  equal(seen().count, '2 of 2')
  q('[data-lightbox-close]').click()
  equal([seen().open, seen().src, states.length], [false, null, 1])
})

test('a lone picture has no count or steps', () => {
  let { press, seen } = page()
  press('p9')
  equal(seen(), {
    open: true,
    src: '?attachment=m&file=9',
    count: '',
    prev: true,
    next: true,
  })
})

test('a file, or a picture pressed with a modifier, follows its link', () => {
  let { press, seen } = page()
  equal([press('pdf'), press('p0', { metaKey: true })], [false, false])
  equal(seen().open, false)
})
