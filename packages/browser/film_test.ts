// A film's frames are evenly spaced in the page's time, however long each took.
import { clock, equal, test } from '@yaks/testing'
import { film, type Send } from './film.ts'
import { type Film, filmClock } from './film-page.ts'

// A page with just the clocks a film takes over; nothing real ever fires.
let page = () => {
  let win = {
    performance: { now: () => 1000 },
    Date,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    reportError: (error: unknown) => {
      throw error
    },
    WebSocket: class {},
    OfflineAudioContext: class {},
    document: { getAnimations: () => [] },
  }
  filmClock(win, 10)
  // deno-lint-ignore no-explicit-any
  return win as any as typeof globalThis & { film: Film }
}

let stepped = page()
test('page time moves only by the step', async () => {
  let frames: number[] = [], ticks: number[] = []
  let draw = (now: number) => {
    frames.push(now)
    stepped.requestAnimationFrame(draw)
  }
  stepped.requestAnimationFrame(draw)
  stepped.setInterval(() => ticks.push(stepped.performance.now()), 10)
  stepped.film.start()
  for (let i = 0; i < 3; i++) await stepped.film.step(20)
  equal(frames, [1020, 1040, 1060])
  equal(ticks, [1010, 1020, 1030, 1040, 1050, 1060])
  equal(stepped.performance.now(), 1060)
})

let sent: string[] = []
let send: Send = (method, params) => {
  let said = String(params?.expression ?? params?.type ?? '')
  if (said.startsWith('film.step') && said.includes('shown')) sent.push('draw')
  if (method == 'Input.dispatchKeyEvent') sent.push(said)
  if (method == 'Page.captureScreenshot') {
    return Promise.resolve({ data: btoa(String(Math.min(sent.length, 5))) })
  }
  return Promise.resolve({
    result: { value: said.startsWith('film.sound') ? null : true },
  })
}
test('each frame is drawn once, with its keys, and repeats are counted', async () => {
  let kept: number[] = []
  let made = await film(
    send,
    {
      url: 'https://x.test/',
      width: 2,
      height: 2,
      seconds: 0.4,
      rate: 10,
      every: 1,
      script: { settle: 0, play: [{ at: 0.1, key: 'KeyW', for: 0.1 }] },
    },
    (_, frame) => void kept.push(frame),
    clock(),
  )
  equal(kept, [0, 1, 2, 3])
  equal(sent, ['draw', 'keyDown', 'draw', 'keyUp', 'draw', 'draw'])
  equal(made, { frames: 4, repeats: 1, sound: null })
})
