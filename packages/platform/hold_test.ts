import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { holdProgram } from './hold.ts'

// A page running the hold on a clock of its own: `to(ms)` runs what is due
// by then, `parsed()` ends its parse, and `seen()` says whether it shows.
let page = (head = '') => {
  let { document, MutationObserver, Event } = parseHTML(
    `<!doctype html><html><head>${head}</head><body><div id="app"></div></body></html>`,
  )
  let clock = 0
  let timers: { at: number; run: () => void; id: number }[] = []
  let ids = 0
  let later = (run: () => void, ms = 0) => {
    timers.push({ at: clock + ms, run, id: ++ids })
    return ids
  }
  let win: Record<string | symbol, unknown> = { MutationObserver }
  new Function(
    'window',
    'document',
    'setTimeout',
    'clearTimeout',
    'requestAnimationFrame',
    holdProgram,
  )(
    win,
    document,
    later,
    (id: number) => timers = timers.filter((t) => t.id != id),
    (run: () => void) => later(run, 16),
  )
  let to = async (until: number) => {
    await Promise.resolve()
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      let next = timers[0]
      if (!next || next.at > until) break
      timers.shift()
      clock = next.at
      next.run()
      await Promise.resolve()
    }
    clock = Math.max(clock, until)
  }
  let sheet = (href: string) => {
    let link = document.createElement('link')
    link.setAttribute('rel', 'stylesheet')
    link.setAttribute('href', href)
    document.head.append(link)
    // linkedom hands a capturing ancestor only an event that bubbles.
    return () => link.dispatchEvent(new Event('load', { bubbles: true }))
  }
  return {
    to,
    sheet,
    // What the store's client does with a read it asks (`held`).
    hold: (promise: Promise<unknown>) => {
      let hold = win[Symbol.for('yaks.hold')]
      if (typeof hold == 'function') hold(promise)
    },
    parsed: () => document.dispatchEvent(new Event('DOMContentLoaded')),
    seen: () =>
      document.documentElement.style.getPropertyValue('visibility') !=
        'hidden',
  }
}

test('a page shows a frame after its scripts start, once no sheet is loading', async () => {
  let p = page()
  equal(p.seen(), false)
  await p.to(500)
  equal(p.seen(), false)
  p.parsed()
  await p.to(520)
  equal(p.seen(), true)
})

test('a sheet its script links after it parsed holds it until the sheet is in', async () => {
  let p = page()
  p.parsed()
  let loaded = p.sheet('kit.css')
  await p.to(800)
  equal(p.seen(), false)
  loaded()
  await p.to(820)
  equal(p.seen(), true)
})

test('a sheet that never arrives holds it no longer than three seconds', async () => {
  let p = page()
  p.parsed()
  p.sheet('lost.css')
  await p.to(2990)
  equal(p.seen(), false)
  await p.to(3000)
  equal(p.seen(), true)
})

test('what the page asks its store as it starts holds it until the answer is in', async () => {
  let p = page()
  let answer = Promise.withResolvers<void>()
  p.hold(answer.promise)
  p.parsed()
  await p.to(800)
  equal(p.seen(), false)
  answer.resolve()
  await p.to(820)
  equal(p.seen(), true)
})

test('a refused read lets the page show as an answer does', async () => {
  let p = page()
  let answer = Promise.withResolvers<void>()
  p.hold(answer.promise)
  p.parsed()
  answer.reject(new Error('refused'))
  await p.to(20)
  equal(p.seen(), true)
})

test('a read asked after the page shows holds nothing', async () => {
  let p = page()
  p.parsed()
  await p.to(20)
  equal(p.seen(), true)
  p.hold(new Promise(() => {}))
  await p.to(500)
  equal(p.seen(), true)
})

test('a read that never answers holds it no longer than three seconds', async () => {
  let p = page()
  p.hold(new Promise(() => {}))
  p.parsed()
  await p.to(2990)
  equal(p.seen(), false)
  await p.to(3000)
  equal(p.seen(), true)
})
