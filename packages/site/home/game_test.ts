import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { passed, play } from './game.js'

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
