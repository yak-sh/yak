import { cleanup, clock, equal, lend, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h, type ReactNode } from 'react'
import { render } from '@yaks/react'
import { define } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { ActionMenu, ITEM, menuOf, MoreMenu, WANTED } from './context-menu.ts'
import { askTarget, contextMenus } from './context-menu-browser.ts'

// One app's row, its ⋯ and its menu, as a page draws them beside a field
// of its own, in a document
// with a 1000 × 800 window. Linkedom has no popovers, focus or layout, so
// the menu keeps its own open state and each item says when it is focused;
// nor a capture phase, so its toggle, which a browser does not bubble, does.
let page = (popup?: ReactNode) => {
  let actions = {
    open: { label: 'Open', href: '/recipes/', tab: true },
    copy: { label: 'Copy link', link: '/recipes/' },
    trash: { label: 'Move to trash', opens: 'trash-recipes', danger: true },
    rename: undefined,
  }
  let id = 'menu-recipes'
  let row = h(
    'li',
    menuOf(id),
    h('a', { href: '/recipes/' }, 'Recipes'),
    h('p', null, 'Soup for a ', h('em', null, 'cold'), ' night'),
    h('input', { name: 'note' }),
    popup ?? h(MoreMenu, {
      id,
      label: 'Recipes',
      triggerLabel: 'More for Recipes',
      actions,
    }),
    h('div', { id: 'trash-recipes', popover: '' }),
  )
  let { document, Event } = parseHTML(
    `<html><body><ul>${
      renderToString(row)
    }</ul><textarea></textarea></body></html>`,
  )
  // A linkedom window reads and writes through to `globalThis`.
  cleanup(lend('innerWidth', 1000))
  cleanup(lend('innerHeight', 800))
  Object.defineProperty(document, 'URL', { value: 'https://jo.yaks.app/x' })
  let menu = document.getElementById(id)!
  let shown = false
  let dialog = false
  Object.assign(document.getElementById('trash-recipes')!, {
    showPopover: () => void (dialog = true),
  })
  let focused = ''
  let active: Element | null = null
  Object.defineProperty(document, 'activeElement', {
    get: () => active ?? document.body,
  })
  let toggled = (newState: string) =>
    menu.dispatchEvent(
      Object.assign(new Event('toggle', { bubbles: true }), { newState }),
    )
  let matches = menu.matches.bind(menu)
  Object.assign(menu, {
    offsetWidth: 200,
    offsetHeight: 150,
    matches: (s: string) => s == ':popover-open' ? shown : matches(s),
    showPopover: () => (shown = true, toggled('open')),
    hidePopover: () => (shown = false, toggled('closed')),
  })
  for (
    let el of document.querySelectorAll<HTMLElement>(
      'li, a, button, input, textarea',
    )
  ) {
    el.focus = () => void (focused = el.textContent || el.tagName, active = el)
    el.getBoundingClientRect = () => new DOMRect(100, 300, 600, 40)
  }
  let time = clock()
  contextMenus(document as unknown as Document, time.after)
  let send = (
    at: Element,
    type: string,
    props: Record<string, unknown> = {},
  ) => {
    let e = Object.assign(
      new Event(type, { bubbles: true, cancelable: true }),
      props,
    )
    at.dispatchEvent(e)
    return e.defaultPrevented
  }
  let $ = (s: string) => document.querySelector(s)!
  return {
    $,
    menu,
    send,
    time,
    opened: () => dialog,
    state: () => ({
      shown,
      focused,
      at: shown ? [menu.style.left, menu.style.top] : undefined,
    }),
  }
}

test('a menu with nothing to offer has no trigger or popup', () => {
  let props = { id: 'more', label: 'More', actions: { edit: undefined } }
  equal(renderToString(h(MoreMenu, props)), '')
  equal(renderToString(h(ActionMenu, props)), '')
})

test('a renderer’s menu inherits the entity even when Ask is the only action', () => {
  let id = 'menu-recipes'
  let label = 'Lentil soup'
  let bundle = { entity: { eid: 'lentil' } }
  let words = loadVocab([])
  let kit = define([{
    view: 'Tile',
    match: true as const,
    Render: () => h(MoreMenu, { id, label, actions: {} }),
  }])
  let portable = define([{
    view: 'Tile',
    match: true,
    render: (_, h) =>
      h('div', { id, role: 'menu', popover: 'auto', 'aria-label': label }),
  }])
  for (let registry of [kit, portable]) {
    let { $, menu, send } = page(render(registry, bundle, 'Tile', words))
    let press = () => send($('a'), 'contextmenu', { clientX: 10, clientY: 10 })
    equal(press(), false)
    $('body').setAttribute('data-operator-name', 'Robin')
    equal(press(), true)
    equal($('[role=menuitem]').textContent, 'Ask Robin')
    equal(askTarget($('[role=menuitem]')), { eid: 'lentil', title: label })
    menu.hidePopover()
    $('body').setAttribute('data-operator-name', 'Bo')
    press()
    equal(menu.textContent, 'Ask Bo')
    menu.hidePopover()
    $('body').removeAttribute('data-operator-name')
    equal(press(), false)
  }
})

test('a card in another space names its own Operator and keeps destructive actions last', () => {
  let entity = { eid: 'lentil', title: 'Lentil soup', space: 'kitchen' }
  let { $, menu } = page(h(MoreMenu, {
    id: 'menu-recipes',
    label: 'Actions',
    actions: {
      open: { label: 'Open', href: '/recipes/' },
      remove: { label: 'Delete', danger: true },
    },
    operator: 'Bo',
    entity,
  }))
  $('body').setAttribute('data-operator-name', 'Robin')
  menu.showPopover()
  equal(
    [...menu.querySelectorAll('[role=menuitem], [role=separator]')].map((el) =>
      el.textContent || '—'
    ),
    ['Open', 'Ask Bo', '—', 'Delete'],
  )
  equal(askTarget($('[data-ask-entity]')), entity)
  equal(askTarget($('a')), undefined)
})

test('a menu whose own action leads to the Operator offers no second Ask', () => {
  let { $, menu } = page(h(MoreMenu, {
    id: 'menu-recipes',
    label: 'Actions',
    actions: { edit: { label: 'Edit', href: '/operator', asks: true } },
    entity: { eid: 'recipes', title: 'Recipes' },
  }))
  $('body').setAttribute('data-operator-name', 'Robin')
  menu.showPopover()
  equal(
    [...menu.querySelectorAll('[role=menuitem]')].map((el) => el.textContent),
    ['Edit'],
  )
})

test('an item’s menu draws what can be offered, the losing one last', () => {
  let { menu } = page()
  equal(
    [...menu.querySelectorAll('[role=menuitem], [role=separator]')].map((
      el,
    ) => el.textContent || '—'),
    ['Open', 'Copy link', '—', 'Move to trash'],
  )
  equal(menu.querySelector('a')!.getAttribute('target'), '_blank')
  equal(menu.getAttribute('popover'), 'auto')
})

test('a right-click opens the item’s menu at the pointer, the first item focused', () => {
  let { $, send, state } = page()
  equal(send($('a'), 'contextmenu', { clientX: 900, clientY: 700 }), true)
  // No room right of or below the pointer: it opens to the left, above.
  equal(state(), { shown: true, focused: 'Open', at: ['700px', '550px'] })
  // A right-click within the menu is not the browser's either.
  equal(send($('[role=menuitem]'), 'contextmenu'), true)
  // The row cannot hold the focus; closing gives it to the row's link.
  send($('[role=menuitem]'), 'keydown', { key: 'Tab' })
  equal(state().focused, 'Recipes')
})

test('closing gives the focus to the item, not back to what held it before', () => {
  let { $, menu, send, state } = page()
  let field = $('textarea') as HTMLElement
  field.focus()
  send($('a'), 'contextmenu', { clientX: 10, clientY: 10 })
  // The browser hands the focus back to the page's field as the menu hides.
  field.focus()
  menu.hidePopover()
  equal(state().focused, 'Recipes')
})

test('a menu not on the page is asked for as it is wanted, then opened', () => {
  let { document, Event } = parseHTML(
    `<html><body><a href="/recipes/" ${ITEM}="menu-recipes">Recipes</a></body></html>`,
  )
  // A linkedom window reads and writes through to `globalThis`.
  cleanup(lend('innerWidth', 1000))
  cleanup(lend('innerHeight', 800))
  let asked: string[] = []
  let shown = false
  document.addEventListener(WANTED, (e) => {
    let id = (e as CustomEvent<string>).detail
    asked.push(id)
    let actions = { open: { label: 'Open', href: '/recipes/' } }
    document.body.insertAdjacentHTML(
      'beforeend',
      renderToString(h(ActionMenu, {
        id,
        label: 'Recipes',
        actions,
        entity: { eid: 'app', title: 'Recipes' },
      })),
    )
    Object.assign(document.getElementById(id)!, {
      matches: (s: string) => s == ':popover-open' && shown,
      showPopover: () => void (shown = true),
    })
  })
  contextMenus(document as unknown as Document, clock().after)
  document.documentElement.dataset.operatorName = 'Bo'
  let click = () =>
    document.querySelector('a')!.dispatchEvent(
      Object.assign(
        new Event('contextmenu', { bubbles: true, cancelable: true }),
        {
          clientX: 10,
          clientY: 10,
        },
      ),
    )
  // Taken: dispatchEvent answers false for the browser's menu prevented.
  equal(click(), false)
  equal([asked, shown], [['menu-recipes'], true])
  equal(askTarget(document.querySelector('[data-ask-entity]')), {
    eid: 'app',
    title: 'Recipes',
  })
  // Once drawn, it is the page's: a second right-click asks for nothing.
  click()
  equal(asked, ['menu-recipes'])
})

test('a right-click in a field is the browser’s', () => {
  let { $, send, state } = page()
  equal(send($('input'), 'contextmenu', { clientX: 5, clientY: 5 }), false)
  equal(state().shown, false)
})

test('the menu key and Shift+F10 open it under the focused item', () => {
  for (let key of [{ key: 'ContextMenu' }, { key: 'F10', shiftKey: true }]) {
    let { $, send, state } = page()
    equal(send($('a'), 'keydown', { shiftKey: false, ...key }), true)
    equal(state(), { shown: true, focused: 'Open', at: ['124px', '340px'] })
  }
})

test('the arrow keys walk the items, and closing gives the focus back', () => {
  let { $, menu, send, state } = page()
  send($('a'), 'keydown', { key: 'ContextMenu', shiftKey: false })
  let [open, copy, trash] = menu.querySelectorAll('[role=menuitem]')
  send(open, 'keydown', { key: 'ArrowDown' })
  equal(state().focused, 'Copy link')
  send(copy, 'keydown', { key: 'End' })
  equal(state().focused, 'Move to trash')
  send(trash, 'keydown', { key: 'ArrowDown' })
  equal(state().focused, 'Open')
  send(open, 'keydown', { key: 'Tab' })
  equal(state(), { shown: false, focused: 'Recipes', at: undefined })
})

test('a press on an item does it and closes the menu', async () => {
  let copied: string[] = []
  let prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: (s: string) => Promise.resolve(void copied.push(s)) },
    configurable: true,
  })
  try {
    let { $, menu, send, state, opened } = page()
    send($('a'), 'contextmenu', { clientX: 10, clientY: 10 })
    send(menu.querySelector('[data-link]')!, 'click')
    await Promise.resolve()
    equal(copied, ['https://jo.yaks.app/recipes/'])
    equal(state().shown, false)
    // One that opens a dialog closes the menu, which the dialog replaces.
    send($('a'), 'contextmenu', { clientX: 10, clientY: 10 })
    equal(send(menu.querySelector('[popovertarget]')!, 'click'), true)
    equal([state().shown, opened()], [false, true])
  } finally {
    if (prior) Object.defineProperty(navigator, 'clipboard', prior)
    else delete (navigator as { clipboard?: unknown }).clipboard
  }
})

test('Share with no share sheet copies the link and says so, or says it could not', async () => {
  let prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  let link = 'https://jo.yaks.app/recipes/'
  try {
    for (let works of [true, false]) {
      let copied: string[] = []
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (s: string) =>
            works
              ? Promise.resolve(void copied.push(s))
              : Promise.reject(new Error('refused')),
        },
        configurable: true,
      })
      let { $, menu, send } = page(h(MoreMenu, {
        id: 'menu-recipes',
        label: 'Recipes',
        actions: { share: { label: 'Share', share: '/recipes/' } },
      }))
      send(menu.querySelector('[data-share]')!, 'click')
      await new Promise((done) => setTimeout(done))
      equal(copied, works ? [link] : [])
      equal(
        $('.Toast[role=status]').textContent,
        works ? 'Link copied.' : `The link could not be copied: ${link}`,
      )
    }
  } finally {
    if (prior) Object.defineProperty(navigator, 'clipboard', prior)
    else delete (navigator as { clipboard?: unknown }).clipboard
  }
})

test('a finger held still on an item opens its menu, and its click is not a press', async () => {
  let { $, send, state, time } = page()
  let touch = { pointerType: 'touch', clientX: 50, clientY: 60 }
  send($('li'), 'pointerdown', touch)
  await time.advance(499)
  equal(state().shown, false)
  await time.advance(1)
  equal(state(), { shown: true, focused: 'Open', at: ['50px', '60px'] })
  // Android's own contextmenu after the hold, and the lifted finger's click.
  equal(send($('li'), 'contextmenu', touch), true)
  equal(send($('li'), 'click'), true)
  equal(state().shown, true)
})

test('a finger held on a link within an item gets the phone’s menu for a link', async () => {
  let { $, send, state, time } = page()
  let touch = { pointerType: 'touch', clientX: 50, clientY: 60 }
  send($('a'), 'pointerdown', touch)
  await time.advance(600)
  equal(send($('a'), 'contextmenu', touch), false)
  equal(state().shown, false)
  // A right-click on it is still the item's.
  send($('a'), 'pointerdown', { pointerType: 'mouse' })
  equal(send($('a'), 'contextmenu', { clientX: 5, clientY: 5 }), true)
})

test('a finger held on an item’s words selects them, and its chrome opens the menu', async () => {
  let { $, send, state, time } = page()
  let touch = { pointerType: 'touch', clientX: 50, clientY: 60 }
  for (let words of ['p', 'em']) {
    send($(words), 'pointerdown', touch)
    await time.advance(600)
    equal(send($(words), 'contextmenu', touch), false)
    equal(state().shown, false)
  }
  // The ⋯ still opens it, and a right-click on the words is still the item's.
  send($('p'), 'pointerdown', { pointerType: 'mouse' })
  equal(send($('p'), 'contextmenu', { clientX: 5, clientY: 5 }), true)
})

test('an item that is itself a link keeps its menu under a held finger', async () => {
  let { document, Event } = parseHTML(
    `<html><body><a href="/recipes/" ${ITEM}="menu-recipes">Recipes</a>${
      renderToString(
        h(ActionMenu, {
          id: 'menu-recipes',
          label: 'Recipes',
          actions: { open: { label: 'Open', href: '/recipes/' } },
        }),
      )
    }</body></html>`,
  )
  // A linkedom window reads and writes through to `globalThis`.
  cleanup(lend('innerWidth', 1000))
  cleanup(lend('innerHeight', 800))
  let shown = false
  Object.assign(document.getElementById('menu-recipes')!, {
    matches: (s: string) => s == ':popover-open' && shown,
    showPopover: () => void (shown = true),
  })
  let time = clock()
  contextMenus(document as unknown as Document, time.after)
  document.querySelector('a')!.dispatchEvent(
    Object.assign(new Event('pointerdown', { bubbles: true }), {
      pointerType: 'touch',
      clientX: 5,
      clientY: 5,
    }),
  )
  await time.advance(500)
  equal(shown, true)
})

test('a finger that moves or lifts early is not a hold', async () => {
  let { $, send, state, time } = page()
  send($('a'), 'pointerdown', {
    pointerType: 'touch',
    clientX: 50,
    clientY: 60,
  })
  send($('a'), 'pointermove', { clientX: 50, clientY: 80 })
  await time.advance(600)
  send($('a'), 'pointerdown', {
    pointerType: 'touch',
    clientX: 50,
    clientY: 60,
  })
  send($('a'), 'pointerup')
  await time.advance(600)
  // A mouse held down is a mouse held down.
  send($('a'), 'pointerdown', {
    pointerType: 'mouse',
    clientX: 50,
    clientY: 60,
  })
  await time.advance(600)
  equal(state().shown, false)
})

test('the ⋯ opens the menu under itself, and says so', () => {
  let { $, menu, state } = page()
  let more = $('[popovertarget]')
  menu.showPopover()
  equal(state().at, ['500px', '344px'])
  equal(more.getAttribute('aria-expanded'), 'true')
  menu.hidePopover()
  equal(more.getAttribute('aria-expanded'), 'false')
})
