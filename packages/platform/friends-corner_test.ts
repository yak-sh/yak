// Friends in an app's side-car: the app's page's half of the talk with the
// friends dock's frame.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { sidecar } from '@yaks/ux/sidecar'
import { appSidecarLook } from './app-sidecar-view.ts'
import { friendsCorner } from './friends-corner.ts'
import { FRIENDS_MESSAGE } from './friends-pane.ts'

let PLATFORM = 'https://yaks.app'

// The app's side-car on a page at `origin`, its friends pane framed: what it
// tells the frame, and the frame's word to it.
let corner = async (origin = 'https://acme.yaks.app') => {
  let { html } = await appSidecarLook()
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  let told: unknown[] = []
  let inside = {
    postMessage: (m: unknown, to: string) => to == PLATFORM && told.push(m),
  }
  let Frame = window.HTMLIFrameElement.prototype
  Object.defineProperty(Frame, 'contentWindow', {
    get: () => inside,
    configurable: true,
  })
  Object.defineProperty(window, 'location', {
    value: { origin },
    configurable: true,
  })
  let car = document.querySelector<HTMLElement>('.Sidecar')!
  let side = sidecar(car)
  let tab = car.querySelector<HTMLElement>('[data-item="friends"]')!
  let pane = car.querySelector<HTMLElement>('[data-pane="friends"]')!
  friendsCorner({ pane, tab, side, platform: PLATFORM + '/' })
  let say = (data: Record<string, unknown>, from = PLATFORM) =>
    window.dispatchEvent(Object.assign(new window.Event('message'), {
      data: { name: FRIENDS_MESSAGE, ...data },
      origin: from,
      source: inside,
    }))
  return { told, say, side, tab, pane, frame: pane.querySelector('iframe') }
}

test("an app's friends pane frames yaks.app's friends page, named for the page it is on", async () => {
  let c = await corner()
  equal(
    c.frame?.getAttribute('src'),
    'https://yaks.app/_friends-pane?origin=https%3A%2F%2Facme.yaks.app',
  )
  equal(c.tab.hidden, false)
})

test("the tab wears the frame's words and face, and the pane its size", async () => {
  let c = await corner()
  c.say({
    type: 'tab',
    label: 'Friends: 2 unread',
    face: '<span class="Badge">2</span>',
  })
  equal(c.tab.getAttribute('aria-label'), 'Friends: 2 unread')
  equal(c.tab.querySelector('[data-dock-face] .Badge')?.textContent, '2')
  c.say({ type: 'size', tall: false, height: 180 })
  equal(
    [c.pane.classList.contains('Sidecar_Pane-tall'), c.frame?.style.height],
    [false, '180px'],
  )
  c.say({ type: 'size', tall: true, height: 600 })
  equal(
    [c.pane.classList.contains('Sidecar_Pane-tall'), c.frame?.style.height],
    [true, ''],
  )
  // Another page's word moves nothing.
  c.say({ type: 'tab', label: 'Hacked', face: '' }, 'https://evil.com')
  equal(c.tab.getAttribute('aria-label'), 'Friends: 2 unread')
})

test('the frame is told when the pane opens and shuts once it is ready, and shuts it when the person did', async () => {
  let c = await corner()
  c.side.move({ type: 'tab', name: 'friends' })
  equal(c.told, [])
  c.say({ type: 'ready' })
  c.side.move({ type: 'close' })
  let view = (open: boolean) => ({ name: FRIENDS_MESSAGE, type: 'view', open })
  equal(c.told, [view(true), view(false)])
  c.side.move({ type: 'tab', name: 'friends' })
  c.say({ type: 'close' })
  equal(c.side.state().open, undefined)
})

test('a page on its own domain has no friends tab', async () => {
  let c = await corner('https://shop.example.com')
  equal([c.tab.hidden, c.frame], [true, null])
})
