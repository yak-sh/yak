// Filming a page frame by frame. The page's clock moves one frame at a time
// (film-page.ts), and each frame is drawn and captured before the next, so the
// film is even however slowly the browser draws.
import { type Clock, sleep, system } from '@yaks/fp'
import { filmClock } from './film-page.ts'

/** One thing done to the page: press the key named by its
 * `KeyboardEvent.code` for `for` seconds, or run an expression. `at` is in
 * seconds of the film's time. */
export type Act =
  & { at?: number; for?: number }
  & (
    | { key: string }
    | { eval: string }
  )

/** How a page is played. `ready` is an expression awaited in the browser's own
 * time; then the film's clock starts, `enter` is done and `entered` awaited,
 * unfilmed; then `settle` seconds pass and `play` is filmed. */
export type Script = {
  ready?: string
  enter?: Act[]
  entered?: string
  settle?: number
  play?: Act[]
}

export type Shoot = {
  url: string
  width: number
  height: number
  seconds: number
  rate: number
  /** Keep one frame in this many: 1 films, `rate` scouts a second a frame. */
  every: number
  script: Script
  /** An expression reported beside each kept frame while scouting. */
  watch?: string
  cookies?: Record<string, unknown>[]
}

/** A page's DevTools session. */
export type Send = (
  method: string,
  params?: Record<string, unknown>,
  // deno-lint-ignore no-explicit-any
) => Promise<any>

export type Filmed = {
  frames: number
  /** kept frames identical to the one before */
  repeats: number
  sound: Uint8Array<ArrayBuffer> | null
}

type Press = { frame: number; down?: string; up?: string; eval?: string }

/** The key events and expressions of `acts`, by the frame each falls on.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { presses } from '@yaks/browser/film'
 *
 * equal(presses([{ at: 1, key: 'KeyW', for: 0.5 }, { eval: 'go()' }], 60), [
 *   { frame: 0, eval: 'go()' },
 *   { frame: 60, down: 'KeyW' },
 *   { frame: 90, up: 'KeyW' },
 * ])
 * ```
 */
export let presses = (acts: Act[], rate: number): Press[] =>
  acts.flatMap((act): Press[] => {
    let frame = Math.round((act.at ?? 0) * rate)
    if ('eval' in act) return [{ frame, eval: act.eval }]
    let held = Math.max(1, Math.round((act.for ?? 0.1) * rate))
    return [{ frame, down: act.key }, { frame: frame + held, up: act.key }]
  }).sort((a, b) => a.frame - b.frame)

let bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

let same = (a: Uint8Array, b?: Uint8Array) =>
  a.length == b?.length && a.every((v, i) => v == b[i])

/** The seconds allowed for `ready`, and for `entered`. */
let PATIENCE = 60

/** Film a page over its DevTools session, handing each frame's JPEG to `keep`
 * in order. */
export let film = async (
  send: Send,
  shoot: Shoot,
  keep: (jpeg: Uint8Array<ArrayBuffer>, frame: number, watched?: unknown) =>
    | void
    | Promise<void>,
  time: Clock = system,
): Promise<Filmed> => {
  let { width, height, seconds, rate, every, script } = shoot
  let settle = script.settle ?? 2
  let js = async (expression: string) => {
    let r = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    })
    if (r.exceptionDetails) {
      let e = r.exceptionDetails
      throw new Error(e.exception?.description ?? e.text)
    }
    return r.result.value
  }
  let ms = 1000 / rate
  let act = async (p: Press) => {
    if (p.eval != null) return void await js(p.eval)
    let code = p.down ?? p.up!
    let name = code.replace(/^(Key|Digit)/, '')
    let one = name.length == 1
    await send('Input.dispatchKeyEvent', {
      type: p.down ? 'keyDown' : 'keyUp',
      code,
      key: code == 'Space' ? ' ' : one ? name.toLowerCase() : name,
      windowsVirtualKeyCode: one ? name.charCodeAt(0) : 0,
    })
  }
  // No faster than real time, so what the page fetches keeps up.
  let pass = async () => {
    let began = time.now()
    await js(`film.step(${ms})`)
    await sleep(Math.max(0, ms - (time.now() - began)), undefined, time)
  }
  let due = async (acts: Press[], frame: number) => {
    while (acts.length && acts[0].frame <= frame) await act(acts.shift()!)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  if (shoot.cookies?.length) {
    await send('Network.setCookies', { cookies: shoot.cookies })
  }
  let room = Math.ceil(seconds + settle + PATIENCE + 5)
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${filmClock})(globalThis, ${room}); film.blind(true)`,
  })
  let went = await send('Page.navigate', { url: shoot.url })
  if (went.errorText) throw new Error(`${shoot.url}: ${went.errorText}`)

  let ready = script.ready ?? `document.readyState == 'complete'`
  let deadline = time.now() + PATIENCE * 1000
  while (!await js(`!!globalThis.film && !!(${ready})`)) {
    if (time.now() > deadline) throw new Error(`Never ready: ${ready}`)
    await sleep(250, undefined, time)
  }
  await js('film.start()')
  let enter = presses(script.enter ?? [], rate)
  let entered = script.entered ?? 'true'
  for (let i = 0; enter.length || !await js(`!!(${entered})`); i++) {
    if (i > PATIENCE * rate) throw new Error(`Never entered: ${entered}`)
    await due(enter, i)
    await pass()
  }
  for (let i = 0; i < settle * rate; i++) await pass()

  await js('film.mark()')
  let play = presses(script.play ?? [], rate)
  let frames = 0, repeats = 0, last: Uint8Array | undefined
  for (let i = 0; i < Math.round(seconds * rate); i++) {
    await due(play, i)
    if (i % every) {
      await pass()
      continue
    }
    await js('film.blind(false)')
    await js(`film.step(${ms}).then(film.shown)`)
    let shot = await send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 95,
    })
    if (every > 1) await js('film.blind(true)')
    let jpeg = bytes(shot.data)
    if (same(jpeg, last)) repeats++
    last = jpeg
    frames++
    await keep(jpeg, i, shoot.watch ? await js(shoot.watch) : undefined)
  }
  let sound = await js(`film.sound(${seconds})`)
  return { frames, repeats, sound: sound ? bytes(sound) : null }
}
