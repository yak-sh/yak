// The corner of an app's pages, its badge and yaks.app's side-car: who is
// sent which, how they are woven, and that the corner draws beside the page
// rather than in it, off the app's own controls. Edit mode itself is
// edit-mode_test.ts.
import { aloneOf, cornerOf, seenBadge } from '@yaks/serving/page-corner'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { pageScript } from './page-script.ts'
import { readAsset } from './site-assets-probe.ts'
import { assets } from '../../packages/workerd/testing.ts'
import { FEEDBACK_PILL } from '@yaks/identity/skins'
import { chatPath } from '@yaks/platform/routes'

let ASSETS = assets(readAsset)
let script = async (name: string) =>
  (await ASSETS.fetch(new Request('https://assets.invalid/' + name))).text()
let code = await script('edit.js')
let badge = await script('badge.js')
let space = { slug: 'ada' } as Space
let app = { slug: 'cookbook' } as App
let CHAT = `https://yaks.app${chatPath('ada')}?app=cookbook`

test('the pencil releases for full editors and sends other editors’ changes for review', () => {
  let edit = (who: Who, of = app) => {
    let { edit, propose } = cornerOf(space, of, {}, who)
    return [edit, propose]
  }
  equal(edit({ person: 'p', role: 'owner' }), [CHAT, false])
  equal(edit({ person: 'p', role: 'editor' }), [CHAT, false])
  equal(edit({ person: 'p', role: 'editor', roles: ['ministry'] }), [
    CHAT,
    true,
  ])
  equal(edit({ person: 'p', role: 'editor', guest: true }), [CHAT, true])
  equal(edit({ person: 'p', role: 'viewer' }), [null, false])
  equal(edit({ person: 'p', role: 'editor', appToken: { readOnly: false } }), [
    null,
    false,
  ])
  equal(edit({ person: null, role: null }), [null, false])
  let installed = { ...app, installed: { sandboxed: true } } as unknown as App
  equal(edit({ person: 'p', role: 'owner' }, installed), [null, false])
})

test('the badge is for a visitor not signed in, but a preview says what it is to everyone', () => {
  let badge: { badge: string | null } = { badge: 'https://yaks.app/' }
  equal(seenBadge(badge, { person: null }), badge)
  equal(seenBadge(badge, { person: 'p' }), { badge: null })
  let preview = { badge: 'https://yaks.app/', preview: 'bakery.example' }
  equal(seenBadge(preview, { person: 'p' }), preview)
})

test('Site can share the view drawn for a stranger', () => {
  equal(aloneOf({ person: null }), 'stranger')
  equal(aloneOf({ person: 'p' }), null)
})

let woven = async (edit?: string, person?: string, propose = false) => {
  let { tags, hashes } = await pageScript(ASSETS, '/cookbook/', 1, {
    badge: 'https://yaks.app/',
    edit,
    person,
    propose,
  })
  let scripts = [...parseHTML(tags).document.querySelectorAll('script')]
  return { scripts, hashes }
}

test('the side-car is woven after the badge, saying where the chat is', async () => {
  let { scripts, hashes } = await woven(CHAT)
  let pencil = scripts.at(-1)!
  equal(pencil.textContent, code)
  equal(pencil.getAttribute('data-yak-edit'), CHAT)
  ok(!pencil.hasAttribute('data-yak-propose'))
  ok(!pencil.hasAttribute('data-yak-note'))
  ok(scripts.at(-2)!.hasAttribute('data-yak-badge'))
  equal(hashes.length, scripts.length)
  let reviewPencil = (await woven(CHAT, 'ada', true)).scripts.at(-1)!
  equal(reviewPencil.getAttribute('data-yak-edit'), CHAT)
  ok(reviewPencil.hasAttribute('data-yak-propose'))
})

test('only a signed-in reader gets the feedback pill', async () => {
  let { scripts } = await woven()
  ok(scripts.some((s) => s.hasAttribute('data-yak-badge')))
  ok(!scripts.some((s) => s.textContent == code))
  let visitor = (await woven(undefined, 'ada')).scripts.find((s) =>
    s.textContent == code
  )!
  equal(visitor.getAttribute('data-yak-sidecar'), FEEDBACK_PILL)
  equal(visitor.getAttribute('data-yak-at'), '/cookbook/')
  ok(!visitor.hasAttribute('data-yak-edit'))
})

let box = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom }) as DOMRect

let drawn = (
  {
    position = 'static',
    barBottom = 800,
    pageHeight = 1200,
    home = '',
    framed = '',
    beneath = undefined as unknown[] | undefined,
  } = {},
) => {
  let page =
    `<h2>Dues</h2><p>Paid in May.</p><footer><button>Save</button></footer>`
  let win = parseHTML(
    `<html><head><script data-yak-at="/cookbook/" data-yak-badge="https://yaks.app/"></script></head><body>${
      home ? `<div data-site-home ${home}>${page}</div>` : page
    }</body></html>`,
  )
  let doc = win.document
  Object.defineProperty(doc, 'currentScript', {
    value: doc.querySelector('script'),
  })
  Object.defineProperty(doc.documentElement, 'clientHeight', { value: 800 })
  Object.defineProperty(doc.documentElement, 'clientWidth', { value: 390 })
  Object.defineProperty(doc.documentElement, 'scrollHeight', {
    value: pageHeight,
  })
  Object.defineProperty(doc.documentElement, 'scrollWidth', { value: 390 })
  let bar = doc.querySelector('footer')!
  bar.getBoundingClientRect = () => box(0, 750, 390, barBottom)
  let control = doc.querySelector('button')!
  let at = box(300, 755, 390, 800)
  control.getClientRects = () => [at] as never
  control.getBoundingClientRect = () => at
  doc.elementsFromPoint = () => [doc.querySelector('yaks-corner')!]
  let stored = new Map<string, string>()
  let observed: ((changes: unknown[]) => void)[] = []
  let heard: Record<string, () => void> = {}
  let roots = new Map<Element, ShadowRoot>()
  let attach = win.HTMLElement.prototype.attachShadow
  let shadow = function (this: HTMLElement) {
    let root = attach.call(this, { mode: 'closed' })
    roots.set(this, root)
    if (this.localName == 'yaks-corner') {
      this.getBoundingClientRect = () =>
        this.getAttribute('at') == 'raised'
          ? box(280, 620, 382, 742)
          : this.getAttribute('at') == 'bl'
          ? box(8, 670, 110, 792)
          : box(280, 670, 382, 792)
    }
    return root
  }
  let world = {
    // The window it runs in: a frame of that name, or the top's.
    globalThis: framed ? { parent: {}, name: framed } : {},
    document: doc,
    setTimeout: () => 0,
    location: { href: 'https://ada.yaks.app/cookbook/' },
    sessionStorage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    },
    addEventListener: (type: string, run: () => void) => heard[type] = run,
    requestAnimationFrame: (run: () => void) => run(),
    MutationObserver: class {
      constructor(heard: (changes: unknown[]) => void) {
        observed.push(heard)
      }
      observe() {}
    },
    getComputedStyle: (el: Element) => ({
      visibility: 'visible',
      position: el == bar ? position : 'static',
      top: 'auto',
      right: 'auto',
      bottom: '0px',
      left: 'auto',
    }),
  }
  // What a framed page told the frame page around it (draft-frame.ts).
  if (beneath) {
    ;(doc.documentElement as unknown as Record<symbol, unknown>)[
      Symbol.for('yaks.corner.beneath')
    ] = beneath
  }
  // One copy of the badge's script running, as a release serves it.
  let run = () => {
    win.HTMLElement.prototype.attachShadow = shadow
    try {
      new Function(...Object.keys(world), badge)(...Object.values(world))
    } finally {
      win.HTMLElement.prototype.attachShadow = attach
    }
  }
  run()
  let host = doc.querySelector<HTMLElement>('yaks-corner')!
  // What the page's observer hears when `target`'s attribute `name` moved,
  // or, with none, its children.
  let changed = (target: Element, attributeName?: string) =>
    observed.forEach((heard) => heard([{ target, attributeName }]))
  // The page scrolled until its button stands at `to`.
  let scroll = (to: DOMRect) => {
    at = to
    heard.scroll()
  }
  return {
    doc,
    host,
    root: roots.get(host)!,
    roots,
    changed,
    run,
    scroll,
    pageChanged: (change: Partial<MutationRecord>) =>
      observed.at(-1)!([change]),
  }
}

test('it draws beside the body, where a page redrawing its body leaves it', () => {
  let { doc, host } = drawn()
  equal(host.parentNode, doc.documentElement)
  equal(host.getAttribute('at'), 'br')
  doc.body.innerHTML = '<p>Redrawn</p>'
  equal(doc.querySelector('yaks-corner'), host)
})

test('the corner is put away while another view stands over the page, and back when it goes', () => {
  equal(drawn({ home: 'inert' }).host.getAttribute('at'), 'hidden')
  let { doc, host, changed } = drawn({ home: 'data-shown' })
  equal(host.getAttribute('at'), 'br')
  let home = doc.querySelector('[data-site-home]')!
  home.setAttribute('inert', '')
  changed(home, 'inert')
  equal(host.getAttribute('at'), 'hidden')
  home.removeAttribute('inert')
  changed(home, 'inert')
  equal(host.getAttribute('at'), 'br')
})

test('the corner keeps away from yaks.app’s side-car on the page, in the turn it comes and goes', () => {
  let { doc, host, changed } = drawn()
  let swapped = (html: string) => {
    doc.body.innerHTML = html
    changed(doc.body)
    return host.getAttribute('at')
  }
  equal(swapped('<aside id="sidecar" class="Sidecar"></aside>'), 'hidden')
  equal(swapped('<p>Updates</p>'), 'br')
  equal(swapped('<div inert><aside id="sidecar"></aside></div>'), 'br')
  // An app's own use of the kit's Sidecar leaves the corner be.
  equal(swapped('<aside class="Sidecar"></aside>'), 'br')
})

test('a page yaks.app previews beside its own wears no corner, as the page has one', () => {
  equal(drawn({ framed: 'preview-live' }).host, null)
  equal(drawn({ framed: 'preview-draft' }).host, null)
  // Framed anywhere else, it stands in its corner.
  equal(drawn({ framed: 'embed' }).host.getAttribute('at'), 'br')
})

test('a corner holds one of each piece, however many releases run its script', () => {
  let { doc, root, run } = drawn()
  run()
  run()
  equal(doc.querySelectorAll('yaks-corner').length, 1)
  // A release drawn into the open page leaves it there (release-state.js).
  ok(doc.querySelector('yaks-corner')!.hasAttribute('data-yak-preserve'))
  equal(root.querySelectorAll('yaks-badge').length, 1)
})

test('the corner is unseen while a button of the page is under it, unless its pane is open', () => {
  let { host, root, scroll } = drawn()
  let aside = () => host.hasAttribute('aside')
  let seen = [aside()]
  scroll(box(300, 300, 390, 345))
  seen.push(aside())
  scroll(box(300, 700, 390, 745))
  seen.push(aside())
  root.firstElementChild!.setAttribute('data-open', '')
  scroll(box(300, 700, 390, 745))
  seen.push(aside())
  equal(seen, [true, false, true, false])
  equal(host.getAttribute('at'), 'br')
})

test('a newly shown button takes the corner out of its way before placement runs', () => {
  let { doc, host, scroll, pageChanged } = drawn()
  let aside = () => host.hasAttribute('aside')
  scroll(box(300, 300, 390, 345))
  let seen = [aside()]

  let card = doc.createElement('section')
  card.innerHTML = '<button>I’ll do it</button>'
  let accept = card.querySelector('button')!
  // The badge overlaps only the right edge of Accept.
  accept.getClientRects = () => [box(201, 755, 298, 800)] as never
  doc.body.append(card)
  pageChanged({
    type: 'childList',
    target: doc.body,
    addedNodes: [card] as never,
    removedNodes: [] as never,
  })
  seen.push(aside())

  card.hidden = true
  accept.getClientRects = () => [] as never
  pageChanged({ type: 'attributes', target: card })
  seen.push(aside())
  equal(seen, [false, true, false])
  equal(host.getAttribute('at'), 'br')
})

test('on a page with nothing to scroll, the corner stands clear of a button in its place', () => {
  let { host } = drawn({ pageHeight: 800 })
  equal(host.getAttribute('at'), 'raised')
  ok(!host.hasAttribute('aside'))
})

test('the corner stands above a pinned bottom bar', () => {
  let { doc, host, root } = drawn({ position: 'fixed' })
  equal(doc.querySelectorAll('yaks-corner').length, 1)
  equal(host.getAttribute('at'), 'raised')
  equal(host.style.getPropertyValue('--yaks-corner-rise'), '50px')
  equal(
    [...root.children].filter((el) => el.localName.startsWith('yaks-'))
      .map((el) => el.localName),
    ['yaks-badge'],
  )
})

test('the corner avoids a sticky bar only when it is at its inset', () => {
  let at = (barBottom: number) =>
    drawn({ position: 'sticky', barBottom })
      .host.getAttribute('at')
  equal(at(800), 'raised')
  equal(at(795), 'br')
})

test('the corner avoids absolute controls anchored inside a full-screen workspace', () => {
  let at = (pageHeight: number) =>
    drawn({ position: 'absolute', pageHeight })
      .host.getAttribute('at')
  equal(at(800), 'raised')
  equal(at(1200), 'br')
})

test('on a frame page, the corner keeps off the pinned controls its framed page tells, as off its own', () => {
  let at = (beneath: [DOMRect, DOMRect][]) =>
    drawn({ beneath: beneath.map(([rect, pin]) => ({ rect, pin })) })
      .host.getAttribute('at')
  equal([
    at([]),
    // A bar pinned along the bottom, its button in the corner's place.
    at([[box(300, 755, 380, 795), box(0, 750, 390, 800)]]),
    // A tall button standing in the corner's place, and in the raised one.
    at([[box(300, 600, 380, 780), box(300, 600, 380, 780)]]),
  ], ['br', 'raised', 'bl'])
})
