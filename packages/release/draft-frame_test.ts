import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { draftFrame } from './draft-frame.ts'
import { pageScript } from '@yaks/platform/page-script'

let mount = '/messages/~k3f9x2ab7q1z/'
let origin = 'https://locustgrove.yaks.app'

// The frame page's own script run against `document`, with the messages its
// window hears sent by `tell`, and the addresses it moved to.
let framed = () => {
  let html = draftFrame({
    title: 'Messages',
    src: mount + 'lists/1',
    mount,
    draft: 'd',
    tags: '',
  })
  let { document } = parseHTML(html)
  let frame = document.querySelector('iframe')!
  let child = {}
  Object.defineProperty(frame, 'contentWindow', { value: child })
  let win = new EventTarget()
  let location = { href: origin + mount + 'lists/1', origin }
  let moved: string[] = []
  let history = {
    state: null,
    replaceState: (_: unknown, __: string, to: string) => {
      moved.push(to)
      location.href = to
    },
  }
  let follow = document.querySelector('script')!.textContent!
  new Function(
    'document',
    'addEventListener',
    'dispatchEvent',
    'history',
    'location',
    follow,
  )(
    document,
    win.addEventListener.bind(win),
    win.dispatchEvent.bind(win),
    history,
    location,
  )
  let tell = (data: unknown, source: unknown = child) => {
    let event = new MessageEvent('message', { data, origin: 'null' })
    Object.defineProperty(event, 'source', { value: source })
    win.dispatchEvent(event)
  }
  return { document, tell, moved, win }
}

test("the frame page takes the draft's address and title as the draft moves, and nothing else's", () => {
  let { document, tell, moved } = framed()
  equal(document.documentElement.dataset.yakDraft, 'd')
  tell({
    'yak-location': origin + mount + 'lists/2?sort=new',
    'yak-title': 'Lists',
  })
  tell({ 'yak-location': origin + '/messages/lists/3' })
  tell({ 'yak-location': 'https://elsewhere.test' + mount })
  tell({ 'yak-location': origin + mount + 'lists/4' }, {})
  tell({ 'yak-title': '  ' })
  equal(moved, [origin + mount + 'lists/2?sort=new'])
  equal(document.title, 'Lists')
})

let assets = {
  fetch: (req: Request) =>
    Promise.resolve(new Response(`void '${new URL(req.url).pathname}'`)),
}

test("a frame page wears the reporter and the app's side-car, its chat the app's, and no pencil", async () => {
  let { tags } = await pageScript(assets, '/messages/', 3, {
    badge: null,
    frame: true,
    chat: 'https://yaks.app/locustgrove/operator?app=messages',
    person: 'p',
  }, (e) => {
    throw e
  })
  let scripts = [...parseHTML(tags).document.querySelectorAll('script')]
  equal(scripts.map((s) => s.textContent), [
    "void '/report.js'",
    "void '/edit.js'",
  ])
  let corner = scripts[1]
  equal(
    corner.dataset.yakChat,
    'https://yaks.app/locustgrove/operator?app=messages',
  )
  equal(corner.dataset.yakEdit, undefined)
})

test('the frame page keeps where the draft says its controls stand, for its corner', () => {
  let { document, tell, win } = framed()
  let woke = 0
  win.addEventListener('yaks-corner-beneath', () => woke++)
  let box = { left: 300, top: 700, right: 380, bottom: 780 }
  tell({
    'yak-beneath': [
      { rect: box, pin: box },
      { rect: { left: 'x' }, pin: box },
      null,
    ],
  })
  tell({ 'yak-beneath': [{ rect: box, pin: box }] }, {})
  equal(
    (document.documentElement as unknown as Record<symbol, unknown>)[
      Symbol.for('yaks.corner.beneath')
    ],
    [{ rect: box, pin: box }],
  )
  equal(woke, 1)
})
