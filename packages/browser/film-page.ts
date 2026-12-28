// The clock a filmed page runs on. `filmClock` is sent to the page as text and
// runs before its own scripts, so it may name nothing outside itself.

/** What {@link filmClock} leaves on the page as `film`. */
export type Film = {
  /** Take the clocks from the browser: time then moves only by `step`. */
  start: () => void
  /** Move every clock on by `ms`, run what came due, and draw one frame. */
  step: (ms: number) => Promise<void>
  /** While blind, WebGL draws nothing, so time passes cheaply. */
  blind: (value: boolean) => void
  /** Resolves once the browser has shown what was drawn. */
  shown: () => Promise<void>
  /** The film, and its sound, begin here. */
  mark: () => void
  /** The sound since the mark: 16-bit stereo at 48 kHz, base64, or null for a
   * page that made none. */
  sound: (seconds: number) => Promise<string | null>
}

/** Put a page's clocks under a film's control: `performance.now`, `Date`,
 * timers, animation frames, CSS animations, and the sound of an
 * `AudioContext`, which is rendered offline in step with the frames for up to
 * `room` seconds. The browser's own clocks run until `film.start()`. */
// deno-lint-ignore no-explicit-any
export let filmClock = (win: any, room: number): void => {
  let clock = win.performance, Real = win.Date
  let real = {
    now: clock.now.bind(clock),
    date: Real.now.bind(Real),
    raf: win.requestAnimationFrame.bind(win),
    caf: win.cancelAnimationFrame.bind(win),
    set: win.setTimeout.bind(win),
    clear: win.clearTimeout.bind(win),
  }
  let origin = real.date() - real.now()
  let on = false, t = 0, ids = 1e6
  let now = () => on ? t : real.now()
  clock.now = now
  let date = () => on ? Math.floor(origin + t) : real.date()
  win.Date = new Proxy(Real, {
    construct: (D, a, as) => Reflect.construct(D, a.length ? a : [date()], as),
    apply: (D) => new D(date()).toString(),
    get: (D, key) => key == 'now' ? date : Reflect.get(D, key),
  })
  let safely = (fn: () => void) => {
    try {
      fn()
    } catch (error) {
      win.reportError(error)
    }
  }

  // Timers and frames set before the start carry over with their due time.
  type Timer = {
    fn: (...args: unknown[]) => void
    args: unknown[]
    at: number
    every: number | null
    real?: unknown
  }
  type Frame = { fn: (now: number) => void; real?: unknown }
  let timers = new Map<number, Timer>(), frames = new Map<number, Frame>()
  let fire = (id: number) => {
    let x = timers.get(id)
    if (!x) return
    if (x.every == null) timers.delete(id)
    else {
      x.at += x.every
      if (!on) x.real = real.set(() => fire(id), Math.max(0, x.at - now()))
    }
    safely(() => x.fn(...x.args))
  }
  let timer =
    (repeat: boolean) => (fn: Timer['fn'], ms = 0, ...args: unknown[]) => {
      ms = Math.max(repeat ? 1 : 0, Number(ms) || 0)
      let id = ++ids
      let x: Timer = { fn, args, at: now() + ms, every: repeat ? ms : null }
      timers.set(id, x)
      if (!on) x.real = real.set(() => fire(id), ms)
      return id
    }
  let stop = (id: number) => {
    real.clear(timers.get(id)?.real)
    timers.delete(id)
  }
  win.setTimeout = timer(false)
  win.setInterval = timer(true)
  win.clearTimeout = win.clearInterval = stop
  win.requestAnimationFrame = (fn: Frame['fn']) => {
    let id = ++ids
    let x: Frame = { fn }
    frames.set(id, x)
    if (!on) {
      x.real = real.raf((at: number) => {
        frames.delete(id)
        fn(at)
      })
    }
    return id
  }
  win.cancelAnimationFrame = (id: number) => {
    if (!on) real.caf(frames.get(id)?.real)
    frames.delete(id)
  }

  // A store's clock replies (@yaks/sync/clock) wait behind each slow draw, so
  // once filming starts each repeats the offset measured before it.
  let offset = 0, least = Infinity
  // deno-lint-ignore no-explicit-any
  let clocked = (e: any) => {
    if (typeof e.data != 'string' || !e.data.includes('"clock"')) return e
    let m = JSON.parse(e.data)
    if (![m.clock, m.received, m.sent].every(Number.isFinite)) return e
    let arrived = origin + now(), middle = (m.clock + arrived) / 2
    if (on) {
      m.received = m.sent = middle + offset
      return new win.MessageEvent('message', { data: JSON.stringify(m) })
    }
    let delay = arrived - m.clock - (m.sent - m.received)
    if (delay < least) {
      least = delay
      offset = (m.received + m.sent) / 2 - middle
    }
    return e
  }
  win.WebSocket = class extends win.WebSocket {
    // deno-lint-ignore no-explicit-any
    addEventListener(type: string, fn: any, opts?: unknown) {
      super.addEventListener(
        type,
        type == 'message' && typeof fn == 'function'
          ? (e: unknown) => fn.call(this, clocked(e))
          : fn,
        opts,
      )
    }
  }

  let RATE = 48_000
  let Offline = win.OfflineAudioContext
  // deno-lint-ignore no-explicit-any
  let sounds: any[] = []
  win.AudioContext = class extends Offline {
    began: number | null = null
    done: Promise<AudioBuffer> | null = null
    constructor() {
      super({ numberOfChannels: 2, length: RATE * room, sampleRate: RATE })
      sounds.push(this)
    }
    get state() {
      return 'running'
    }
    get baseLatency() {
      return 0
    }
    get outputLatency() {
      return 0
    }
    // The page's own pauses are ignored; `to` renders up to a moment.
    resume() {
      return Promise.resolve()
    }
    suspend() {
      return Promise.resolve()
    }
    close() {
      return Promise.resolve()
    }
    async to(at: number) {
      let paused = super.suspend(at)
      if (this.done) super.resume()
      else this.done = super.startRendering()
      await paused
    }
    finish() {
      super.resume()
      return this.done
    }
  }

  let moved = new WeakMap<Animation, number>()
  let animate = (ms: number) => {
    for (let a of win.document.getAnimations() as Animation[]) {
      if (a.playState == 'finished' || a.playState == 'idle') continue
      if (!moved.has(a)) {
        moved.set(a, Number(a.currentTime) || 0)
        a.pause()
      }
      let at = moved.get(a)! + ms
      moved.set(a, at)
      if (at >= Number(a.effect?.getComputedTiming().endTime)) a.finish()
      else a.currentTime = at
    }
  }

  let blind = false
  for (let type of [win.WebGLRenderingContext, win.WebGL2RenderingContext]) {
    for (let name of Object.getOwnPropertyNames(type?.prototype ?? {})) {
      if (!/^draw(Arrays|Elements|RangeElements)/.test(name)) continue
      let draw = type.prototype[name]
      type.prototype[name] = function (...args: unknown[]) {
        if (!blind) draw.apply(this, args)
      }
    }
  }

  let mark = 0
  let film: Film = {
    start: () => {
      if (on) return
      t = real.now()
      on = true
      for (let x of timers.values()) real.clear(x.real)
      for (let x of frames.values()) real.caf(x.real)
    },
    step: async (ms) => {
      let to = t + ms
      while (true) {
        let next: [number, Timer] | null = null
        for (let [id, x] of timers) {
          if (x.at <= to && (!next || x.at < next[1].at)) next = [id, x]
        }
        if (!next) break
        t = Math.max(t, next[1].at)
        fire(next[0])
        await null
      }
      t = to
      animate(ms)
      let due = [...frames.values()]
      frames.clear()
      for (let x of due) safely(() => x.fn(t))
      for (let s of sounds) {
        s.began ??= t - ms
        let at = (t - s.began) / 1000
        if (at < room) await s.to(at)
      }
    },
    blind: (value) => {
      blind = value
    },
    shown: () => new Promise((ok) => real.raf(() => real.raf(() => ok()))),
    mark: () => {
      mark = t
    },
    sound: async (seconds) => {
      let n = Math.round(seconds * RATE)
      let mix = new Float32Array(n * 2)
      let heard = sounds.filter((s) => s.done)
      if (!heard.length) return null
      for (let s of heard) {
        let buffer = await s.finish()
        let from = Math.round((mark - s.began) / 1000 * RATE)
        for (let c = 0; c < 2; c++) {
          let data = buffer.getChannelData(c)
          for (let i = 0; i < n; i++) mix[i * 2 + c] += data[from + i] ?? 0
        }
      }
      let pcm = Int16Array.from(
        mix,
        (v) => Math.max(-1, Math.min(1, v)) * 32767,
      )
      let bytes = new Uint8Array(pcm.buffer), out = ''
      for (let i = 0; i < bytes.length; i += 0x8000) {
        out += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      }
      return win.btoa(out)
    },
  }
  win.film = film
}
