// The document outlives a page transition. One call owns the mic, socket and
// controls until it ends. The composer only supplies an entry point to it.
import { microphone, player } from './operator-voice-audio.ts'
import type { VoiceState } from './operator-voice.ts'

type Door = {
  at: string
  worklet: string
  style: string
  /** the subprotocols its socket bears its credential in, in a frame that
   * signs in by ticket (./socket-bearer.ts) */
  protocols?: string[]
  /** the page the call is beside, which goes to the Operator as it starts
   * and each time it changes (`voicePage`) */
  page?: () => unknown
  /** Chrome would not let the page hear the person, which a frame in the
   * yaks.app extension asks the extension to allow */
  denied?: () => void
}

type CallFrame = {
  ready?: true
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
  let meter = bar.querySelector<HTMLMeterElement>('meter')!
  let room = doc.getElementById('operator-voice') ?? doc.body
  room.append(bar)
  return {
    bar,
    mute,
    end,
    status,
    level: (value: number) => {
      let level = Math.round(value * 20) / 20
      if (meter.value != level) meter.value = level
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
  { at, worklet, style, protocols, page, denied }: Door,
  trigger: HTMLElement,
) => {
  let ui = draw(template, style)
  let context: AudioContext | undefined
  let wire: WebSocket | undefined
  let mic: MediaStreamTrack | undefined
  let live = false, speaking = false
  let state: VoiceState = 'listening'
  let released = new AbortController()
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
  let release = (error?: string) => {
    if (released.signal.aborted) return
    released.abort()
    wire?.close()
    if (context) void context.close().catch(reportError)
    if (active?.bar == ui.bar) active = undefined
    if (error) {
      status(error)
      ui.mute.hidden = true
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
  // last words before it hangs up (operator-calls.ts `drain`), so the socket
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
  let beside = (now: unknown) => {
    if (live && wire?.readyState == WebSocket.OPEN) {
      wire.send('page:' + JSON.stringify(now ?? null))
    }
  }
  active = { bar: ui.bar, move, page: beside }
  ui.end.onclick = end
  addEventListener('pagehide', () => release(), {
    signal: released.signal,
    once: true,
  })
  try {
    context = new AudioContext()
    let resumed = context.resume()
    let recording = microphone(
      context,
      worklet,
      released.signal,
      (audio, level) => {
        if (!live) return
        ui.level(mic?.enabled ? level : 0)
        if (
          wire?.readyState == WebSocket.OPEN && wire.bufferedAmount < 64_000
        ) {
          wire.send(audio)
        }
      },
    )
    mic = (await Promise.all([recording, resumed]))[0]
    mic.addEventListener('ended', () => release('The microphone disconnected.'))
    let output = player(context, (on) => {
      if (speaking == on) return
      speaking = on
      show()
    })
    let socket = new URL(address)
    socket.protocol = location.protocol == 'https:' ? 'wss:' : 'ws:'
    wire = new WebSocket(socket, protocols)
    let timer = setTimeout(() => release(unavailable), 15_000)
    released.signal.addEventListener('abort', () => clearTimeout(timer))
    wire.addEventListener('message', ({ data }) => {
      if (released.signal.aborted) return
      let frame = JSON.parse(data) as CallFrame
      if (frame.error) return release(frame.error)
      if (frame.clear) output.clear()
      if (frame.ready) {
        clearTimeout(timer)
        live = true
        ui.mute.disabled = false
        if (app != (address.searchParams.get('app') ?? '')) {
          wire!.send('app:' + app)
        }
        if (page) beside(page())
      }
      if (frame.state) state = frame.state
      if (frame.audio) output.play(frame.audio)
      if (live) show()
    })
    wire.addEventListener(
      'close',
      ({ code }) => release(code == 1000 && live ? undefined : unavailable),
    )
    let gesture = () => {
      if (context?.state != 'running') void context?.resume().catch(reportError)
    }
    trigger.ownerDocument.addEventListener('pointerdown', gesture, {
      signal: released.signal,
    })
    // A hidden page may stop its microphone, as a phone's browser does, and
    // send nothing until it is shown: the call is told, so that a line quiet
    // while hidden ends without being reported lost.
    let doc = trigger.ownerDocument
    doc.addEventListener('visibilitychange', () => {
      let hidden = doc.visibilityState == 'hidden'
      if (live && wire?.readyState == WebSocket.OPEN) {
        wire.send(hidden ? 'hidden' : 'shown')
      }
    }, { signal: released.signal })
    ui.mute.onclick = () => {
      if (!mic) return
      mic.enabled = !mic.enabled
      ui.mute.setAttribute('aria-pressed', String(!mic.enabled))
      ui.mute.textContent = mic.enabled ? 'Mute' : 'Unmute'
      show()
    }
  } catch (error) {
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
