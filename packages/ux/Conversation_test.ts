/** A conversation follows its newest line until its reader scrolls up, and
 * draws the lines it is given, older ones when asked: on a linkedom page
 * whose pane scrolls as a browser's does, clamped to its content. */
import { equal, test, tick, typist } from '@yaks/testing'
import { client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { desk, merge } from '@yaks/draft'
import { type Drafts, heldDrafts } from './host.ts'
import { createElement as h } from 'react'
import { hydrate, render } from '@yaks/react/draw'
import { act, actNow } from '@yaks/react/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import {
  Conversation,
  conversationAt,
  type ConversationProps,
  conversed,
  conversingOf,
  Disclosure,
  DisclosureMark,
  drawnAt,
  Fold,
  type Line,
  seen,
  shown,
  stopped,
  TAKE,
  useFold,
  VIEWPORT,
} from './Conversation.ts'
import { docs } from './vocab.ts'
import { screenTarget } from './screen.ts'
import { DrawnAt } from '@yaks/ui/Time'

let lines = (n: number, from = 0): Line[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `l${from + i}`,
    node: h('p', {}, `line ${from + i}`),
  }))

// A page with its pane, the conversation in it held in a page graph; `grow`
// is the browser telling it its content changed size, and `swell` a line
// growing (a picture in it loading). It is a phone's,
// 844px tall, its pane the frame's height but for its bar and box (44px),
// the frame as tall as the page holds it (`VIEWPORT`) or else the window;
// `keyboard` opens one that many px tall the way iOS Safari does, the page
// panned up under it, `quiet` without telling the visual viewport, as iOS
// at times does not. `type` and `leave` move into its field and out, and
// `lift` lifts a finger. `scroll` is the reader scrolling, a wheel turned
// first; `jolt` the browser moving the pane by itself, as it clamps it to
// content that shrank. Below the lines stand `below` px of other things, and
// the owner `bring`s the lines it holds once asked for `take` of them, and
// says whether it holds more.
let page = (
  hash = '',
  given = lines(3),
  reduced = false,
  news?: (line: Line) => boolean,
  { below = 2700, bring, display, lag = false, fitViewport }: {
    fitViewport?: boolean
    below?: number
    bring?: (take: number) => { lines: Line[]; more: boolean }
    display?: ConversationProps['display']
    // its owner's graph lands what it is told after drawing again (`land`)
    lag?: boolean
  } = {},
) => {
  let { document, window, Event } = parseHTML(
    '<html><body><main id="pane"><div id="talk"></div></main>' +
      '<textarea id="field"></textarea>' +
      '<nav id="menu"></nav></body></html>',
  )
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let grew: (() => void)[] = []
  let frames = new Map<number, FrameRequestCallback>(), next = 0
  let resized = () => {
    for (let f of grew) f()
    let due = [...frames.values()]
    frames.clear()
    for (let f of due) f(clock)
  }
  // The page's window is its own: what is set on linkedom's is set on
  // globalThis, for every file after this one.
  let visible = 844, panned = 0, pageY = 0, clock = 0
  let view = Object.defineProperties(new EventTarget(), {
    height: { get: () => visible },
    offsetTop: { get: () => panned },
    scale: { value: 1 },
  })
  let win = Object.assign(new EventTarget(), {
    location: { hash },
    performance: { now: () => clock },
    matchMedia: () => ({ matches: !reduced }),
    visualViewport: view,
    innerHeight: 844,
    get scrollY() {
      return pageY
    },
    scrollTo: (_x: number, y: number) => void (pageY = panned = y),
    requestAnimationFrame: (
      fn: FrameRequestCallback,
    ) => (frames.set(++next, fn), next),
    cancelAnimationFrame: (id: number) => frames.delete(id),
    ResizeObserver: class {
      constructor(fn: () => void) {
        grew.push(fn)
      }
      observe() {}
      disconnect() {}
    },
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  let field = document.getElementById('field')!
  let focused: Element | null = null
  Object.defineProperty(document, 'activeElement', {
    get: () => focused ?? document.body,
  })
  let focus = (to: Element | null) => {
    // Leaving is heard while what is left still has focus.
    focused?.dispatchEvent(new Event('focusout', { bubbles: true }))
    focused = to
    if (to) to.dispatchEvent(new Event('focusin', { bubbles: true }))
  }
  let pane = document.getElementById('pane') as HTMLElement
  // Each line is 100px high but those swollen or hidden, laid one under the
  // other, and what grows below them adds to it.
  let rows = () => [...pane.querySelectorAll('.Transcript_Lines > [id^=row-]')]
  let swollen = new Map<string, number>()
  let tall = (row: Element) =>
    row.hasAttribute('data-folded') ? 0 : 100 + (swollen.get(row.id) ?? 0)
  let motion: ScrollBehavior[] = []
  let grown = below, y = 0
  let height = () => grown + rows().reduce((n, row) => n + tall(row), 0)
  let frame = () =>
    parseFloat(document.documentElement.style.getPropertyValue(VIEWPORT)) ||
    844
  let shown = () => frame() - 44
  Object.defineProperties(pane, {
    clientTop: { value: 0 },
    clientHeight: { get: shown },
    scrollHeight: { get: height },
    // Clamped to its content, as a browser's is when it shrinks.
    scrollTop: {
      get: () => y = Math.max(0, Math.min(y, height() - shown())),
      set: (v: number) => y = Math.max(0, Math.min(v, height() - shown())),
    },
  })
  // Where a line is drawn, from the top of the pane, which is the page's.
  let top = (id: string) => {
    let above = 0
    for (let row of rows()) {
      if (row.id == id) return above - y
      above += tall(row)
    }
  }
  pane.scrollTo = (options) => {
    if (typeof options != 'object') return
    motion.push(options.behavior!)
    pane.scrollTop = options.top!
  }
  let element = (window as unknown as { HTMLElement: typeof HTMLElement })
    .HTMLElement.prototype
  let into = Object.getOwnPropertyDescriptor(element, 'scrollIntoView')
  let rect = Object.getOwnPropertyDescriptor(element, 'getBoundingClientRect')
  element.scrollIntoView = () => void (pane.scrollTop = 1000)
  element.getBoundingClientRect = function (this: Element) {
    let at = top(this.id) ?? 0
    let high = rows().includes(this) ? tall(this) : 0
    return { top: at, height: high, bottom: at + high } as DOMRect
  }
  let front = client(loadVocab(docs), [], { vault: false, wireVault: false })
  let at = conversationAt('page', 'session')
  let root = document.getElementById('talk')!
  let status: string | null = null
  let more = false
  if (bring) ({ lines: given, more } = bring(0))
  let landing: Bundle[] = []
  let draw = (next: Line[] = given, now = status) => {
    given = next
    status = now
    render(
      h(Conversation, {
        e: front.ent(at) ?? { entity: { eid: at } },
        onChange: (b: Bundle) => {
          if (lag) return void (landing.push(b), draw())
          front.mutate([b])
          let take = conversingOf(front.ent(at)).take
          if (bring && take) ({ lines: given, more } = bring(take))
          draw()
        },
        lines: given,
        more,
        now,
        pane: () => pane,
        fitViewport,
        news,
        display,
      }),
      root,
    )
  }
  draw()
  return {
    root,
    pane,
    motion,
    state: () => ({ away: false, ...conversingOf(front.ent(at)) }),
    // its owner's Newest
    back: () => {
      front.mutate([conversed(front.ent(at) ?? { entity: { eid: at } }, {
        away: false,
      })])
      draw()
    },
    draw,
    land: () => (front.mutate(landing.splice(0)), draw()),
    scroll: (to: number) => {
      clock += 1000
      pane.dispatchEvent(new Event('wheel'))
      pane.scrollTop = to
      pane.dispatchEvent(new Event('scroll'))
    },
    jolt: (to: number) => {
      clock += 1000
      pane.scrollTop = to
      pane.dispatchEvent(new Event('scroll'))
    },
    press: (at: Element) =>
      actNow(() => at.dispatchEvent(new Event('click', { bubbles: true }))),
    grow: (by: number) => (grown += by, resized()),
    swell: (id: string, by: number) => (
      swollen.set(`row-${id}`, by), resized()
    ),
    top: (id: string) => top(`row-${id}`),
    newest: () => pane.scrollTop == height() - shown(),
    keyboard: (px: number, quiet = false) => {
      visible = 844 - px
      pageY = panned = px
      if (quiet) return
      view.dispatchEvent(new globalThis.Event('scroll'))
      view.dispatchEvent(new globalThis.Event('resize'))
      resized()
    },
    type: () => focus(field),
    leave: () => focus(null),
    lift: () => document.dispatchEvent(new Event('touchend')),
    frame,
    pageY: () => pageY,
    rows: () => rows().map((r) => r.id),
    jump: () => root.querySelector('.Transcript_Newest')?.textContent ?? null,
    [Symbol.dispose]: () => {
      render(null, root)
      front.close()
      if (prior) Object.defineProperty(globalThis, 'document', prior)
      else Reflect.deleteProperty(globalThis, 'document')
      if (into) Object.defineProperty(element, 'scrollIntoView', into)
      else Reflect.deleteProperty(element, 'scrollIntoView')
      if (rect) Object.defineProperty(element, 'getBoundingClientRect', rect)
      else Reflect.deleteProperty(element, 'getBoundingClientRect')
    },
  }
}

test('it draws the last lines it takes and counts the earlier ones', () => {
  let some = lines(5)
  equal(shown(some, 2).lines.map((l) => l.id), ['l3', 'l4'])
  equal(shown(some, 2, 7).hidden, 10)
  equal(shown(some).hidden, 0)
})

test('it is marked empty only while it shows no line, no earlier ones and nothing going on', () => {
  let empty = (props: Partial<ConversationProps>) =>
    renderToString(
      h(Conversation, {
        e: { entity: { eid: 'c' } },
        onChange: () => {},
        lines: [],
        ...props,
      }),
    ).includes('data-empty')
  equal(
    [
      {},
      { lines: lines(1) },
      { earlier: 3 },
      { more: true },
      { now: 'Thinking…' },
      { lines: [{ ...lines(1)[0], transient: true }] },
    ].map(empty),
    [true, false, false, false, false, false],
  )
})

test('it stays at the newest as lines arrive, until the reader scrolls up', () => {
  using p = page()
  equal([p.newest(), p.state().away], [true, false])
  p.grow(400)
  p.draw(lines(4))
  equal(p.newest(), true)
  p.scroll(900)
  equal(p.state().away, true)
  p.grow(600)
  p.draw(lines(5))
  equal(p.pane.scrollTop, 900)
  p.scroll(p.pane.scrollHeight)
  equal(p.state().away, false)
  p.grow(300)
  equal(p.newest(), true)
})

test('a reader scrolled up stays there as lines arrive before their owner holds that they left', () => {
  using p = page('', lines(3), false, undefined, { lag: true })
  p.scroll(900)
  p.grow(600)
  p.draw(lines(5))
  equal(p.pane.scrollTop, 900)
  p.land()
  equal([p.pane.scrollTop, p.state().away], [900, true])
  p.scroll(p.pane.scrollHeight)
  p.land()
  p.grow(300)
  p.draw(lines(6))
  equal([p.newest(), p.state().away], [true, false])
})

test('a line drawn as the server drew it, then from its entries, keeps its row', () => {
  using p = page()
  let [first, ...rest] = lines(3)
  p.draw([{ id: first.id, html: '<p>line 0</p>' }, ...rest])
  let row = p.root.querySelector(`#row-${first.id}`)
  let doc = p.root.ownerDocument as unknown as Document
  equal(screenTarget(doc, first.id) === row, true)
  p.draw([first, ...rest])
  equal(
    [p.root.querySelector(`#row-${first.id}`) == row, row?.textContent],
    [true, 'line 0'],
  )
})

test('standing hidden, it leaves the pane it shares as another view has it', () => {
  using p = page()
  p.root.toggleAttribute('hidden', true)
  p.scroll(300)
  equal(p.state().away, false, 'another view scrolled, not its reader')
  p.grow(400)
  p.draw(lines(6))
  equal(p.pane.scrollTop, 300)
  p.root.toggleAttribute('hidden', false)
  p.grow(100)
  equal(p.newest(), true, 'shown again, it is at its newest')
})

test('a reader scrolled up stays on the line they read as lines above it grow or go', () => {
  using p = page('', lines(20))
  p.scroll(950)
  equal([p.top('l9'), p.state().away], [-50, true])
  p.swell('l3', 250)
  equal([p.pane.scrollTop, p.top('l9')], [1200, -50])
  p.draw(lines(20).filter((l) => l.id != 'l2' && l.id != 'l9'))
  equal([p.top('l10'), p.state().away], [0, true])
  p.draw([...lines(3, 40), ...lines(20)])
  equal(p.top('l10'), 0)
})

test('activity updates leave scroll alone and a settled message slides in once', () => {
  using p = page()
  p.motion.length = 0
  let permanent = lines(3)
  let step = { ...lines(1, 3)[0], transient: true }
  let slot = p.root.querySelector('.Transcript_Activity')
  p.draw([...permanent, step], 'Reading…')
  p.draw(
    [...permanent, { ...step, node: 'A long update'.repeat(20) }],
    'Thinking…',
  )
  p.grow(0)
  equal(p.root.querySelector('.Transcript_Activity'), slot)
  equal(p.rows(), ['row-l0', 'row-l1', 'row-l2'])
  equal(p.motion, [])
  p.draw(lines(4), null)
  p.grow(0)
  equal(p.motion, ['smooth'])
  equal(p.newest(), true)
})

test('readers keep their rows and get a new message pill beyond the history window', () => {
  using p = page('', lines(TAKE))
  p.scroll(p.pane.scrollTop - 60)
  let y = p.pane.scrollTop
  let first = p.root.querySelector('#row-l0')
  let jump = () => p.root.querySelector('.Transcript_Newest')!
  equal(jump().textContent, 'Newest')
  p.draw([...lines(TAKE), { ...lines(1, TAKE)[0], transient: true }])
  equal(jump().textContent, 'Newest')
  p.draw(lines(TAKE + 1))
  equal(p.pane.scrollTop, y)
  equal(p.root.querySelector('#row-l0') === first, true)
  equal(jump().textContent, 'New message')
  p.press(jump())
  equal([p.newest(), jump()], [true, null])
})

test('only the lines its owner counts as news say a new message to a reader scrolled up', () => {
  let step = (id: string) => ({ id, node: h('p', {}, 'Read a file') })
  using p = page('', lines(TAKE), false, (l) => !l.id.startsWith('step'))
  p.scroll(p.pane.scrollTop - 60)
  let jump = () => p.root.querySelector('.Transcript_Newest')!
  p.draw([...lines(TAKE), step('step1'), step('step2')])
  equal(jump().textContent, 'Newest')
  p.draw([...lines(TAKE), step('step1'), step('step2'), ...lines(1, TAKE)])
  equal(jump().textContent, 'New message')
})

test('messages follow instantly when the reader prefers reduced motion', () => {
  using p = page('', lines(3), true)
  p.motion.length = 0
  p.draw(lines(4))
  equal(p.motion, ['instant'])
})

test('the page is held to what a person sees while a keyboard covers part of it as they type, at its own scale, and back at its top unless pinched', () => {
  equal(seen({ height: 508, scale: 1, offsetTop: 336 }, 0, true, 844), {
    height: 508,
    top: true,
  })
  equal(seen({ height: 844, scale: 1, offsetTop: 0 }, 0, true, 844), {
    top: false,
  })
  equal(seen({ height: 254, scale: 2, offsetTop: 120 }, 120, true, 844), {
    height: 508,
    top: false,
  })
  equal(seen({ height: 422, scale: 2, offsetTop: 0 }, 0, true, 844), {
    top: false,
  })
  equal(seen({ height: 508, scale: 1, offsetTop: 336 }, 0, false, 844), {
    top: true,
  })
})

test('a floating conversation leaves the surrounding page where its reader scrolled', () => {
  using p = page('', lines(3), false, undefined, { fitViewport: false })
  p.type()
  p.keyboard(300)
  equal([p.pageY(), p.frame()], [300, 844])
})

test('a keyboard opening shortens its pane at the newest, and the page stays at its top', () => {
  using p = page()
  p.draw(lines(20))
  equal([p.frame(), p.newest()], [844, true])
  p.type()
  p.keyboard(336)
  equal([p.frame(), p.pane.clientHeight, p.pageY()], [508, 464, 0])
  equal([p.newest(), p.state().away], [true, false])
  p.keyboard(0)
  equal([p.frame(), p.newest()], [844, true])
})

test('a reader scrolled up stays where they were as the keyboard opens', () => {
  using p = page()
  p.draw(lines(20))
  p.scroll(900)
  p.type()
  p.keyboard(336)
  equal([p.pane.scrollTop, p.state().away, p.pageY()], [900, true, 0])
})

test('the page is whole again once its field is left, though the visual viewport never says the keyboard closed', () => {
  using p = page()
  p.type()
  p.keyboard(336)
  equal(p.frame(), 508)
  p.keyboard(0, true)
  p.leave()
  equal(p.frame(), 844)
})

test('a swipe while typing ends with the page whole once the keyboard has closed, though the visual viewport never said so', () => {
  using p = page()
  p.type()
  p.keyboard(336)
  p.lift()
  equal(p.frame(), 508, 'the keyboard is still up')
  p.keyboard(0, true)
  p.lift()
  equal(p.frame(), 844)
})

test('a field typed in with no keyboard over the window holds no height, so leaving it restyles nothing', () => {
  using p = page()
  p.type()
  equal(document.documentElement.style.getPropertyValue(VIEWPORT), '')
  p.leave()
  equal(p.frame(), 844)
})

test('the visual viewport changing while no field is typed in holds no height', () => {
  using p = page()
  p.keyboard(336)
  equal([p.frame(), p.pageY()], [844, 0])
})

test('told it is back at the newest, it goes there', () => {
  using p = page()
  p.scroll(500)
  p.grow(500)
  equal(p.pane.scrollTop, 500)
  p.back()
  equal([p.newest(), p.state().away], [true, false])
})

test('scrolling under a layer over it is not the reader', () => {
  using p = page('#menu')
  p.scroll(0)
  equal(p.state().away, false)
})

test('an address naming a line opens at it, away from the newest', () => {
  using p = page('#row-l1')
  equal(p.state().away, true)
  equal(p.root.querySelector('[data-yak-highlight]')?.id, 'row-l1')
})

test('a repeated quote jump holds the original through subsequent layout changes', () => {
  let rows = lines(3)
  rows[2].replyTo = { id: 'l1', sender: 'You', text: 'line 1' }
  using p = page('#row-l1', rows)
  p.back()
  equal(p.newest(), true)
  p.press(p.root.querySelector('.Transcript_Quote')!)
  p.grow(300)
  equal([p.state().away, p.pane.scrollTop], [true, 1000])
})

test('it draws the last TAKE lines, and earlier ones above as the reader comes within a screen of the oldest, where they are', async () => {
  using p = page('', lines(TAKE + 5))
  p.scroll(2000)
  await tick()
  equal([p.rows().length, p.jump()], [TAKE, 'Newest'])
  p.scroll(430)
  equal(p.top('l9'), -30)
  await tick()
  equal(p.rows().length, TAKE + 5)
  equal(p.rows()[0], 'row-l0')
  equal(p.state(), { away: true, take: 2 * TAKE })
  equal(p.top('l9'), -30)
})

test('too few lines to fill the pane, it brings earlier ones from its owner without a scroll, and stays at the newest', async () => {
  let held = lines(30)
  let bring = (take: number) => ({
    lines: held.slice(-Math.max(2, take)),
    more: take < held.length,
  })
  using p = page('', [], false, undefined, { below: 0, bring })
  await tick()
  await tick()
  equal(p.rows().length, 30)
  equal([p.newest(), p.state().away, p.jump()], [true, false, null])
})

test('earlier lines that fold into one already drawn are passed in a few asks, each twice the last', async () => {
  let asked: number[] = []
  let bring = (take: number) => {
    if (take) asked.push(take)
    let of = Array.from({ length: Math.min(take || 2, 500) }, (_, i) => `e${i}`)
    return {
      lines: [{ id: 'run', of, node: h('p', {}, `${of.length} steps`) }],
      more: take < 500,
    }
  }
  using _ = page('', [], false, undefined, { below: 0, bring })
  for (let i = 0; i < 8; i++) await tick()
  equal(asked, [80, 160, 320, 640])
})

test('earlier lines that would stand hidden in a closed fold are not brought to fill the pane', async () => {
  let held = lines(300)
  let bring = (take: number) => ({
    lines: held.slice(-Math.max(2, take)),
    more: take < held.length,
  })
  // Only the newest two show, as lines about an app beside the others.
  let display: ConversationProps['display'] = (shown, row) =>
    shown.map((line, i) =>
      row(line, undefined, { hidden: i < shown.length - 2 })
    )
  using p = page('', [], false, undefined, { below: 0, bring, display })
  for (let i = 0; i < 8; i++) await tick()
  equal([p.rows().length, p.state().take], [2 * TAKE, 2 * TAKE])
})

test('the browser moving the pane by itself is not the reader: one at the newest stays there, one scrolled up stays on their line', () => {
  using p = page('', lines(20))
  p.jolt(p.pane.scrollTop - 300)
  equal([p.newest(), p.state().away, p.jump()], [true, false, null])
  p.scroll(950)
  p.jolt(0)
  equal([p.top('l9'), p.state().away], [-50, true])
})

test('Newest shows only while there is something below: lines that shrink to fit the pane follow again', () => {
  using p = page('', lines(20), false, undefined, { below: 0 })
  p.scroll(500)
  equal([p.state().away, p.jump()], [true, 'Newest'])
  p.draw(lines(5))
  equal([p.state().away, p.jump()], [false, null])
})

test('it has no button for earlier lines', () => {
  using p = page('', lines(TAKE + 5))
  equal(
    [...p.root.querySelectorAll('button')].map((b) => b.textContent),
    [],
  )
})

// A line's words with a mark beside them opening the fold under them, which
// holds a fold of its own, as a call's turn is drawn.
let Marked = ({ said }: { said: string }) => {
  let fold = useFold()
  return h(
    'div',
    {},
    h(DisclosureMark, fold, '☎'),
    h(
      Disclosure,
      { ...fold, summary: said },
      h(Fold, { summary: 'inner' }, 'x'),
    ),
  )
}

// A conversation drawn by a server and mounted over on a page whose graph
// holds its state. Its line `a` has two folds, the second inside the first,
// and a mark opening the first;
// `draw` draws it again saying `said`, or as the server drew it (`null`),
// then `more` lines after it, as its owner draws it again on each change.
let served = () => {
  let held = new Map<string, Bundle>()
  let line = (said: string | null): Line =>
    said == null
      ? { id: 'a', html: kept }
      : { id: 'a', node: h(Marked, { said }) }
  let last: [string | null, number] = ['Reading…', 0]
  let props = (said: string | null, more: number) => ({
    e: { entity: { eid: conversationAt('page', 's') } },
    onChange: (b: Bundle) => (held.set(b.entity.eid, b), draw(...last)),
    state: (eid: string) => held.get(eid),
    lines: [line(said), ...lines(more)],
  })
  let kept = ''
  let html = renderToString(h(Conversation, props('Reading…', 0)))
  let { document, Event } = parseHTML(
    `<html><body><main>${html}</main></body></html>`,
  )
  let main = document.querySelector('main')!
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  kept = main.querySelector('#row-a')!.innerHTML
  let draw = (said: string | null, more = 0) => (
    last = [said, more], render(h(Conversation, props(said, more)), main)
  )
  hydrate(h(Conversation, props(null, 0)), main)
  return {
    main,
    html,
    draw,
    folds: () =>
      [...main.querySelectorAll('details')].map((d) => d.hasAttribute('open')),
    // as a browser opens a details by itself and tells it, seen on its way
    // down to the fold
    toggle: (at: number) => {
      let fold = main.querySelectorAll('details')[at]
      fold.toggleAttribute('open')
      fold.dispatchEvent(new Event('toggle', { bubbles: true }))
    },
    press: (at: number) =>
      actNow(() =>
        (main.querySelectorAll('summary')[at] as HTMLElement).click()
      ),
    mark: () => main.querySelector('[data-disclosure-mark]')!,
    [Symbol.dispose]: () => {
      render(null, main)
      if (prior) Object.defineProperty(globalThis, 'document', prior)
      else Reflect.deleteProperty(globalThis, 'document')
    },
  }
}

test('it mounts over the page a server drew, whose folds are closed details that open with no script', () => {
  using p = served()
  // but for the moment it says it was drawn about, the page's own from then
  let unstamped = (html: string) => html.replace(/ data-drawn-at="\d+"/, '')
  equal(unstamped(p.main.innerHTML), unstamped(p.html))
  equal(p.folds(), [false, false])
  equal(p.main.querySelectorAll('details .More_Body').length, 2)
})

test('a fold opened on the line the server drew stays open as its line is drawn again in other words', () => {
  using p = served()
  p.toggle(1)
  p.draw('Read', 1)
  equal(p.main.querySelector('summary')!.textContent, 'Read')
  equal(p.folds(), [false, true])
  p.draw(null, 1)
  equal(p.folds(), [false, true], 'and as the server drew it')
})

test("a fold pressed on the server's line opens and closes as the page holds it, through every drawing between", () => {
  using p = served()
  for (let open of [true, false, true, false]) {
    p.press(1)
    p.draw(null, 1)
    equal(p.folds(), [false, open])
  }
})

test('a fold pressed open stays open as its line is drawn again, and closes when pressed', () => {
  using p = served()
  p.draw('Reading…')
  p.press(0)
  equal(p.folds(), [true, false])
  p.draw('Read', 2)
  equal(p.folds(), [true, false])
  p.press(0)
  equal(p.folds(), [false, false])
})

test("a mark opens and closes its fold, on the server's line as on one drawn again", () => {
  using p = served()
  let pressed = () => actNow(() => (p.mark() as HTMLElement).click())
  pressed()
  equal(p.folds(), [true, false])
  equal(p.mark().getAttribute('aria-expanded'), 'true')
  p.draw('Read')
  equal(p.folds(), [true, false])
  pressed()
  equal(p.folds(), [false, false])
  equal(p.mark().getAttribute('aria-expanded'), 'false')
})

test('it hydrates over a server drawing from an earlier minute with its ages and dividers, then says them as of now', async () => {
  // Drawn when its lines were 50 and 5 minutes old, two runs of an age;
  // hydrated days later, when both are 3 days old, one run.
  let drew = Date.now() - 3 * 86_400_000
  let props = {
    e: { entity: { eid: conversationAt('page', 's') } },
    onChange: () => {},
    lines: [50, 5].map((ago, i) => ({
      id: `l${i}`,
      at: new Date(drew - ago * 60_000).toISOString(),
      node: h('p', {}, `line ${i}`),
    })),
  }
  let html = renderToString(
    h(DrawnAt.Provider, { value: drew }, h(Conversation, props)),
  )
  let { document } = parseHTML(`<html><body><main>${html}</main></body></html>`)
  let main = document.querySelector('main')!
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let failed: string[] = []
  let failing = (e: ErrorEvent) => (e.preventDefault(), failed.push(e.message))
  addEventListener('error', failing)
  let dividers = () =>
    [...main.querySelectorAll('.Transcript_Divider')].map((d) => d.textContent)
  try {
    equal(drawnAt(main), drew)
    equal(dividers(), ['50 minutes ago', '5 minutes ago'])
    await act(() =>
      hydrate(
        h(DrawnAt.Provider, { value: drawnAt(main) }, h(Conversation, props)),
        main,
      )
    )
    equal(failed, [])
    equal(dividers(), ['3 days ago'])
  } finally {
    removeEventListener('error', failing)
    render(null, main)
    if (prior) Object.defineProperty(globalThis, 'document', prior)
    else Reflect.deleteProperty(globalThis, 'document')
  }
})

// A box on a linkedom page, its words kept in drafts held in memory, and
// what it emits kept.
let boxed = (given?: Drafts) => {
  let { document, Event } = parseHTML(
    '<html><body><div id="box"></div></body></html>',
  )
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let drafts = given ?? heldDrafts()
  let sent: Bundle[] = [], stops: Bundle[] = []
  let root = document.getElementById('box')!
  let draw = (more: Record<string, unknown> = {}) =>
    actNow(() =>
      render(
        h(Conversation.Box, {
          place: 'talk',
          drafts,
          session: 's1',
          words: (body) => ({ entity: { eid: 'said' }, content: { body } }),
          onSend: (b) => void sent.push(b),
          onStop: (b) => void stops.push(b),
          name: 'say',
          ...more,
        }),
        root,
      )
    )
  draw()
  let field = () => root.querySelector('textarea') as HTMLTextAreaElement
  return {
    drafts,
    sent,
    stops,
    draw,
    field,
    root,
    // typed, and the box drawn again, as a browser does before the next key
    type: (text: string) =>
      actNow(() => {
        field().value = text
        field().dispatchEvent(new Event('input', { bubbles: true }))
      }),
    key: (key: string, shiftKey = false) =>
      actNow(() =>
        field().dispatchEvent(
          Object.assign(
            new Event('keydown', { bubbles: true, cancelable: true }),
            {
              key,
              shiftKey,
            },
          ),
        )
      ),
    [Symbol.dispose]: () => {
      render(null, root)
      if (prior) Object.defineProperty(globalThis, 'document', prior)
      else Reflect.deleteProperty(globalThis, 'document')
    },
  }
}

test('words typed in the box are its draft, and Enter sends them, the draft kept until it is spent', () => {
  using b = boxed()
  b.type('Find the recipe')
  equal(b.drafts.text('talk'), 'Find the recipe')
  b.key('Enter', true)
  equal(b.sent, [])
  b.key('Enter')
  equal(b.sent, [{
    entity: { eid: 'said' },
    content: { body: 'Find the recipe' },
  }])
  equal(b.field().value, 'Find the recipe')
  b.drafts.spend('talk')
  b.draw()
  equal(b.field().value, '')
})

test('a box with nothing written sends nothing, unless it holds files', () => {
  using b = boxed()
  b.key('Enter')
  b.type(' \n')
  b.key('Enter')
  equal(b.sent, [])
  b.type('')
  b.draw({ onFiles: () => {}, attached: false })
  b.key('Enter')
  equal(b.sent, [])
  let blank = { entity: { eid: 'said' }, content: { body: '' } }
  b.draw({ attached: true })
  b.key('Enter')
  equal(b.sent, [blank])
  // its owner takes files and has not said whether it holds any
  b.draw({ onFiles: () => {} })
  b.key('Enter')
  equal(b.sent, [blank, blank])
})

test('a draft typed elsewhere shows in the box', () => {
  using b = boxed()
  b.drafts.type('talk', 'From the phone')
  b.draw()
  equal(b.field().value, 'From the phone')
})

test('a box sending waits, and Stop says so on its conversation', () => {
  using b = boxed()
  b.draw({ sending: true, busy: true, said: 'Sending…' })
  b.key('Enter')
  equal(b.sent, [])
  equal(b.root.querySelector('.Composer')!.hasAttribute('data-busy'), true)
  equal(b.root.querySelector('.Composer_Status')!.textContent, 'Sending…')
  ;(b.root.querySelector('.Composer_Stop') as HTMLElement).click()
  equal(b.stops, [{ entity: { eid: 's1' }, Stop: {} }])
  equal(stopped('s1'), b.stops[0])
})

// An event on the field as a browser sends a person's paste or drop, and
// whether the box took it as its own.
let on = async (b: ReturnType<typeof boxed>, type: string, extra: object) => {
  let { Event } = b.root.ownerDocument.defaultView!
  let e = new Event(type, { bubbles: true, cancelable: true })
  await act(() => void b.field().dispatchEvent(Object.assign(e, extra)))
  return e.defaultPrevented
}
let carrying = (...names: string[]) => ({
  dataTransfer: {
    types: ['Files'],
    files: names.map((n) => new File(['x'], n)),
    dropEffect: '',
  },
})

test('given onFiles, a box takes files pasted or dropped on it, lit while they are held over it', async () => {
  using b = boxed()
  let taken: string[][] = []
  b.draw({ onFiles: (fs: File[]) => void taken.push(fs.map((f) => f.name)) })
  let lit = () =>
    b.root.querySelector('.Composer')!.classList.contains('Drop-over')
  let pasted = (...files: File[]) => ({ clipboardData: { files } })
  equal(await on(b, 'paste', pasted()), false)
  equal(await on(b, 'paste', pasted(new File(['x'], 'shot.png'))), true)
  equal([await on(b, 'dragover', carrying()), lit()], [true, true])
  equal([await on(b, 'drop', carrying('a.pdf', 'b.txt')), lit()], [true, false])
  equal(taken, [['shot.png'], ['a.pdf', 'b.txt']])
})

test('without onFiles, a box leaves files to the page', async () => {
  using b = boxed()
  equal(await on(b, 'drop', carrying('a.pdf')), false)
})

// A store as the draft plugin keeps one: each write merged over what it holds
// by the text it was typed over, its answer kept until it `land`s, and every
// text it comes to hold heard by its watch first, as a socket can beat the
// answer. `elsewhere` is another interface's write landing.
let store = () => {
  let held = { text: '', rev: 0 }, last: Bundle | undefined
  let hear = new Set<(rows: Bundle[]) => void>()
  let waiting: (() => void)[] = []
  let hold = (b: Bundle, text: string) => {
    held = { text, rev: held.rev + 1 }
    let rows = [{ ...b, draft: { ...b.draft as object, ...held } }]
    for (let h of hear) h(rows)
    return rows
  }
  return {
    mutate: (bundles: Bundle[]) =>
      new Promise<Bundle[]>((answer) =>
        waiting.push(() => {
          let b = last = bundles.find((b) => b.draft)!
          let { over } = b.typed as { over: string }
          answer(
            hold(b, merge(over, (b.draft as { text: string }).text, held.text)),
          )
        })
      ),
    watch: () => ({
      value: [],
      subscribe: (h: (rows: Bundle[]) => void) => {
        hear.add(h)
        return () => void hear.delete(h)
      },
    }),
    land: () =>
      act(async () => {
        waiting.shift()?.()
        await tick()
      }),
    elsewhere: (edit: (text: string) => string) =>
      act(async () => {
        hold(last!, edit(held.text))
        await tick()
      }),
  }
}

test('words typed in the middle of a draft keep their place and caret as its syncs and the page land', async () => {
  let s = store()
  using b = boxed(desk(s, { by: () => 'p1', pace: 0 }))
  let t = typist(b.field())
  let shows = () => [b.field().value, b.field().selectionStart]
  for (let c of 'Find the recipe') {
    act(() => t.type(c))
    await s.land()
  }
  await s.land()
  t.at(4)
  for (let c of ' me') {
    act(() => t.type(c))
    await s.land()
  }
  equal(shows(), ['Find me the recipe', 7])
  await s.elsewhere((text) => text + ', please')
  equal(shows(), ['Find me the recipe, please', 7])
  await s.elsewhere((text) => 'Hi. ' + text)
  equal(shows(), ['Hi. Find me the recipe, please', 11])
  act(() => b.draw({ busy: true, said: 'Working' }))
  act(() => t.type(' now'))
  await s.land()
  equal(shows(), ['Hi. Find me now the recipe, please', 15])
})

test('a running helper stays in the conversation above new messages and the working status', () => {
  using p = page()
  let helper = { id: 'helper', node: 'Working helper' }
  let step = { id: 'step', node: 'Reading', transient: true }
  p.draw([lines(1)[0], helper, step], 'Thinking…')
  p.draw([lines(1)[0], helper, lines(1, 1)[0], step], 'Thinking…')
  let conversation = p.root.querySelector('.Transcript')!
  let text = conversation.textContent!
  equal(text.indexOf('Working helper') < text.indexOf('line 1'), true)
  equal(text.indexOf('line 1') < text.indexOf('Reading'), true)
  equal(text.indexOf('Reading') < text.indexOf('Thinking…'), true)
})
