import { equal, test } from '@yaks/testing'
import { resizes } from './resizes.ts'

// A window whose observer and frames are run by hand.
let fake = () => {
  let heard: (() => void)[] = [], frames = new Map<number, () => void>()
  let n = 0
  let win = {
    ResizeObserver: class {
      constructor(cb: () => void) {
        heard.push(cb)
      }
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (f: () => void) => (frames.set(++n, f), n),
    cancelAnimationFrame: (id: number) => frames.delete(id),
  } as unknown as Parameters<typeof resizes>[0]
  let frame = () => {
    let due = [...frames.values()]
    frames.clear()
    for (let f of due) f()
  }
  return { win, resize: () => heard.forEach((cb) => cb()), frame }
}

test('a resize runs in the next frame, once for every change in it', () => {
  let { win, resize, frame } = fake()
  let runs = 0
  resizes(win, () => runs++)
  resize()
  resize()
  equal(runs, 0)
  frame()
  equal(runs, 1)
  resize()
  frame()
  equal(runs, 2)
})

test('a resize heard before disconnecting never runs', () => {
  let { win, resize, frame } = fake()
  let runs = 0
  let sizes = resizes(win, () => runs++)
  resize()
  sizes.disconnect()
  frame()
  equal(runs, 0)
})
