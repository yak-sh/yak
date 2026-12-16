import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { bindPaneViewport, paneVisible } from './pane-viewport.ts'

let phone = () => {
  let { document } = parseHTML(`<html><body><aside data-open="chat">
    <div class="Sidecar_Panes"><textarea></textarea></div>
    <div class="Sidecar_Bar"></div>
  </aside></body></html>`)
  let root = document.querySelector('aside')!
  let field = document.querySelector('textarea')!
  let view = Object.assign(new EventTarget(), {
    height: 844,
    offsetTop: 0,
    scale: 1,
  })
  let keys = Object.assign(new EventTarget(), {
    boundingRect: { top: 0, height: 0 },
  })
  let win = Object.assign(new EventTarget(), {
    innerHeight: 844,
    visualViewport: view,
    scrollY: 1200,
    scrollTo: (_x: number, y: number) => win.scrollY = y,
    navigator: { virtualKeyboard: keys },
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  let position = (selector: string, top: number) =>
    Object.assign(document.querySelector(selector)!, {
      getBoundingClientRect: () => ({ top, height: 44, bottom: top + 44 }),
    })
  position('textarea', 500)
  position('.Sidecar_Panes', 120)
  position('.Sidecar_Bar', 784)
  let stop = bindPaneViewport(root)
  let shown = () => [
    paneVisible(field),
    root.style.getPropertyValue('--viewport-height'),
    root.style.getPropertyValue('--sidecar-shift'),
  ]
  return { win, view, keys, position, stop, shown }
}

test('the pane follows a phone keyboard without scrolling the app', () => {
  let { win, view, position, shown, stop } = phone()
  equal(shown(), [true, '', ''])
  view.height = 500
  view.dispatchEvent(new Event('resize'))
  equal(shown(), [false, '500px', '0 -344px'])
  view.offsetTop = 60
  view.dispatchEvent(new Event('scroll'))
  equal(shown(), [true, '500px', '0 -284px'])
  position('.Sidecar_Bar', 8)
  view.dispatchEvent(new Event('resize'))
  equal(shown(), [true, '500px', '0 60px'])
  equal(win.scrollY, 1200)
  stop()
  view.dispatchEvent(new Event('resize'))
  equal(shown(), [true, '', ''])
})

test('an overlay keyboard counts once, even if the window also shrinks', () => {
  let { win, view, keys, shown, stop } = phone()
  keys.boundingRect = { top: 480, height: 364 }
  keys.dispatchEvent(new Event('geometrychange'))
  equal(shown(), [false, '480px', '0 -364px'])
  win.innerHeight = view.height = 480
  win.dispatchEvent(new Event('resize'))
  equal(shown(), [false, '', ''])
  stop()
})
