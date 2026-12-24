import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { keptLiftScript, liftScript } from './operator-box-lift.ts'

// A page holding the box, its script run as the parser runs it, a
// ResizeObserver that answers when `resize` says the box was laid out, and
// frames that run when `frame` says so.
let page = (run = liftScript()) => {
  let { document, Event } = parseHTML(
    `<html><body><main><div data-ask><form class="Talk_Box"></form></div>` +
      `<script></script></main></body></html>`,
  )
  let box = document.querySelector<HTMLElement>('.Talk_Box')!
  let watching = new Set<() => void>()
  class ResizeObserver {
    constructor(private seen: () => void) {}
    observe() {
      watching.add(this.seen)
    }
    disconnect() {
      watching.delete(this.seen)
    }
  }
  let frames = new Map<number, () => void>(), next = 0
  let window = {
    ResizeObserver,
    document,
    requestAnimationFrame: (fn: () => void) => (frames.set(++next, fn), next),
    cancelAnimationFrame: (id: number) => frames.delete(id),
  }
  new Function('document', 'window', run)(
    Object.assign(document, {
      currentScript: document.querySelector('script'),
    }),
    window,
  )
  return {
    document,
    box,
    watching,
    frames,
    resize: (height: number) => {
      Object.defineProperty(box, 'offsetHeight', {
        value: height,
        configurable: true,
      })
      for (let seen of watching) seen()
    },
    frame: () => {
      let due = [...frames.values()]
      frames.clear()
      for (let fn of due) fn()
    },
    lift: () => document.documentElement.style.getPropertyValue('--talk-box'),
    swapped: () => document.dispatchEvent(new Event('yak-page')),
  }
}

test('the side-car is lifted by the box from its first layout, before any frame', () => {
  let p = page()
  p.resize(80)
  equal([p.lift(), p.frames.size], ['80px', 0])
})

test('a box that grows lifts the side-car in the next frame, never while sizes are delivered', () => {
  let p = page()
  p.resize(80)
  p.resize(104)
  p.resize(128)
  equal([p.lift(), p.frames.size], ['80px', 1])
  p.frame()
  equal(p.lift(), '128px')
  p.resize(80)
  p.frame()
  equal(p.lift(), '80px')
})

test('a page swapped in without the box lets the side-car down', () => {
  let p = page()
  p.resize(80)
  p.resize(104)
  p.box.parentElement!.remove()
  p.swapped()
  equal([p.lift(), p.watching.size, p.frames.size], ['', 0, 0])
})

test('a box a swap keeps is watched once however often its script runs', () => {
  let p = page()
  new Function('document', 'window', liftScript())(
    Object.assign(p.document, {
      currentScript: p.document.querySelector('script'),
    }),
    { ResizeObserver: class {}, document: p.document },
  )
  p.resize(80)
  equal([p.lift(), p.watching.size], ['80px', 1])
})

test('a kept picture lifts the side-car once its document is parsed', () => {
  let p = page(keptLiftScript())
  equal(p.watching.size, 0)
  p.document.dispatchEvent(
    new p.document.defaultView!.Event('DOMContentLoaded'),
  )
  p.resize(80)
  equal(p.lift(), '80px')
})
