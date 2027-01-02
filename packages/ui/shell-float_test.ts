import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { floatScript } from './shell-float.ts'

test("the body keeps the bar's height clear, from its first layout and each resize", () => {
  let { document } = parseHTML(
    '<html><body><div><header></header><script></script></div></body></html>',
  )
  let bar = document.querySelector<HTMLElement>('header')!
  let seen: (() => void)[] = []
  class ResizeObserver {
    constructor(private run: () => void) {}
    observe() {
      seen.push(this.run)
    }
  }
  let resize = (height: number) => {
    Object.defineProperty(bar, 'offsetHeight', {
      value: height,
      configurable: true,
    })
    for (let run of seen) run()
  }
  let run = () =>
    new Function('document', 'window', floatScript())(
      Object.assign(document, {
        currentScript: document.querySelector('script'),
      }),
      { ResizeObserver },
    )
  run()
  run()
  equal(seen.length, 1)
  let room = () =>
    document.documentElement.style.getPropertyValue('--shell-bar')
  resize(60)
  equal(room(), '60px')
  resize(104)
  equal(room(), '104px')
})
