import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button } from './Button.ts'
import { Field } from './Field.ts'
import { Menu } from './Menu.ts'
import { Modal } from './Modal.ts'
import { menus } from './menus.ts'

let page = (children: ReactNode) => {
  let { document, Event } = parseHTML(
    `<html><body>${
      renderToStaticMarkup(
        h(
          'main',
          null,
          h(Button, { id: 'open' }, 'Open'),
          h(Modal, { id: 'modal' }, h(Modal.Body, null, children)),
        ),
      )
    }</body></html>`,
  )
  let node = (id: string) => document.getElementById(id)!
  let focused: HTMLElement | null = null
  Object.defineProperty(document, 'activeElement', { get: () => focused })
  for (
    let at of document.querySelectorAll<HTMLElement>('button, input, dialog')
  ) {
    at.focus = () => void (focused = at)
    at.blur = () => void (focused = null)
    at.getBoundingClientRect = () => new DOMRect(50, 60, 30, 20)
  }

  let fire = (at: Element, type: string, props: object = {}) =>
    at.dispatchEvent(Object.assign(
      new Event(type, {
        bubbles: true,
        cancelable: true,
      }),
      props,
    ))
  let toggle = (at: Element, newState: string, source?: HTMLElement) =>
    fire(at, 'beforetoggle', { newState, source })

  // Linkedom leaves the native top layer to its host. Exercise the same
  // lifecycle events, selectors and cancel behavior that the kit observes.
  let modal = node('modal') as HTMLDialogElement
  modal.close = () => {
    toggle(modal, 'closed')
    modal.removeAttribute('open')
  }
  let dialog = () => {
    node('open').focus()
    toggle(modal, 'open')
    modal.setAttribute('open', '')
    modal.focus()
  }
  let popover = (id: string, trigger: string) => {
    let pop = node(id), opener = node(trigger), shown = true
    let matches = pop.matches.bind(pop)
    Object.defineProperty(pop, 'matches', {
      value: (selector: string) =>
        selector == ':popover-open' ? shown : matches(selector),
    })
    pop.hidePopover = () => {
      toggle(pop, 'closed')
      shown = false
    }
    opener.focus()
    toggle(pop, 'open', opener)
    return () => shown
  }
  menus(document as unknown as Document)
  return {
    node,
    dialog,
    popover,
    modal,
    focus: () => focused?.id,
    click: (id: string) => fire(node(id), 'click'),
    escape: (repeat = false) =>
      !fire(focused ?? document.body, 'keydown', { key: 'Escape', repeat }),
  }
}

test('Escape closes a kit menu inside a dialog before closing the dialog', () => {
  let p = page([
    h(Menu.Trigger, {
      id: 'trigger',
      'data-menu-trigger': 'menu',
      key: 'trigger',
    }, 'Actions'),
    h(Menu, {
      id: 'menu',
      hidden: true,
      mod: 'float',
      role: 'menu',
      key: 'menu',
    }, h(Menu.Item, { id: 'copy', role: 'menuitem' }, 'Copy')),
  ])
  p.dialog()
  p.click('trigger')
  assert(p.modal.contains(p.node('menu')))
  assertEquals(p.focus(), 'copy')
  assert(p.escape())
  assertEquals(
    [p.node('menu').hidden, p.modal.hasAttribute('open'), p.focus()],
    [true, true, 'trigger'],
  )
  assert(p.escape(true))
  assert(p.modal.hasAttribute('open'))
  assert(p.escape())
  assertEquals([p.modal.hasAttribute('open'), p.focus()], [false, 'open'])
})

test('Escape blurs a field before closing a popover inside a modal', () => {
  let p = page([
    h(
      Button,
      { id: 'trigger', popovertarget: 'pop', key: 'trigger' },
      'Open popover',
    ),
    h(
      Modal,
      { as: 'div', popover: 'manual', id: 'pop', key: 'pop' },
      h(Modal.Body, null, h(Field, { id: 'field', placeholder: 'Type here' })),
    ),
  ])
  p.dialog()
  let shown = p.popover('pop', 'trigger')
  p.node('field').focus()
  assert(p.escape())
  assertEquals([shown(), p.modal.hasAttribute('open'), p.focus()], [
    true,
    true,
    undefined,
  ])
  assert(p.escape())
  assertEquals([shown(), p.modal.hasAttribute('open'), p.focus()], [
    false,
    true,
    'trigger',
  ])
  assert(p.escape())
  assertEquals([p.modal.hasAttribute('open'), p.focus()], [false, 'open'])
})

test('popovers dismiss in opening order and a dialog can cancel its close', () => {
  let p = page([
    h(Modal, { as: 'div', popover: 'manual', id: 'second', key: 'second' }),
    h(Modal, { as: 'div', popover: 'manual', id: 'first', key: 'first' }),
    h(Button, { id: 'trigger', key: 'trigger' }, 'Open popover'),
  ])
  p.dialog()
  let first = p.popover('first', 'trigger')
  let second = p.popover('second', 'trigger')
  assert(p.escape())
  assertEquals([first(), second()], [true, false])
  p.node('first').hidePopover()
  p.modal.addEventListener('cancel', (e) => e.preventDefault(), { once: true })
  assert(p.escape())
  assert(p.modal.hasAttribute('open'))
  assert(p.escape())
  assertEquals([p.modal.hasAttribute('open'), p.focus()], [false, 'open'])
})

test('a menu in a dialog closed programmatically does not take Escape', () => {
  let p = page([
    h(Menu.Trigger, {
      id: 'trigger',
      'data-menu-trigger': 'menu',
      key: 'trigger',
    }, 'Actions'),
    h(
      Menu,
      { id: 'menu', hidden: true, role: 'menu', key: 'menu' },
      h(Menu.Item, { id: 'copy', role: 'menuitem' }, 'Copy'),
    ),
  ])
  p.dialog()
  p.click('trigger')
  p.modal.close()
  p.node('open').focus()
  assertEquals(p.escape(), false)
})
