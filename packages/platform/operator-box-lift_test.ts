import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { keptLiftScript, liftScript } from './operator-box-lift.ts'

// A page holding the box, its script run as the parser runs it, and a
// ResizeObserver that answers when `resize` says the box was laid out.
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
  let window = { ResizeObserver, document }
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
    resize: (height: number) => {
      Object.defineProperty(box, 'offsetHeight', {
        value: height,
        configurable: true,
      })
      for (let seen of watching) seen()
    },
    lift: () => document.documentElement.style.getPropertyValue('--talk-box'),
    swapped: () => document.dispatchEvent(new Event('yak-page')),
  }
}

test('the side-car is lifted by the box from its first layout, and again as it grows', () => {
  let p = page()
  p.resize(80)
  equal(p.lift(), '80px')
  p.resize(104)
  equal(p.lift(), '104px')
})

test('a page swapped in without the box lets the side-car down', () => {
  let p = page()
  p.resize(80)
  p.box.parentElement!.remove()
  p.swapped()
  equal([p.lift(), p.watching.size], ['', 0])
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
