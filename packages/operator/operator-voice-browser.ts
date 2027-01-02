// The document outlives a page transition. One call owns the mic, socket and
// controls until it ends. The composer only supplies an entry point to it.
import { anySignal, type Clock, system } from '@yaks/fp'
import { SIDECAR } from '@yaks/platform/names'
import { fill } from '@yaks/ui/meter-browser'
import { loudness, microphone, player } from './operator-voice-audio.ts'
import type { VoiceState } from './operator-voice.ts'
import { type Peer, peer } from './operator-voice-rtc.ts'

type Door = {
  at: string
  worklet: string
  style: string
  /** the subprotocols its socket bears its credential in, in a frame that
   * signs in by ticket (@yaks/identity/socket-bearer) */
  protocols?: string[]
  /** the page the call is beside, which goes to the Operator as it starts
   * and each time it changes (`voicePage`) */
  page?: () => unknown
  /** Chrome would not let the page hear the person, which a frame in the
   * yaks.app extension asks the extension to allow */
  denied?: () => void
  /** what times the meter's readings */
  clock?: Clock
}

type CallFrame = {
  ready?: true
  /** the talking model's answer to the browser's WebRTC offer */
  answer?: string
  audio?: string
  clear?: true
  state?: VoiceState
  error?: string
}

let unavailable = 'Voice call interrupted. Click Voice to try again.'
let microphoneError = (error: unknown) => {
  if (error instanceof DOMException && error.name == 'NotAllowedError') {
    return 'Allow microphone access in your browser’s settings, then try again.'
  }
  if (error instanceof DOMException && error.name == 'NotFoundError') {
    return 'No microphone was found. Connect a microphone, then try again.'
  }
  return null
}
// Why the camera or screen was not shared, or null where the person only
// closed the browser's picker. Chrome says a refusal the computer made, as
// macOS does until the browser may record the screen, "by system": allowed
// there, the browser must be reopened, so asking again would only ask again.
let videoError = (
  error: unknown,
  source: Source,
  mac: boolean,
): string | null => {
  if (!(error instanceof DOMException) || error.name != 'NotAllowedError') {
    return `The ${source} could not be shared. You can keep talking.`
  }
  if (/by system/i.test(error.message)) {
    let allow = mac
      ? `On your Mac, open System Settings, then Privacy & Security, then ${
        source == 'screen' ? 'Screen & System Audio Recording' : 'Camera'
      }, and turn on your browser.`
      : `Allow your browser to use the ${source} in your computer’s privacy settings.`
    return `Your computer stopped the browser from sharing the ${source}. ` +
      `${allow} Then quit and reopen the browser, and press ${
        source == 'screen' ? 'Share screen' : 'Camera'
      } again.`
  }
  return source == 'screen'
    ? null
    : 'Allow the camera in your browser’s settings to share it.'
}

// What the caller can show the model.
type Source = 'camera' | 'screen'

// A camera or screen the person, their browser or their computer would not
// give: theirs to change, not a failure of the call's.
let refused = (error: unknown) =>
  error instanceof DOMException &&
  ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'AbortError']
    .includes(error.name)

let draw = (template: HTMLTemplateElement, style: string) => {
  let doc = template.ownerDocument
  if (!doc.querySelector('link[data-call-style]')) {
    let link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = style
    link.dataset.callStyle = ''
    doc.head.append(link)
  }
  let bar = template.content.firstElementChild!.cloneNode(true) as HTMLElement
  let status = bar.querySelector<HTMLElement>('[data-call-status]')!
  let mute = bar.querySelector<HTMLButtonElement>('[data-call-mute]')!
  let end = bar.querySelector<HTMLButtonElement>('[data-call-end]')!
  let meter = bar.querySelector<HTMLElement>('[role=meter]')!
  let shown = 0
  let camera = bar.querySelector<HTMLButtonElement>('[data-call-camera]')
  // A phone's browser shares a camera and has no way to share its screen.
  let screen = typeof navigator.mediaDevices?.getDisplayMedia == 'function'
    ? bar.querySelector<HTMLButtonElement>('[data-call-screen]')
    : null
  let view = bar.querySelector<HTMLVideoElement>('[data-call-view]')
  let note = bar.querySelector<HTMLElement>('[data-call-note]')!
  // The account pill is kept across page swaps, just like the standalone
  // call mount used by embedded chat. Its panes share the call's stack.
  let sidecar = doc.getElementById(SIDECAR)
  let room = sidecar ?? doc.getElementById('operator-voice') ?? doc.body
  room.prepend(bar)
  return {
    bar,
    mute,
    end,
    status,
    camera,
    screen,
    view,
    // Says what the caller must do, until it is cleared with null.
    say: (message: string | null) => {
      note.textContent = message ?? ''
      note.hidden = !message
    },
    level: (value: number) => {
      let level = Math.round(value * 20) / 20
      if (shown != level) fill(meter, shown = level)
    },
  }
}

let active: {
  bar: HTMLElement
  move: (next: URL) => void
  page: (page: unknown) => void
} | undefined

/** Tell the call which app the conversation now has open. */
export let moveVoice = (next: URL): void => active?.move(next)

/** Tell the call the page now beside it, or null for none. */
export let voicePage = (page: unknown): void => active?.page(page)

let start = async (
  template: HTMLTemplateElement,
  { at, worklet, style, protocols, page, denied, clock = system }: Door,
  trigger: HTMLElement,
) => {
  let ui = draw(template, style)
  let doc = trigger.ownerDocument
  let context: AudioContext | undefined
  let wire: WebSocket | undefined
  let mic: MediaStreamTrack | undefined
  let output: ReturnType<typeof player> | undefined
  let live = false, speaking = false
  let state: VoiceState = 'listening'
  let released = new AbortController()
  // The browser's own connection to the model, where it makes one: its
  // microphone and what it shares go there, the model's voice comes back,
  // and the socket carries the rest. `got` once the call sent its answer,
  // `answered` once the connection took it.
  let rtc:
    | { peer: Peer; off: AbortController; got: boolean; answered: boolean }
    | undefined
  // What the caller shows the model: their camera or their screen.
  let seen: { source: Source; track: MediaStreamTrack } | undefined
  let status = (label: string) => {
    if (ui.status.textContent != label) ui.status.textContent = label
  }
  let show = () => {
    status(
      speaking
        ? 'Speaking…'
        : state == 'working'
        ? 'Working…'
        : mic?.enabled
        ? 'Listening'
        : 'Microphone muted',
    )
  }
  let tell = (frame: string) => {
    if (live && wire?.readyState == WebSocket.OPEN) wire.send(frame)
  }
  let release = (error?: string) => {
    if (released.signal.aborted) return
    released.abort()
    ui.level(0)
    seen?.track.stop()
    seen = undefined
    wire?.close()
    if (context) void context.close().catch(reportError)
    if (active?.bar == ui.bar) active = undefined
    if (error) {
      status('Call ended')
      ui.say(error)
      for (let b of [ui.mute, ui.camera, ui.screen]) if (b) b.hidden = true
      if (ui.view) ui.view.hidden = true
      ui.end.disabled = false
      ui.end.textContent = 'Dismiss'
      ui.end.onclick = () => ui.bar.remove()
      return
    }
    ui.bar.remove()
    if (trigger.isConnected) trigger.focus()
  }
  // End stops the microphone and the Operator's voice and removes the
  // controls at once. The server still listens a moment for the caller's
  // last words before it hangs up (@yaks/speech/call `drain`), so the socket
  // is left for it to close, and closed here only if it never does.
  let end = () => {
    if (!live || wire?.readyState != WebSocket.OPEN) return release()
    let socket = wire
    wire = undefined
    socket.send('end')
    let timer = setTimeout(() => socket.close(), 5000)
    socket.addEventListener('close', () => clearTimeout(timer), { once: true })
    release()
  }
  let failed = (error: unknown) => {
    if (released.signal.aborted) return
    let message = microphoneError(error)
    if (!message) reportError(error)
    if (
      denied && error instanceof DOMException && error.name == 'NotAllowedError'
    ) {
      denied()
      return release(
        'Allow the microphone in the tab that opened, then press Voice again.',
      )
    }
    release(message ?? unavailable)
  }
  let address = new URL(at, location.href)
  let app = address.searchParams.get('app') ?? ''
  let move = (next: URL) => {
    if (next.pathname != address.pathname || next.origin != address.origin) {
      return
    }
    let shown = next.searchParams.get('app') ?? ''
    if (shown == app) return
    app = shown
    if (wire?.readyState == WebSocket.OPEN) wire.send('app:' + app)
  }
  let beside = (now: unknown) => tell('page:' + JSON.stringify(now ?? null))
  active = { bar: ui.bar, move, page: beside }
  ui.end.onclick = end
  addEventListener('pagehide', () => release(), {
    signal: released.signal,
    once: true,
  })
  // Sharing: one source at a time, the model told as it starts and stops.
  let pressed = () => {
    for (let [b, source] of [[ui.camera, 'camera'], [ui.screen, 'screen']]) {
      ;(b as HTMLElement | null)?.setAttribute(
        'aria-pressed',
        String(seen?.source == source),
      )
    }
  }
  // The caller's own view of what they share: shown as the browser hands it
  // over, whatever the connection makes of it, and played here rather than
  // left to autoplay, which a browser may hold back.
  let preview = (media: MediaStream | null) => {
    let view = ui.view
    if (!view) return
    view.srcObject = media
    view.hidden = !media
    if (!media) return
    view.muted = true
    void view.play?.()?.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name == 'AbortError')) {
        reportError(error)
      }
    })
  }
  // What was taken to share is let go: the camera or screen stops.
  let drop = () => {
    let was = seen
    if (!was) return
    seen = undefined
    was.track.stop()
    preview(null)
    pressed()
    return was
  }
  let unshare = async () => {
    if (!drop()) return
    await rtc?.peer.share(null)
    tell('video:')
  }
  // One ask at a time: a press while the browser or the computer is still
  // asking would only ask again.
  let asking = false
  let busy = (on: boolean) => {
    asking = on
    for (let b of [ui.camera, ui.screen]) if (b) b.disabled = on
  }
  let share = async (source: Source) => {
    if (!rtc?.answered || asking) return
    let was = seen?.source
    busy(true)
    ui.say(null)
    try {
      await unshare()
      if (was == source) return
      let media = source == 'camera'
        ? await navigator.mediaDevices.getUserMedia({ video: true })
        : await navigator.mediaDevices.getDisplayMedia!({
          video: true,
          audio: false,
        })
      let [track] = media.getVideoTracks()
      if (released.signal.aborted || !rtc || !track) {
        return media.getTracks().forEach((t) => t.stop())
      }
      seen = { source, track }
      // Stopped from the browser's own bar, as a shared screen can be.
      track.addEventListener('ended', () => {
        if (seen?.track == track) void unshare()
      })
      preview(media)
      pressed()
      await rtc.peer.share(track)
      tell('video:' + source)
    } catch (error) {
      // Nothing stays half shared: a camera the model never got is let go,
      // so the next press asks again rather than turning it off.
      drop()
      if (!refused(error)) reportError(error)
      ui.say(videoError(error, source, /Mac/.test(navigator.userAgent ?? '')))
    } finally {
      busy(false)
    }
  }
  if (ui.camera) ui.camera.onclick = () => void share('camera')
  if (ui.screen) ui.screen.onclick = () => void share('screen')
  // The socket's audio both ways: where the browser makes no connection of
  // its own, or the call's model takes none.
  let overSocket = async () => {
    mic = await microphone(
      context!,
      worklet,
      released.signal,
      (audio, level) => {
        if (!live) return
        ui.level(speaking ? output!.level() : mic?.enabled ? level : 0)
        if (
          wire?.readyState == WebSocket.OPEN && wire.bufferedAmount < 64_000
        ) {
          wire.send(audio)
        }
      },
    )
    mic.addEventListener('ended', () => release('The microphone disconnected.'))
    output = player(context!, (on) => {
      if (speaking == on) return
      speaking = on
      show()
    })
  }
  // A connection of the browser's own, its offer sent as the socket opens.
  let connecting = async () => {
    let off = new AbortController()
    let signal = anySignal([released.signal, off.signal])
    let stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
      },
    })
    let stop = () => stream.getTracks().forEach((track) => track.stop())
    if (signal.aborted) stop()
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once: true })
    mic = stream.getAudioTracks()[0]
    mic.addEventListener('ended', () => release('The microphone disconnected.'))
    let voice = doc.createElement('audio')
    voice.autoplay = true
    signal.addEventListener('abort', () => voice.srcObject = null)
    let heard: (() => number) | undefined
    let made = await peer(
      stream,
      voice,
      signal,
      (s) => heard = loudness(context!, s),
    )
    let level = loudness(context!, stream)
    // Whether the model is speaking, and the meter: its voice while it is,
    // else the caller's.
    let read = () => {
      if (!live || !rtc?.answered) return
      let theirs = heard?.() ?? 0
      let on = theirs > 0.02
      if (on != speaking) speaking = on, show()
      ui.level(on ? theirs : mic?.enabled ? level() : 0)
    }
    let next = () =>
      clock.after(100, () => {
        stopReading = next()
        read()
      })
    let stopReading = next()
    // Its audio goes elsewhere, so the socket says the caller is still on.
    let beat = setInterval(() => tell('beat'), 2000)
    signal.addEventListener('abort', () => {
      stopReading()
      clearInterval(beat)
    })
    rtc = { peer: made, off, got: false, answered: false }
  }
  try {
    context = new AudioContext()
    let resumed = context.resume()
    await Promise.all([
      globalThis.RTCPeerConnection ? connecting() : overSocket(),
      resumed,
    ])
    let socket = new URL(address)
    socket.protocol = location.protocol == 'https:' ? 'wss:' : 'ws:'
    if (rtc) socket.searchParams.set('rtc', '')
    let opened = wire = new WebSocket(socket, protocols)
    if (rtc) {
      let offer = rtc.peer.offer
      let send = () => opened.send('offer:' + offer)
      if (opened.readyState == WebSocket.OPEN) send()
      else opened.addEventListener('open', send, { once: true })
    }
    let timer = setTimeout(() => release(unavailable), 15_000)
    released.signal.addEventListener('abort', () => clearTimeout(timer))
    opened.addEventListener('message', ({ data }) => {
      if (released.signal.aborted) return
      let frame = JSON.parse(data) as CallFrame
      if (frame.error) return release(frame.error)
      if (frame.clear) output?.clear()
      if (frame.answer && rtc) {
        let mine = rtc
        mine.got = true
        mine.peer.answered(frame.answer).then(() => {
          mine.answered = true
          for (let b of [ui.camera, ui.screen]) if (b) b.hidden = false
        }, failed)
      }
      if (frame.ready) {
        clearTimeout(timer)
        live = true
        ui.mute.disabled = false
        // A model that takes no connection of the browser's own hears it
        // over the socket.
        if (rtc && !rtc.got) {
          rtc.off.abort()
          rtc = undefined
          void overSocket().then(show, failed)
        }
        if (app != (address.searchParams.get('app') ?? '')) {
          opened.send('app:' + app)
        }
        if (page) beside(page())
      }
      if (frame.state) state = frame.state
      if (frame.audio) output?.play(frame.audio)
      if (live) show()
    })
    opened.addEventListener(
      'close',
      ({ code }) => release(code == 1000 && live ? undefined : unavailable),
    )
    let gesture = () => {
      if (context?.state != 'running') void context?.resume().catch(reportError)
    }
    doc.addEventListener('pointerdown', gesture, { signal: released.signal })
    // A hidden page may stop its microphone, as a phone's browser does, and
    // send nothing until it is shown: the call is told, so that a line quiet
    // while hidden ends without being reported lost.
    doc.addEventListener('visibilitychange', () => {
      tell(doc.visibilityState == 'hidden' ? 'hidden' : 'shown')
    }, { signal: released.signal })
    ui.mute.onclick = () => {
      if (!mic) return
      mic.enabled = !mic.enabled
      ui.mute.setAttribute('aria-pressed', String(!mic.enabled))
      ui.mute.textContent = mic.enabled ? 'Mute' : 'Unmute'
      show()
    }
  } catch (error) {
    failed(error)
  }
}

/** Mount the control in the current composer. Aborting the view only
 * removes its click handler. The call is released on pagehide or End. */
export let mountVoice = (
  trigger: HTMLElement | null,
  door: Door,
  signal: AbortSignal,
): void => {
  if (!trigger) return
  // Drawn from the first paint; a browser that streams no audio has none.
  if (
    !globalThis.AudioContext || !globalThis.AudioWorkletNode ||
    !navigator.mediaDevices?.getUserMedia
  ) return void (trigger.hidden = true)
  moveVoice(new URL(door.at, location.href))
  trigger.addEventListener('click', () => {
    if (active) {
      return void active.bar.querySelector<HTMLElement>('[data-call-end]')
        ?.focus()
    }
    let doc = trigger.ownerDocument
    let template = doc.querySelector<HTMLTemplateElement>(
      'template[data-call-controls]:not([hidden] *)',
    )
    if (!template) return
    doc.querySelector('.VoiceCall')?.remove()
    void start(template, door, trigger)
  }, { signal })
}
