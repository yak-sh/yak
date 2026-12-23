import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { inView, keyboard } from './keyboard.ts'

// A phone 844px tall. `made` is what the field's surface says in its CSS.
let phone = (made = 'fits', { coarse = true, scale = 1, y = 0 } = {}) => {
  let { document, Event: Made } = parseHTML(
    '<html><body><textarea></textarea></body></html>',
  )
  let field = document.querySelector('textarea')!
  let focused: Element | null = null
  let calls: unknown[] = []
  let brought = 0, top = 100
  Object.assign(field, {
    focus: (o?: unknown) => {
      calls.push(o)
      if (focused == field) return
      focused = field
      field.dispatchEvent(new Made('focusin', { bubbles: true }))
    },
    getBoundingClientRect: () => ({ top, height: 44, bottom: top + 44 }),
    scrollIntoView: () => brought++,
  })
  let view = Object.assign(new EventTarget(), {
    height: 844,
    offsetTop: 0,
    scale,
  })
  let keys = Object.assign(new EventTarget(), {
    boundingRect: { top: 0, height: 0 },
  })
  let win = Object.assign(new EventTarget(), {
    innerHeight: 844,
    visualViewport: view,
    scrollX: 0,
    scrollY: y,
    scrollTo: (_x: number, to: number) => {
      win.scrollY = to
      view.offsetTop = 0
      view.dispatchEvent(new Event('scroll'))
    },
    navigator: { virtualKeyboard: keys },
    matchMedia: () => ({ matches: coarse }),
    getComputedStyle: () => ({ getPropertyValue: () => made }),
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  Object.defineProperty(document, 'activeElement', {
    get: () => focused ?? document.body,
  })
  keyboard(document)
  keyboard(document)
  let root = document.documentElement.style
  return {
    win,
    view,
    keys,
    field,
    calls,
    send: (type: string) =>
      field.dispatchEvent(new Made(type, { bubbles: true })),
    at: (px: number) => top = px,
    brought: () => brought,
    leave: () => {
      field.dispatchEvent(new Made('focusout', { bubbles: true }))
      focused = null
    },
    // Opens it the way iOS does: the window keeps its height, and the page
    // is moved up by `pan`.
    open: (px: number, pan = 0) => {
      Object.assign(view, { height: 844 - px, offsetTop: pan })
      view.dispatchEvent(new Event('resize'))
    },
    held: () => [
      root.getPropertyValue('--viewport-height'),
      root.getPropertyValue('--keyboard-inset'),
    ],
  }
}

test('a surface that fits is given what shows, and its page goes back where it was', () => {
  let p = phone('fits', { y: 120 })
  p.field.focus()
  equal(p.held(), ['', ''])
  p.win.scrollY = 300
  p.open(344, 60)
  equal(p.held(), ['500px', '344px'])
  equal([p.win.scrollY, p.view.offsetTop], [120, 0])
  p.leave()
  equal(p.held(), ['', ''])
})

test('focus is given again without moving the page, whoever gave it first', () => {
  let p = phone()
  p.field.focus()
  equal(p.calls, [undefined, { preventScroll: true }])
})

test('a tap gives focus before the browser does, and again after', () => {
  let p = phone()
  p.send('mousedown')
  equal(p.calls[0], { preventScroll: true })
  let before = p.calls.length
  p.send('click')
  equal(p.calls.slice(before), [{ preventScroll: true }])
})

test('a field on no such surface, or with a mouse, is left to the browser', () => {
  for (let p of [phone(''), phone('fits', { coarse: false })]) {
    p.send('mousedown')
    p.field.focus()
    equal(p.calls, [undefined])
  }
  let plain = phone('')
  plain.field.focus()
  plain.win.scrollY = 300
  plain.open(344)
  equal(plain.win.scrollY, 300)
})

test('a floating surface leaves the page where its reader scrolled', () => {
  let p = phone('floats')
  p.field.focus()
  p.win.scrollY = 300
  p.open(344, 60)
  equal(p.held(), ['500px', '284px'])
  equal(p.win.scrollY, 300)
})

test('a covered field is brought into view as the keyboard opens, not as a finger lifts', () => {
  let p = phone()
  p.at(700)
  p.field.focus()
  equal([inView(p.field), p.brought()], [true, 0])
  p.open(344)
  equal([inView(p.field), p.brought()], [false, 1])
  p.send('touchend')
  equal(p.brought(), 1)
})

test('a pinched page is left where a person put it', () => {
  let p = phone('fits', { scale: 2 })
  p.field.focus()
  p.win.scrollY = 90
  Object.assign(p.view, { height: 250, offsetTop: 40 })
  p.view.dispatchEvent(new Event('resize'))
  equal(p.held(), ['500px', '344px'])
  equal(p.win.scrollY, 90)
})

test('an overlay keyboard counts once, even if the window also shrinks', () => {
  let p = phone()
  p.field.focus()
  p.keys.boundingRect = { top: 480, height: 364 }
  p.keys.dispatchEvent(new Event('geometrychange'))
  equal(p.held(), ['480px', '364px'])
  p.win.innerHeight = p.view.height = 480
  p.win.dispatchEvent(new Event('resize'))
  equal(p.held(), ['', ''])
})
