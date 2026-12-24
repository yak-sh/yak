// Friends in an app's side-car: the app's page's half of the talk with the
// friends dock's frame.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { sidecar } from '@yaks/ux/sidecar'
import { appSidecarLook } from './app-sidecar-view.ts'
import { friendsCorner } from '@yaks/platform/friends-corner'
import { FRIENDS_MESSAGE } from '@yaks/platform/friends-pane'

let PLATFORM = 'https://yaks.app'

// The app's side-car on a page at `origin`, its friends pane framed: what it
// tells the frame, and the frame's word to it. The page's window is the
// test's own: linkedom's is globalThis, which every file run beside this
// one shares.
let corner = async (origin = 'https://acme.yaks.app', features?: string[]) => {
  let { html } = await appSidecarLook()
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  if (features) {
    Object.defineProperty(document, 'featurePolicy', {
      value: { features: () => features },
    })
  }
  let win = Object.assign(new EventTarget(), {
    location: { origin },
    MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent,
    Event: window.Event,
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  let told: unknown[] = []
  let inside = {
    postMessage: (m: unknown, to: string) => to == PLATFORM && told.push(m),
  }
  let car = document.querySelector<HTMLElement>('.Sidecar')!
  let side = sidecar(car)
  let tab = car.querySelector<HTMLElement>('[data-item="friends"]')!
  let pane = car.querySelector<HTMLElement>('[data-pane~="friends"]')!
  friendsCorner({ pane, tab, side, platform: PLATFORM + '/' })
  let frame = pane.querySelector('iframe')
  if (frame) Object.defineProperty(frame, 'contentWindow', { value: inside })
  let say = (data: Record<string, unknown>, from = PLATFORM) =>
    win.dispatchEvent(Object.assign(new Event('message'), {
      data: { name: FRIENDS_MESSAGE, ...data },
      origin: from,
      source: inside,
    }))
  return { told, say, side, tab, pane, frame }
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
  await Promise.resolve()
  equal(c.told, [])
  c.say({ type: 'ready' })
  await Promise.resolve()
  c.side.move({ type: 'close' })
  let view = (open: string | null) => ({
    name: FRIENDS_MESSAGE,
    type: 'view',
    open,
  })
  equal(c.told, [
    view('friends'),
    { name: FRIENDS_MESSAGE, type: 'focus' },
    view(null),
  ])
  c.side.move({ type: 'tab', name: 'friends' })
  c.say({ type: 'close' })
  equal(c.side.state().open, undefined)
})

test('the gift tab opens the same frame at the invite, and the frame turns the pane between them', async () => {
  let c = await corner()
  let gift = c.side.root.querySelector<HTMLElement>('[data-item="invite"]')!
  c.say({ type: 'ready' })
  c.side.move({ type: 'tab', name: 'invite' })
  equal(c.pane.hidden, false)
  equal(c.told.slice(-2), [{
    name: FRIENDS_MESSAGE,
    type: 'view',
    open: 'invite',
  }, { name: FRIENDS_MESSAGE, type: 'focus' }])
  c.say({ type: 'open', tab: 'friends' })
  equal(c.side.state().open, 'friends')
  // The frame turns only the pane it fills, and only while it is open.
  c.say({ type: 'open', tab: 'chat' })
  equal(c.side.state().open, 'friends')
  c.side.move({ type: 'close' })
  c.say({ type: 'open', tab: 'invite' })
  equal([c.side.state().open, gift.hidden], [undefined, false])
})

test('a page on its own domain has neither the friends tab nor the gift', async () => {
  let c = await corner('https://shop.example.com')
  let gift = c.side.root.querySelector<HTMLElement>('[data-item="invite"]')!
  equal([c.tab.hidden, gift.hidden, c.frame], [true, true, null])
})

test('the frame asks only for the features a browser that lists them knows', async () => {
  let all = await corner()
  equal(all.frame?.getAttribute('allow'), 'web-share; clipboard-write')
  let linux = await corner('https://acme.yaks.app', ['clipboard-write'])
  equal(linux.frame?.getAttribute('allow'), 'clipboard-write')
})
