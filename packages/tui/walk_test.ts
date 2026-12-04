import { openOverlay } from '@yaks/ui/overlays'
import { equal, ok, test } from '@yaks/testing'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import {
  doc,
  install,
  onNavigate,
  place,
  screenful,
  TElement,
  TText,
} from './mod.ts'
import { walk } from '@yaks/ux/keys'

// A page in the terminal: two links on a line, a button and a checkbox under
// them, a pressable row, a text box, and a button the sheet hides.
let screen = install()
let root = screen.root
let pressed = 0, went: string[] = []
render(
  h(
    'div',
    {},
    h(
      'div',
      {},
      h('a', { href: '/1' }, 'One'),
      '          ',
      h('a', { href: '/2' }, 'Two'),
    ),
    h(
      'div',
      {},
      h('button', {}, 'Three'),
      '        ',
      h('input', { type: 'checkbox' }),
    ),
    h('div', { tabIndex: 0, onClick: () => pressed++ }, 'Four'),
    h('textarea', { value: 'notes', onInput: () => {} }),
    h('button', { className: 'Gone' }, 'Gone'),
  ),
  root as unknown as Parameters<typeof render>[1],
)
let paint = () => {
  let { lines, hidden } = screenful(root, 40, 10, { Gone: { hidden: true } })
  place(lines, hidden)
}
paint()
let keys = walk({
  surface: () => root as unknown as Element,
  back: () => went.push('back'),
  forward: () => went.push('forward'),
})
let press = (key: string, shiftKey = false) => {
  let e = Object.assign(new Event('keydown', { cancelable: true }), {
    key,
    shiftKey,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  })
  Object.defineProperty(e, 'target', { value: doc.activeElement ?? root })
  keys.key(e as unknown as KeyboardEvent)
  return e.defaultPrevented
}
// The cursor's item, by its text or its tag; pointing at one puts the cursor
// there, and pointing at none takes it away. It paints the page first: where
// things sit is the process's last paint, which another file's may have been.
let cursor = () => root.querySelector('[data-cursor]')
let on = () => cursor()?.textContent || cursor()?.localName
let point = (at = 'none') => {
  paint()
  keys.point({ target: root.querySelector(at) ?? root } as unknown as Event)
}
let walked = (...keys: string[]) => keys.map((k) => (press(k), on()))
screen.free()

test('j and l move the cursor down and right, by where each item sits', () => {
  point()
  equal(walked('j', 'l', 'j'), ['One', 'Two', 'input'])
})

test('h and k move the cursor left and up, and never the focus', () => {
  point('input')
  equal(walked('h', 'k', 'j', 'j'), ['Three', 'One', 'Three', 'Four'])
  equal(doc.activeElement, null)
})

test('gg and G go to the first and the last item; a hidden one never counts', () => {
  point('a')
  equal(walked('G', 'g', 'g', 'G'), [
    'textarea',
    'textarea',
    'One',
    'textarea',
  ])
})

test('the cursor stands on a field and walks past it, typing nothing', () => {
  point('textarea')
  ok(press('k'))
  equal([on(), doc.activeElement], ['Four', null])
})

test('i types into the field from the cursor on; Esc leaves it, the cursor on it', () => {
  point('a')
  ok(press('i'))
  let field = root.querySelector('textarea')!
  equal([doc.activeElement, on()], [field, 'textarea'])
  equal([press('j'), press('G')], [false, false])
  press('Escape')
  field.blur()
  equal([doc.activeElement, on()], [null, 'textarea'])
})

test('Enter and Space press the item; a link pressed is followed', () => {
  let followed: string[] = []
  onNavigate((href) => followed.push(href))
  point('[tabindex]')
  pressed = 0
  ok(press('Enter'))
  ok(press(' '))
  equal(pressed, 2)
  point('a')
  press('Enter')
  equal(followed, ['/1'])
})

test('the layer in front takes the keys; Esc closes it, the cursor back where it was', () => {
  let menu = new TElement('div')
  menu.setAttribute('role', 'menu')
  for (let label of ['Open', 'Copy']) {
    let row = menu.appendChild(new TElement('div'))
    row.appendChild(new TElement('button')).appendChild(new TText(label))
  }
  point('a[href="/2"]')
  root.appendChild(menu)
  openOverlay(menu as unknown as HTMLElement, () => menu.remove())
  paint()
  equal(walked('j', 'j', 'k', 'G', 'h'), [
    'Open',
    'Copy',
    'Open',
    'Copy',
    'Copy',
  ])
  ok(press('Escape'))
  equal([on(), menu.parentNode], ['Two', null])
  paint()
})

test('Esc and q pass by with nothing in front; H and L go back and forward', () => {
  point('a')
  went = []
  equal([press('Escape'), press('q')], [false, false])
  press('H', true)
  press('L', true)
  equal(went, ['back', 'forward'])
})
