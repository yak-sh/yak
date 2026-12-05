import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { resize } from './resize.ts'

// A page with a pane at its right, 256 to 640 wide, and the grip on its left
// edge; its width is what its `--shell-aside` says, else 320. What the grip
// posts is kept in `sent`.
let page = () => {
  let { document } = parseHTML(`<html><body>
    <div id="grip" data-resize="left" aria-controls="aside"
      data-resize-action="/manage/profile" data-resize-name="aside_width"
      tabindex="0"></div>
    <aside id="aside"></aside>
  </body></html>`)
  let pane = document.getElementById('aside')!
  let grip = document.getElementById('grip')!
  let width = () =>
    parseFloat(pane.style.getPropertyValue('--shell-aside')) || 320
  Object.assign(pane, { getBoundingClientRect: () => ({ width: width() }) })
  Object.assign(grip, { setPointerCapture: () => {} })
  let sent: string[] = []
  let win = {
    getComputedStyle: () => ({ minWidth: '256px', maxWidth: '640px' }),
    fetch: (_: string, { body }: { body: FormData }) => {
      sent.push(String(body.get('aside_width')))
      return Promise.resolve(new Response(null, { status: 204 }))
    },
  }
  let stop = resize(document, win as never, 0)
  let fire = (type: string, init: Record<string, unknown>) => {
    let e = new document.defaultView!.Event(type, {
      bubbles: true,
      cancelable: true,
    })
    grip.dispatchEvent(Object.assign(e, init))
    return e
  }
  let pointer = (type: string, x: number) =>
    fire(type, { clientX: x, button: 0, pointerId: 1 })
  let key = (k: string, shiftKey = false) =>
    fire('keydown', { key: k, shiftKey })
  return { grip, width, sent, pointer, key, fire, stop }
}

test('dragging the grip resizes its pane between its bounds and keeps the width', () => {
  let p = page()
  p.pointer('pointerdown', 1000)
  p.pointer('pointermove', 900)
  assertEquals([p.width(), p.grip.getAttribute('aria-valuenow')], [420, '420'])
  p.pointer('pointermove', 100)
  assertEquals(p.width(), 640)
  p.pointer('pointermove', 1200)
  assertEquals(p.width(), 256)
  p.pointer('pointerup', 1200)
  assertEquals(p.sent, ['256'])
  // A press that moves nothing keeps nothing.
  p.pointer('pointerdown', 1200)
  p.pointer('pointerup', 1200)
  assertEquals(p.sent, ['256'])
  p.stop()
})

test('the keys move the grip, and a double press gives the pane its own width', async () => {
  let p = page()
  let moved = p.key('ArrowLeft')
  assertEquals([moved.defaultPrevented, p.width()], [true, 336])
  p.key('ArrowRight', true)
  assertEquals(p.width(), 272)
  p.key('End')
  assertEquals(p.width(), 640)
  assertEquals(p.key('a').defaultPrevented, false)
  await new Promise((r) => setTimeout(r))
  assertEquals(p.sent, ['640'])
  p.fire('dblclick', {})
  assertEquals([p.width(), p.sent], [320, ['640', '']])
  p.stop()
})
