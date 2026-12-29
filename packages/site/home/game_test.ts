import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { play, tapPost } from './game.js'

let page = (still = false) => {
  let { document } = parseHTML(
    `<div id=root><div data-play><video data-play-clip="/games/m.mp4"></video>
    <a data-play-go href="https://yourname.yaks.app/vale/">Play</a></div></div>`,
  )
  let root = document.getElementById('root')!, taps = 0
  play(root, () => taps++, { still })
  let tap = new document.defaultView!.Event('click', {
    bubbles: true,
    cancelable: true,
  })
  root.querySelector('[data-play-go]')!.dispatchEvent(tap)
  return {
    taps,
    follows: !tap.defaultPrevented,
    frame: root.querySelector('iframe'),
    clip: root.querySelector('video')!.getAttribute('src'),
  }
}

test('a tap on Play is counted and opens the game as its own page', () => {
  assertEquals(page(), {
    taps: 1,
    follows: true,
    frame: null,
    clip: '/games/m.mp4',
  })
})

test('the clip stays a picture for someone who asked for less motion', () => {
  assertEquals(page(true).clip, null)
})

test("a tap is posted with no cookie or query, and an agent's check says so", () => {
  let at = (search: string) => ({ pathname: '/games', search })
  let post = tapPost(at('?utm_source=x&fbclid=abc'))
  assertEquals(
    [post.body, post.credentials, post.referrerPolicy],
    ['/games tapped 0', 'omit', 'origin'],
  )
  assertEquals(
    tapPost(at('?utm_source=agent-check')).body,
    '/games tapped 0 test',
  )
  assertEquals(tapPost(at(''), true).body, '/games tapped 0 test')
})
