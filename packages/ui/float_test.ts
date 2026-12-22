import { clock, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { assertEquals } from '@std/assert'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
import { IconButton } from './IconButton.ts'
import { openOverlay } from './overlays.ts'
import { place, tips } from './parts.ts'

// Overlay placement is viewport geometry. The tiny element double keeps that
// seam fast and leaves component lifecycle to the browser probe.
let el = (h: number) => ({
  ownerDocument: { defaultView: { innerWidth: 1000, innerHeight: 800 } },
  offsetWidth: 340,
  offsetHeight: h,
  style: parseHTML('<div></div>').document.querySelector('div')!.style,
})

let put = (side: 'above' | 'below', h: number) => {
  let node = el(h)
  place(
    node as unknown as HTMLElement,
    new DOMRect(492, 392, 16, 16),
    side,
  )
  return { left: node.style.left, top: node.style.top }
}

test('a growing overlay stays inside the viewport', () => {
  assertEquals(put('above', 120), { left: '330px', top: '268px' })
  assertEquals(put('above', 480), { left: '330px', top: '6px' })
  assertEquals(put('below', 480), { left: '330px', top: '314px' })
})

test('an overlay flips into the area left visible by a phone keyboard', () => {
  let node = el(160)
  Object.assign(node.ownerDocument.defaultView, {
    visualViewport: { offsetLeft: 10, offsetTop: 80, width: 390, height: 420 },
  })
  place(node as unknown as HTMLElement, new DOMRect(20, 440, 80, 32), 'below')
  assertEquals(node.style.left, '16px')
  assertEquals(node.style.top, '276px')
  assertEquals(node.style.getPropertyValue('--float-space-below'), '18px')
})

test('a tooltip at the top right flips below and shifts into the visible viewport', () => {
  let node = el(28)
  Object.assign(node.ownerDocument.defaultView, {
    visualViewport: { offsetLeft: 80, offsetTop: 40, width: 390, height: 420 },
  })
  place(node as unknown as HTMLElement, new DOMRect(440, 40, 20, 20), 'above')
  assertEquals(node.style.left, '124px')
  assertEquals(node.style.top, '64px')
  assertEquals(node.style.getPropertyValue('--float-viewport-width'), '390px')
})

test('a rail hint stays to the right and wraps before the viewport edge', () => {
  let node = el(24)
  let anchor = new DOMRect(12, 60, 40, 40)
  place(node as unknown as HTMLElement, anchor, 'right')
  assertEquals(node.style.left, '56px')
  assertEquals(node.style.top, '68px')
  assertEquals(node.style.getPropertyValue('--float-space-right'), '938px')
  place(node as unknown as HTMLElement, anchor, 'above')
  assertEquals(node.style.getPropertyValue('--float-space-right'), '')
})

test("a field's suggestions sit flush with its start, sized to it", () => {
  let node = el(160)
  let field = new DOMRect(120, 200, 600, 40)
  place(node as unknown as HTMLElement, field, 'below', 'start')
  assertEquals(node.style.left, '120px')
  assertEquals(node.style.top, '244px')
  assertEquals(node.style.getPropertyValue('--float-anchor-width'), '600px')
  place(node as unknown as HTMLElement, field, 'below')
  assertEquals(node.style.left, '250px')
})

// A tip shown on focus opens in the task after the focus move.
let settled = () => new Promise((done) => setTimeout(done))

let documentOf = (
  content =
    '<button data-tip="Hide" aria-describedby="help"><svg></svg></button>',
) => {
  let { document, Event } = parseHTML(
    `<html><body>${content}</body></html>`,
  )
  let button = document.querySelector('button')!
  button.getBoundingClientRect = () => new DOMRect(20, 30, 20, 20)
  return { document: document as unknown as Document, button, Event }
}

test('a kit tooltip follows keyboard focus, describes the control and dismisses on Escape', async () => {
  let { document, button, Event } = documentOf()
  tips(document)
  tips(document)
  button.dispatchEvent(new Event('focusin', { bubbles: true }))
  await settled()
  let tip = document.querySelector('[role=tooltip]')!
  assertEquals(tip.textContent, 'Hide')
  assertEquals(tip.className, 'Surface_Raised Overlay Tip')
  assertEquals(button.getAttribute('aria-describedby'), 'help yak-tip')
  document.dispatchEvent(
    Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'Escape',
    }),
  )
  assertEquals(document.querySelector('[role=tooltip]'), null)
  assertEquals(button.getAttribute('aria-describedby'), 'help')
  // Focus that leaves before the move settles never opens its tip.
  button.dispatchEvent(new Event('focusin', { bubbles: true }))
  button.dispatchEvent(new Event('focusout', { bubbles: true }))
  await settled()
  assertEquals(document.querySelector('[role=tooltip]'), null)
})

test('an icon hint appears only while its label is folded', async () => {
  let { document, button, Event } = documentOf()
  let view = Object.assign(new EventTarget(), {
    getComputedStyle: () => button.style,
  })
  Object.defineProperty(document, 'defaultView', { value: view })
  let time = clock()
  tips(document, time)
  let focus = async () => {
    button.dispatchEvent(new Event('focusin', { bubbles: true }))
    await time.advance(0)
    return document.querySelector('[role=tooltip]')?.textContent
  }
  button.style.setProperty('--tip-side', 'none')
  assertEquals(await focus(), undefined)
  button.style.setProperty('--tip-side', 'right')
  assertEquals(await focus(), 'Hide')
  button.dispatchEvent(new Event('click', { bubbles: true }))
  assertEquals(document.querySelector('[role=tooltip]')?.textContent, 'Hide')
  button.style.setProperty('--tip-side', 'none')
  view.dispatchEvent(new globalThis.Event('resize'))
  assertEquals(document.querySelector('[role=tooltip]'), null)
})

test('a kit tooltip enters the top layer above each newly opened modal', async () => {
  let { document, button, Event } = documentOf(
    '<dialog open><button data-tip="Hide"></button></dialog>',
  )
  let shown: Element[] = []
  let create = document.createElement.bind(document)
  Object.defineProperty(document, 'createElement', {
    value: (name: string) => {
      let node = create(name)
      node.showPopover = () => {
        assertEquals(node.isConnected, true)
        assertEquals(node.getAttribute('popover'), 'manual')
        shown.push(node)
      }
      return node
    },
  })
  tips(document)
  button.dispatchEvent(new Event('focusin', { bubbles: true }))
  await settled()
  let tip = document.querySelector('[role=tooltip]')!
  assertEquals(shown.length, 1)
  assertEquals(shown[0] === tip, true)
  assertEquals(tip.parentElement === button.parentElement, true)

  let modal = create('dialog')
  modal.setAttribute('open', '')
  modal.innerHTML = '<button data-tip="Close the new modal"></button>'
  document.body.appendChild(modal)
  let next = modal.querySelector('button')!
  next.getBoundingClientRect = button.getBoundingClientRect
  next.dispatchEvent(new Event('focusin', { bubbles: true }))
  await settled()
  assertEquals(shown.length, 2)
  assertEquals(shown[1] === tip, true)
  assertEquals(tip.parentElement === modal, true)
  assertEquals(tip.textContent, 'Close the new modal')
  assertEquals(button.hasAttribute('aria-describedby'), false)
  next.dispatchEvent(new Event('focusout', { bubbles: true }))
  assertEquals(tip.isConnected, false)
})

test('without native popovers a kit tooltip stays inside the innermost open dialog', async () => {
  let { document, button, Event } = documentOf(
    '<dialog open><dialog open><button data-tip="Hide"></button></dialog></dialog>',
  )
  tips(document)
  button.dispatchEvent(new Event('focusin', { bubbles: true }))
  await settled()
  let tip = document.querySelector('[role=tooltip]')!
  assertEquals(tip.parentElement === button.parentElement, true)
  assertEquals(tip.textContent, 'Hide')
})

test('a kit tooltip appears after pointer hover and cancels when the pointer leaves', async () => {
  let { document, button, Event } = documentOf()
  let time = clock()
  tips(document, time)
  let point = (type: string, pointerType = 'mouse') =>
    button.querySelector('svg')!.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), { pointerType }),
    )
  point('pointerover', 'touch')
  await time.advance(300)
  assertEquals(document.querySelector('[role=tooltip]'), null)
  point('pointerover')
  assertEquals(document.querySelector('[role=tooltip]'), null)
  await time.advance(300)
  assertEquals(document.querySelector('[role=tooltip]')?.textContent, 'Hide')
  point('pointerout')
  assertEquals(document.querySelector('[role=tooltip]'), null)
  point('pointerover')
  point('pointerout')
  await time.advance(300)
  assertEquals(document.querySelector('[role=tooltip]'), null)
})

let hovered = async (html?: string) => {
  let { document, button, Event } = documentOf(html)
  let time = clock()
  let shown = () => document.querySelector('[role=tooltip]')
  let fire = (node: Element, type: string, props = {}) =>
    node.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), props),
    )
  let mouse = (
    type: string,
    node: Element = button,
    x = 20,
    relatedTarget: EventTarget | null = null,
  ) =>
    fire(node, type, {
      pointerType: 'mouse',
      clientX: x,
      clientY: 30,
      relatedTarget,
    })
  tips(document, time)
  mouse('pointerover')
  await time.advance(300)
  return { document, button, time, fire, mouse, shown, tip: shown()! }
}

test('a hovered tooltip stays open through a click, focus changes and a redraw', async () => {
  let { document, button, mouse, fire, tip, shown, time } = await hovered()
  assertEquals(tip.textContent, 'Hide')
  mouse('pointerdown')
  fire(button, 'focusin')
  fire(button, 'focusout')
  mouse('pointerout', button, 20, document.body)
  assertEquals(tip.isConnected, true)
  mouse('pointerover')
  fire(button, 'click')

  let next = button.cloneNode(true) as HTMLElement
  next.setAttribute('data-tip', 'Show')
  next.removeAttribute('aria-describedby')
  next.getBoundingClientRect = button.getBoundingClientRect
  document.elementFromPoint = () => next
  button.replaceWith(next)
  await time.advance(0)
  assertEquals(shown(), tip)
  assertEquals(tip.textContent, 'Show')
  assertEquals(next.getAttribute('aria-describedby'), 'yak-tip')
  mouse('pointerout', next, 100, document.body)
  assertEquals(shown(), null)
})

test('a control hidden by its own action loses its open or pending tooltip', async () => {
  let { document, button, mouse, shown, time } = await hovered()
  let visible = true
  button.checkVisibility = () => visible
  mouse('pointerdown')
  visible = false
  mouse('pointerout', button, 20, document.body)
  assertEquals(shown(), null)
  assertEquals(button.getAttribute('aria-describedby'), 'help')

  visible = true
  mouse('pointerover')
  mouse('pointerdown')
  visible = false
  await time.advance(300)
  assertEquals(shown(), null)
})

test('an opened popover dismisses the trigger tooltip until the mouse returns', async () => {
  let { document, button, mouse, fire, time, shown } = await hovered(
    '<button data-tip="More" popovertarget="menu">⋯</button><div popover id="menu"></div>',
  )
  let menu = document.getElementById('menu')!
  mouse('pointerdown')
  fire(button, 'click')
  fire(menu, 'beforetoggle', { newState: 'open', source: button })
  assertEquals(shown()?.textContent, 'More')
  fire(menu, 'toggle', { newState: 'open' })
  assertEquals(shown(), null)

  fire(menu, 'toggle', { newState: 'closed' })
  fire(button, 'keydown', { key: 'Escape' })
  fire(button, 'focusin')
  mouse('pointerover')
  await time.advance(300)
  assertEquals(shown(), null)

  mouse('pointerout', button, 100, document.body)
  mouse('pointerover')
  await time.advance(300)
  assertEquals(shown()?.textContent, 'More')
})

test("an icon button's label opens a kit tooltip in its shadow root", async () => {
  let { document, Event } = documentOf(
    '<button></button><div id="side"></div>',
  )
  let side = document.querySelector('#side')!.attachShadow({ mode: 'open' })
  side.innerHTML = `<section style="overflow:auto">${
    renderToStaticMarkup(h(IconButton, { of: ellipsis, label: 'More' }))
  }</section>`
  let button = side.querySelector('button')!
  button.getBoundingClientRect = () => new DOMRect(20, 30, 20, 20)
  let time = clock()
  tips(document, time)
  tips(side, time)
  assertEquals(button.hasAttribute('title'), false)
  button.dispatchEvent(new Event('focusin', { bubbles: true }))
  await time.advance(0)
  let tip = side.querySelector('[role=tooltip]')!
  assertEquals(tip.textContent, button.textContent)
  assertEquals(tip.parentNode === side, true)
  assertEquals(tip.getAttribute('popover'), 'manual')
  assertEquals(button.getAttribute('aria-describedby'), tip.id)
  button.dispatchEvent(new Event('focusout', { bubbles: true }))
  assertEquals(side.querySelector('[role=tooltip]'), null)
})

test('focus a press gave shows no tip; focus the keyboard moves does', async () => {
  let { document, button, Event } = documentOf()
  tips(document)
  let tipped = async (...events: string[]) => {
    for (let type of events) {
      ;(type == 'focusin' ? button : document).dispatchEvent(
        new Event(type, { bubbles: true }),
      )
    }
    await settled()
    let tip = document.querySelector('[role=tooltip]')
    button.dispatchEvent(new Event('focusout', { bubbles: true }))
    return !!tip
  }
  assertEquals(await tipped('pointerdown', 'focusin'), false)
  assertEquals(await tipped('keydown', 'focusin'), true)
})

// Things pressed to act, as a game's tiles are: `--tip-press` set on each.
let pressable = () => {
  let { document, button, Event } = documentOf(
    '<button data-tip="Sweep" data-tip-key="2" data-tip-says="Hits all."></button>',
  )
  button.style.setProperty('--tip-press', 'act')
  Object.defineProperty(document, 'defaultView', {
    value: Object.assign(new EventTarget(), {
      getComputedStyle: () => button.style,
    }),
  })
  let time = clock()
  tips(document, time)
  // Whether the event was let through.
  let fire = (type: string, pointerType: string) =>
    button.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        pointerType,
        clientX: 20,
        clientY: 30,
      }),
    )
  let shown = () => document.querySelector('[role=tooltip]')
  return { document, Event, button, time, fire, shown }
}

test('a held thing shows its tip and that press is no tap', async () => {
  let { time, fire, shown } = pressable()
  fire('pointerdown', 'touch')
  await time.advance(450)
  await time.advance(0)
  assertEquals(shown()?.querySelector('.Tip_Name')?.textContent, 'Sweep')
  assertEquals(shown()?.querySelector('.Keycap')?.textContent, '2')
  assertEquals(shown()?.querySelector('.Tip_Says')?.textContent, 'Hits all.')
  fire('pointerup', 'touch')
  assertEquals(fire('click', 'touch'), false)
  await time.advance(1200)
  assertEquals(shown(), null)
  fire('pointerdown', 'touch')
  fire('pointerup', 'touch')
  assertEquals(fire('click', 'touch'), true)
})

test('the tip of a thing pressed to act leaves Escape to the page', async () => {
  let { document: doc, Event, time, fire, shown } = pressable()
  let layer = doc.body.appendChild(doc.createElement('div'))
  let closed = 0
  openOverlay(layer, () => void closed++, { opener: null })
  fire('pointerover', 'mouse')
  await time.advance(300)
  // A browser's open popover, which says so as it opens.
  let tip = shown() as HTMLElement
  let matches = tip.matches.bind(tip)
  tip.matches =
    ((q: string) => q == ':popover-open' || matches(q)) as typeof tip.matches
  tip.hidePopover = () => {}
  tip.dispatchEvent(
    Object.assign(new Event('beforetoggle', { bubbles: true }), {
      newState: 'open',
    }),
  )
  doc.dispatchEvent(
    Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'Escape',
    }),
  )
  assertEquals(closed, 1)
})

test('a mouse press puts the tip of a thing pressed to act away', async () => {
  let { time, fire, shown } = pressable()
  fire('pointerover', 'mouse')
  await time.advance(300)
  assertEquals(!!shown(), true)
  fire('pointerdown', 'mouse')
  assertEquals(shown(), null)
})

test('a tip shows the card its thing asks for in place of its words', async () => {
  let { document, button, Event } = documentOf()
  let card = document.createElement('div')
  card.textContent = 'Worn: a dull blade'
  document.body.addEventListener('tipcard', (e) => {
    ;(e as CustomEvent<{ card?: Node }>).detail.card = card
  })
  tips(document)
  button.dispatchEvent(new Event('focusin', { bubbles: true }))
  await settled()
  let tip = document.querySelector('[role=tooltip]')!
  assertEquals(tip.textContent, 'Worn: a dull blade')
  assertEquals(tip.classList.contains('Tip-card'), true)
})
