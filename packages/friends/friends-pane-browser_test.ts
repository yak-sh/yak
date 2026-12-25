// The friends dock framed in an app's side-car: its half of the talk with
// the app's page that framed it.
import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { sidecar } from '@yaks/ux/sidecar'
import {
  accountWords,
  friendRows,
  messageRows,
} from '@yaks/dashboard/account-rows'
import { bindDock } from '@yaks/friends/friends-dock-browser'
import { DOCK } from '@yaks/friends/friends-dock-view'
import { FRIENDS_MESSAGE } from '@yaks/friends/friends-pane'
import { relay } from '@yaks/friends/friends-pane-browser'
import { friendsPaneView } from '@yaks/friends/friends-pane-view'

let ME = 'person-ada'
let APP = 'https://acme.yaks.app'
let flush = () => new Promise((done) => setTimeout(done, 0))

// The frame's page for Ada, framed by `parent`'s page, with a message from
// Bo waiting: what it tells its parent, and the parent's word to it.
let framed = async (parent = APP) => {
  let html = renderToStaticMarkup(
    friendsPaneView({ person: ME, apex: 'yaks.app' }, '/login'),
  )
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  let told: Record<string, unknown>[] = []
  let up = {
    postMessage: (m: Record<string, unknown>, to: string) =>
      to == parent && told.push(m),
  }
  let win = Object.assign(new EventTarget(), {
    parent: up,
    location: {
      href: `https://yaks.app/_friends-pane?origin=${
        encodeURIComponent(parent)
      }`,
      hostname: 'yaks.app',
    },
    matchMedia: () => ({ matches: false }),
    MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent,
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  let g = client(loadVocab([accountWords]), [], {
    vault: false,
    wireVault: false,
    provenance: false,
  })
  await g.mutate([
    ...friendRows(ME, [{ person: 'person-bo', name: 'bo', shared: [] }]),
    ...messageRows([{
      eid: 'm1',
      from: 'person-bo',
      to: ME,
      words: 'Hi',
      at: new Date(0).toISOString(),
      read: false,
      operator: false,
    }]),
  ])
  bindDock(document.getElementById(DOCK)!, {
    graph: g,
    drafts: () => ({
      bind: () => () => {},
      spend: () => Promise.resolve(true),
      restore: () => {},
    }),
  })
  relay(document)
  await flush()
  let say = (data: unknown, origin = APP) =>
    win.dispatchEvent(Object.assign(new Event('message'), {
      data,
      origin,
      source: up,
    }))
  return {
    told: (): Record<string, unknown>[] =>
      told.map((m) => ({ ...m, name: m.name == FRIENDS_MESSAGE })),
    say,
    car: () => sidecar(document.querySelector<HTMLElement>('.Sidecar')!),
  }
}

test("the framed dock tells the app's page it is ready and what its tab says and shows", async () => {
  let f = await framed()
  let [ready, ...tabs] = f.told()
  equal(ready, { name: true, type: 'ready' })
  let tab = tabs.findLast((m) => m.type == 'tab') as unknown as {
    label: string
    face: string
  }
  equal(tab.label, 'Friends: 1 unread')
  equal(tab.face.includes('>1</'), true)
})

test("the framed dock opens and shuts as the app's page says, and says when the person shut it", async () => {
  let f = await framed()
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: true })
  equal(f.car().state().open, 'friends')
  // Another page's word, or another kind's, moves nothing.
  f.say(
    { name: FRIENDS_MESSAGE, type: 'view', open: false },
    'https://evil.com',
  )
  f.say({ name: 'other', type: 'view', open: false })
  equal(f.car().state().open, 'friends')
  f.car().move({ type: 'close' })
  equal(f.told().at(-1), { name: true, type: 'close' })
  // Shut by the app's page, it has nothing to tell it.
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: true })
  let said = f.told().length
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: false })
  equal(f.car().state().open, undefined)
  equal(f.told().slice(said).some((m) => m.type == 'close'), false)
})

test('the frame turns to the invite as the gift tab says, and tells the app’s page when Add a friend turned it', async () => {
  let f = await framed()
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: 'invite' })
  equal(f.car().state().open, 'invite')
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: 'friends' })
  equal(f.car().state().open, 'friends')
  // Add a friend in the dock opens the frame's invite.
  f.car().move({ type: 'open', name: 'invite' })
  equal(f.told().at(-1), { name: true, type: 'open', tab: 'invite' })
  // The app's page agreeing moves nothing more.
  let said = f.told().length
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: 'invite' })
  equal(f.told().slice(said).some((m) => m.type == 'open'), false)
  // A tab the frame has no pane for shuts it.
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: 'chat' })
  equal(f.car().state().open, undefined)
})

test('a page framed by a hostname not the platform’s tells it nothing', async () => {
  let f = await framed('https://shop.example.com')
  equal(f.told(), [])
})

test('the framed dock waits for its parent before focusing the open Add field', async () => {
  let f = await framed()
  let focused: (FocusOptions | undefined)[] = []
  let request = { name: FRIENDS_MESSAGE, type: 'focus' }
  let pane = f.car().root.querySelector<HTMLElement>('[data-pane=invite]')!
  let field = pane.querySelector<HTMLInputElement>('input')!
  field.focus = (options) => focused.push(options)
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: 'invite' })
  await Promise.resolve()
  f.say(request, 'https://evil.com')
  equal(focused, [])
  f.say(request)
  equal(focused, [{ preventScroll: true }])
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: 'friends' })
  f.say(request)
  // The Add action inside the frame also waits for the host's animation.
  f.car().move({ type: 'open', name: 'invite' })
  equal(focused.length, 1)
  f.say(request)
  f.say({ name: FRIENDS_MESSAGE, type: 'view', open: null })
  f.say(request)
  equal(focused.length, 2)
})
