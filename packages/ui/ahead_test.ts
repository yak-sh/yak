import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { type Ahead, lookingAhead, WARM, warmAhead } from './ahead.ts'

// A page at y.test holding `html`, whose warms are written down as
// `method url how`, with a clock to move and links to bring into view.
let page = (html: string, base = 'https://y.test/') => {
  let { document, window } = parseHTML(`<body>${html}</body>`)
  let asked: string[] = [], at = 0
  for (let a of document.querySelectorAll('a')) {
    Object.defineProperty(a, 'baseURI', { value: base })
  }
  let seen: (e: { isIntersecting: boolean; target: Element }[]) => void
  let win = {
    document,
    location: { href: 'https://y.test/', origin: 'https://y.test' },
    performance: { now: () => at },
    addEventListener: window.addEventListener.bind(window),
    fetch: (url: string, init: RequestInit) => {
      let looks = lookingAhead(new Request(url, { headers: init.headers }))
      asked.push(`${init.method} ${url} ${looks ? 'ahead' : init.mode}`)
      return Promise.resolve(new Response())
    },
    IntersectionObserver: class {
      constructor(on: typeof seen) {
        seen = on
      }
      observe() {}
      unobserve() {}
    },
  } as unknown as Ahead
  warmAhead(win)
  let link = (id: string) => document.getElementById(id)!
  return {
    asked,
    tick: (ms: number) => at += ms,
    show: (id: string) => seen([{ isIntersecting: true, target: link(id) }]),
    touch: (id: string) =>
      link(id).dispatchEvent(new window.Event('touchstart', { bubbles: true })),
  }
}

test("a link is warmed against the page's base, where its press goes", () => {
  let p = page(
    `<a id="in" href="/login" ${WARM}="/login">Sign in</a>`,
    'https://apex.test/',
  )
  p.show('in')
  assertEquals(p.asked, ['HEAD https://apex.test/login no-cors'])
})

test('a page warms its links as they near the screen and when touched, at most once a while', () => {
  let p = page(`
    <a id="church" href="/churches" ${WARM}="/churches">Churches</a>
    <a id="app" href="https://box.y.test/" ${WARM}="https://box.y.test/_web/warm">Box</a>
    <a id="plain" href="/login">Sign in</a>`)
  p.show('church')
  p.touch('church')
  p.touch('app')
  p.touch('plain')
  p.tick(10_000)
  p.touch('church')
  // Its own origin's page says it looks ahead; another origin's can't.
  assertEquals(p.asked, [
    'HEAD https://y.test/churches ahead',
    'HEAD https://box.y.test/_web/warm no-cors',
    'HEAD https://y.test/churches ahead',
  ])
})
