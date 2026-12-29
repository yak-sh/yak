import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { passed, play, READY, waitPost } from './game.js'

test('a mark of play is said once, as the seconds pass it', () => {
  assertEquals(passed(-1, 0), [0])
  assertEquals(passed(0, 1), [])
  assertEquals(passed(59, 60), [60])
  assertEquals(passed(179, 180), [180])
})

test('a tap on the game starts it in place and says so at once, and stopping brings the picture back', () => {
  let { document } = parseHTML(
    `<div id=root><div data-play="https://yourname.yaks.app/vale/" data-play-name="Mossvale">
    <div data-play-view><a data-play-go href="https://yourname.yaks.app/vale/">Play</a>
    <span data-play-note></span><span data-play-loading hidden></span></div>
    <div data-play-bar hidden><button data-play-stop></button><a data-play-own href="/games#say"></a></div></div></div>`,
  )
  let root = document.getElementById('root')!
  let stage = root.querySelector('[data-play]') as HTMLElement
  stage.scrollIntoView = () => {}
  let said: number[] = []
  play(root, (seconds: number) => said.push(seconds))
  assertEquals(root.querySelector('iframe'), null)
  let go = root.querySelector('[data-play-go]') as HTMLElement
  let tap = new document.defaultView!.Event('click', {
    bubbles: true,
    cancelable: true,
  })
  go.dispatchEvent(tap)
  try {
    assertEquals(tap.defaultPrevented, true)
    let frame = root.querySelector('iframe')!
    assertEquals(frame.getAttribute('src'), 'https://yourname.yaks.app/vale/')
    assertEquals(
      root.querySelector('[data-play-loading]')!.hasAttribute('hidden'),
      false,
    )
    assertEquals(
      root.querySelector('[data-play-bar]')!.hasAttribute('hidden'),
      false,
    )
    assertEquals(said, [0])
  } finally {
    ;(root.querySelector('[data-play-stop]') as HTMLElement).dispatchEvent(
      new document.defaultView!.Event('click', { bubbles: true }),
    )
  }
  assertEquals(root.querySelector('iframe'), null)
  assertEquals(go.hasAttribute('hidden'), false)
})

let AT = 'https://yourname.yaks.app'

// A page with the game on it, its window, and a clock the test moves.
let page = (ready = 'data-play-ready') => {
  let { document } = parseHTML(
    `<div id=root><div data-play="${AT}/vale/" data-play-name="Mossvale" ${ready}>
    <div data-play-view><a data-play-go href="${AT}/vale/">Play</a>
    <span data-play-note></span><span data-play-loading hidden></span></div>
    <div data-play-bar hidden><button data-play-stop></button></div></div></div>`,
  )
  let root = document.getElementById('root')!
  ;(root.querySelector('[data-play]') as HTMLElement).scrollIntoView = () => {}
  let said: unknown[][] = [], win = new EventTarget(), at = 0
  play(root, (...all: unknown[]) => said.push(all), { win, now: () => at })
  let click = (what: string) =>
    root.querySelector(what)!.dispatchEvent(
      new document.defaultView!.Event('click', {
        bubbles: true,
        cancelable: true,
      }),
    )
  return {
    said,
    win,
    after: (ms: number) => at += ms,
    stop: () => click('[data-play-stop]'),
    // Starts the game and answers its frame's window.
    start: () => {
      click('[data-play-go]')
      let source = {}
      Object.defineProperty(root.querySelector('iframe')!, 'contentWindow', {
        value: source,
      })
      return source
    },
    says: (source: unknown, origin = AT, type = READY) =>
      win.dispatchEvent(
        Object.assign(new Event('message'), { source, origin, data: { type } }),
      ),
  }
}

test('a start is timed to the first word from its own frame that the player can move, once', () => {
  let p = page(), game = p.start()
  p.after(1000)
  p.says({})
  p.says(game, 'https://other.yaks.app')
  p.says(game, AT, 'game:loaded')
  p.after(11_340)
  p.says(game)
  p.says(game)
  p.win.dispatchEvent(new Event('pagehide'))
  p.stop()
  assertEquals(p.said, [['tapped', 0], [0], ['ready', 12.3]])
})

test('stopping and leaving before the player can move are told apart, each once a start', () => {
  let p = page(), first = p.start()
  p.after(4000)
  p.stop()
  p.win.dispatchEvent(new Event('pagehide'))
  p.start()
  p.after(2500)
  p.says(first)
  p.win.dispatchEvent(new Event('pagehide'))
  p.stop()
  assertEquals(p.said, [
    ['tapped', 0],
    [0],
    ['stopped', 4],
    ['tapped', 0],
    ['left', 2.5],
  ])
})

test('no wait is counted for a game that does not say when its player can move', () => {
  let p = page('')
  p.start()
  p.win.dispatchEvent(new Event('pagehide'))
  p.stop()
  assertEquals(p.said, [[0]])
})

test("a wait is posted with no cookie or query, and an agent's check says so", () => {
  let at = (search: string) => ({ pathname: '/games', search })
  let post = waitPost(['ready', 12.3], at('?utm_source=x&fbclid=abc'))
  assertEquals(
    [post.body, post.credentials, post.referrerPolicy],
    ['/games ready 12.3', 'omit', 'origin'],
  )
  assertEquals(
    waitPost(['tapped', 0], at('?utm_source=agent-check')).body,
    '/games tapped 0 test',
  )
  assertEquals(
    waitPost(['tapped', 0], at(''), true).body,
    '/games tapped 0 test',
  )
})
