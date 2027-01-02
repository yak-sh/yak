import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { install, onPaint, TElement, touch, TText } from './mod.ts'

let tick = () => Promise.resolve()

test('form fields retain values, focus and selection for shared editors', () => {
  let el = new TElement('textarea')
  el.value = 'precious draft'
  assertEquals(el.attr('value'), 'precious draft')
  el.focus()
  el.setSelectionRange(2, 5)
  assertEquals(el.ownerDocument.activeElement, el)
  assertEquals([el.selectionStart, el.selectionEnd], [2, 5])
  el.blur()
  assertEquals(el.ownerDocument.activeElement, null)
})

test('a mutation dirties the tree and one paint answers many touches', async () => {
  let painted = 0
  onPaint(() => painted++)
  let el = new TElement('div')
  el.appendChild(new TText('one'))
  el.setAttribute('class', 'Title')
  touch()
  assertEquals(painted, 0) // nothing paints inside the turn that dirtied it
  await tick()
  assertEquals(painted, 1)
  onPaint(() => {})
})

test('elements hold children, attributes and class', () => {
  let el = new TElement('div')
  let a = new TText('a'), b = new TText('b')
  el.appendChild(a)
  el.insertBefore(b, a)
  assertEquals(el.childNodes, [b, a])
  assertEquals(b.nextSibling, a)
  assertEquals(a.nextSibling, null)
  let first = new TElement('span'), second = new TElement('span')
  el.appendChild(second)
  el.insertBefore(first, b)
  assertEquals(el.children, [first, second])
  a.remove()
  first.remove()
  assertEquals(el.childNodes, [b, second])
  assertEquals(el.children, [second])
  el.className = 'Title Dim'
  assertEquals(el.attr('class'), 'Title Dim')
  el.setAttribute('scroll', 3)
  assertEquals(el.attr('scroll'), '3')
  el.removeAttribute('scroll')
  assertEquals(el.attr('scroll'), undefined)
})

test('install swaps the document and free puts back what was there', () => {
  let prior = { marker: true }
  Object.defineProperty(globalThis, 'document', {
    value: prior,
    configurable: true,
  })
  let { root, free } = install()
  assert(root instanceof TElement)
  assert((globalThis as { document?: unknown }).document != prior)
  assertEquals(
    ((globalThis as { document: { createElement: (t: string) => TElement } })
      .document.createElement('span')).localName,
    'span',
  )
  free()
  assertEquals((globalThis as { document?: unknown }).document, prior)
  delete (globalThis as { document?: unknown }).document
})

// A form of controls, each listening as a page would: what reached it.
let form = () => {
  let heard: string[] = []
  let el = (tag: string, attrs: Record<string, string> = {}) => {
    let n = new TElement(tag)
    for (let [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
    for (let type of ['click', 'input', 'change', 'submit']) {
      n.addEventListener(type, (e: Event) => {
        if (e.target == n) heard.push(`${type} ${attrs.id ?? tag}`)
      })
    }
    return n
  }
  let root = el('form')
  let kids = {
    box: el('input', { type: 'checkbox', id: 'box' }),
    a: el('input', { type: 'radio', name: 'r', id: 'a' }),
    b: el('input', { type: 'radio', name: 'r', id: 'b' }),
    go: el('button', { id: 'go' }),
    plain: el('button', { type: 'button', id: 'plain' }),
  }
  for (let k of Object.values(kids)) root.appendChild(k)
  return { ...kids, root, heard }
}

test('a click does what a browser does for a control by itself', () => {
  let f = form()
  f.box.click()
  assert(f.box.checked && f.box.hasAttribute('checked'))
  f.box.click()
  assert(!f.box.checked)
  f.a.click()
  f.b.click()
  assertEquals([f.a.checked, f.b.checked], [false, true])
  f.go.click()
  f.plain.click()
  assertEquals(f.heard, [
    'click box',
    'input box',
    'change box',
    'click box',
    'input box',
    'change box',
    'click a',
    'input a',
    'change a',
    'click b',
    'input b',
    'change b',
    'click go',
    'submit form',
    'click plain',
  ])
})

test('a cancelled click leaves a control as it was', () => {
  let f = form()
  f.b.checked = true
  for (let n of [f.box, f.a, f.go]) {
    n.addEventListener('click', (e: Event) => e.preventDefault())
    n.click()
  }
  assertEquals([f.box.checked, f.a.checked, f.b.checked], [false, false, true])
  assertEquals(f.heard, ['click box', 'click a', 'click go'])
})

test('markup given to an element becomes its children, found by id and toggled', () => {
  let { root, free } = install()
  let el = root.appendChild(new TElement('div'))
  el.innerHTML =
    '<p id="a" class="x">one &amp; <b>two</b><br>three</p><details open><summary>s</summary></details>'
  let texts = el.children.map((c) => c.textContent)
  let p = root.ownerDocument.getElementById('a')
  let fold = el.querySelector('details')!
  let on = [fold.toggleAttribute('open'), fold.toggleAttribute('open', true)]
  let nested = p?.children.map((c) => c.localName)
  let open = fold.hasAttribute('open')
  el.innerHTML = 'plain'
  let after = [el.textContent, el.children.length]
  free()
  assertEquals(texts, ['one & twothree', 's'])
  assertEquals([p?.className, nested], ['x', ['b', 'br']])
  assertEquals([on, open], [[false, true], true])
  assertEquals(after, ['plain', 0])
})

test('a button submits the form it names, as the one that sent it', () => {
  let { root, free } = install()
  root.innerHTML =
    '<form id="f"></form><button form="f" name="choice" value="Yes">Yes</button>'
  let by: unknown
  let gone = new AbortController()
  root.querySelector('form')!.addEventListener(
    'submit',
    (e: Event) => void (by = (e as SubmitEvent).submitter),
    { signal: gone.signal },
  )
  let button = root.querySelector('button')!
  button.click()
  assert(by == button)
  by = undefined
  gone.abort()
  button.click()
  assertEquals(by, undefined)
  free()
})

test('a button opens the popover it names, closing another, and hides it', () => {
  let { root, free } = install()
  root.innerHTML = '<button popovertarget="a"></button>' +
    '<button popovertarget="b"></button>' +
    '<div id="a" popover></div><div id="b" popover>' +
    '<button popovertarget="b" popovertargetaction="hide"></button></div>'
  let [a, b, hide] = root.querySelectorAll('button')
  let open = () =>
    root.querySelectorAll(':popover-open').map((el) => el.getAttribute('id'))
  a.click()
  assertEquals(open(), ['a'])
  b.click()
  assertEquals(open(), ['b'])
  hide.click()
  assertEquals(open(), [])
  free()
})
