import { cleanup, equal, lend, test } from '@yaks/testing'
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
          h(
            'section',
            { 'data-lightbox-group': '' },
            h('h2', null, 'Book'),
            ...['cover', '1'].map((n) =>
              h(
                'p',
                { key: n },
                h(
                  'a',
                  { href: `?page=${n}&width=2048`, 'data-lightbox': '', id: n },
                  h('img', { src: `?page=${n}&width=480`, alt: n }),
                ),
              )
            ),
          ),
          h(LightboxShell),
        ),
      )
    }</body></html>`,
  )
  let dialog = document.getElementById('lightbox') as HTMLDialogElement
  Object.defineProperty(dialog, 'open', {
    get: () => dialog.hasAttribute('open'),
  })
  Object.assign(dialog, {
    showModal: () => dialog.setAttribute('open', ''),
    close: () => {
      dialog.removeAttribute('open')
      dialog.dispatchEvent(new Event('close'))
    },
  })
  // A history whose entries hold their state and address; Back fires
  // popstate as a browser does.
  let states: unknown[] = [null]
  let paths = ['/chat']
  let location = {
    get pathname() {
      return paths.at(-1)!.split('#')[0]
    },
    search: '',
    get hash() {
      let [, hash] = paths.at(-1)!.split('#')
      return hash ? '#' + hash : ''
    },
  }
  // Lent for this test and put back when it ends. Setting location or history
  // on linkedom's window also sets it on the global, which every file in the
  // run shares, so this test puts its stubs back.
  cleanup(lend('location', location))
  cleanup(
    lend('history', {
      get state() {
        return states.at(-1)
      },
      pushState: (s: unknown, _: string, at = paths.at(-1)!) => {
        states.push(s)
        paths.push(at)
      },
      replaceState: (s: unknown, _: string, at = paths.at(-1)!) => {
        states[states.length - 1] = s
        paths[paths.length - 1] = at
      },
      back: () => {
        states.pop()
        paths.pop()
        window.dispatchEvent(new Event('popstate'))
      },
    }),
  )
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
  return { press, key, seen, q, states, paths, dialog }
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
  // Opened again, it closes as once, going back one entry.
  press('p0')
  q('[data-lightbox-close]').click()
  equal([seen().open, states.length], [false, 1])
})

test('Escape closes the picture and takes back its history entry', () => {
  let { press, seen, states, dialog } = page()
  press('p0')
  dialog.ownerDocument.dispatchEvent(
    Object.assign(
      new (dialog.ownerDocument.defaultView!.Event)('keydown', {
        bubbles: true,
        cancelable: true,
      }),
      { key: 'Escape' },
    ),
  )
  equal([seen().open, states.length], [false, 1])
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

test('a marked picture link opens its own address among its group', () => {
  let { press, seen } = page()
  equal(press('1'), true)
  equal(seen(), {
    open: true,
    src: '?page=1&width=2048',
    count: '2 of 2',
    prev: false,
    next: true,
  })
})

test('a swipe across the picture steps to the next once the finger lifts', () => {
  let { press, seen, q, dialog } = page()
  press('p0')
  let finger = (type: string, clientX: number) =>
    q('.Lightbox_Stage').dispatchEvent(
      Object.assign(
        new (dialog.ownerDocument.defaultView!.Event)(type, { bubbles: true }),
        { pointerId: 1, button: 0, clientX, clientY: 0 },
      ),
    )
  finger('pointerdown', 300)
  finger('pointerup', 100)
  equal(seen().count, '2 of 2')
})

test('opening names the picture in the address, and Back closes it', () => {
  let { press, seen, paths, dialog } = page()
  press('p2')
  equal(paths, ['/chat', '/chat#picture=%3Fattachment%3Dm%26file%3D2'])
  let win = dialog.ownerDocument.defaultView!
  win.history.back()
  equal([seen().open, paths], [false, ['/chat']])
})

test('stepping replaces the entry, and closing takes it back', () => {
  let { press, key, seen, q, paths } = page()
  press('p0')
  key('ArrowRight')
  equal(paths, ['/chat', '/chat#picture=%3Fattachment%3Dm%26file%3D2'])
  q('[data-lightbox-close]').click()
  equal([seen().open, paths], [false, ['/chat']])
})
