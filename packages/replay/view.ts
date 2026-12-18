// The viewer a page of recordings loads: it plays a session back in each
// `[data-replay-player]`, and draws a page's clicks over a recorded snapshot
// of it in each `[data-replay-heat]`. Both read the page view's events from the
// address in `data-replay-events` (mod.ts `eventsOf`, as JSON); a heatmap
// reads its clicks, as mod.ts `Spot`s, from the JSON in `data-replay-spots`.
// Both are rrweb-player's, so one copy of rrweb plays and draws, from the
// events as ./inert.ts leaves them: nothing their sandboxed frame can't do.
import Player from 'rrweb-player'
import type { eventWithTime } from '@rrweb/types'
import { placed, type Spot } from './heat.ts'
import { inert } from './inert.ts'
import type { Recorded } from './privacy.ts'

let say = (at: HTMLElement, text: string) => {
  let p = document.createElement('p')
  p.textContent = text
  at.replaceChildren(p)
}

let eventsAt = async (at: HTMLElement): Promise<eventWithTime[] | null> => {
  let answer = await fetch(at.dataset.replayEvents!)
  if (!answer.ok) throw new Error(`replay events answered ${answer.status}`)
  let events = (await answer.json() as (eventWithTime & Recorded)[])
    .map(inert)
  if (events.length >= 2) return events
  say(at, 'Nothing was recorded here.')
  return null
}

// The window a recording was made in, as its first meta event says.
let windowOf = (events: eventWithTime[]) => {
  let meta = events.find((e) => e.type == 4) as
    | { data: { width: number; height: number } }
    | undefined
  return meta?.data ?? { width: 1280, height: 800 }
}

let play = async (at: HTMLElement) => {
  let events = await eventsAt(at)
  if (!events) return
  let shown = windowOf(events)
  let width = Math.min(at.clientWidth || shown.width, 1200)
  at.replaceChildren()
  new Player({
    target: at,
    props: {
      events,
      width,
      height: Math.round(width * shown.height / shown.width),
      autoPlay: false,
      skipInactive: true,
      mouseTail: false,
    },
  })
}

// A click's mark: warm where many fall together.
let mark = (g: CanvasRenderingContext2D, x: number, y: number, r = 22) => {
  let fill = g.createRadialGradient(x, y, 0, x, y, r)
  fill.addColorStop(0, 'rgba(230, 40, 20, 0.45)')
  fill.addColorStop(1, 'rgba(230, 40, 20, 0)')
  g.fillStyle = fill
  g.fillRect(x - r, y - r, r * 2, r * 2)
}

let draw = async (at: HTMLElement) => {
  let events = await eventsAt(at)
  if (!events) return
  let spots = JSON.parse(at.dataset.replaySpots ?? '[]') as Spot[]
  let { width, height } = windowOf(events)
  let stage = document.createElement('div')
  stage.style.cssText =
    `position:relative;width:${width}px;transform-origin:0 0`
  at.replaceChildren(stage)
  let player = new Player({
    target: stage,
    props: { events, width, height, showController: false, autoPlay: false },
  })
  let replayer = player.getReplayer()
  replayer.pause(0)
  let frame = replayer.iframe
  // The whole page, not its first screen, once its sheets have drawn it.
  await new Promise((done) => setTimeout(done, 400))
  let page = Math.max(
    frame.contentDocument?.documentElement.scrollHeight ?? 0,
    height,
  )
  for (let box of [replayer.wrapper, frame, stage.firstElementChild]) {
    if (box instanceof HTMLElement) {
      // The player centres its frame and scales it to fit; here it stands at
      // the corner, whole, under the clicks.
      box.style.height = `${page}px`
      box.style.transform = 'none'
      box.style.top = box.style.left = '0'
    }
  }
  frame.setAttribute('height', String(page))
  let canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = page
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none'
  stage.append(canvas)
  let g = canvas.getContext('2d')!
  g.globalCompositeOperation = 'lighter'
  for (let spot of spots) {
    let { x, y } = placed(spot, width)
    mark(g, x, y)
  }
  let scale = Math.min(1, (at.clientWidth || width) / width)
  stage.style.transform = `scale(${scale})`
  at.style.height = `${Math.ceil(page * scale)}px`
}

// Each element drawn once, on this page and on each brought in place
// (@yaks/ui/navigate's `yak-page`).
let drawn = new WeakSet<Element>()
let each = (selector: string, f: (at: HTMLElement) => Promise<void>) =>
  document.querySelectorAll<HTMLElement>(selector).forEach((at) => {
    if (drawn.has(at)) return
    drawn.add(at)
    // rrweb-player floats its player: each element holds its own.
    at.style.display = 'flow-root'
    f(at).catch((e) => {
      say(at, 'This recording could not be shown.')
      throw e
    })
  })
let scan = () => {
  each('[data-replay-player]', play)
  each('[data-replay-heat]', draw)
}

scan()
document.addEventListener('yak-page', scan)
