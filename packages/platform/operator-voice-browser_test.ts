import { equal, test, until } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { mountVoice } from './operator-voice-browser.ts'
import { VoiceControls } from './operator-voice-view.ts'

// A browser for the call: a page with the controls' template, a microphone,
// an audio context and the call's socket, each recording what it was asked.
// `display`, where given, is the browser's screen picker, and the browser
// makes its own connection to the model, which carries what is shared.
let browser = (
  display?: () => Promise<unknown>,
  replace: (track: unknown) => Promise<void> = () => Promise.resolve(),
) => {
  let { document } = parseHTML(
    `<html><head></head><body><button data-voice hidden>Voice</button>${
      renderToStaticMarkup(h(VoiceControls, { operator: 'Elihu' }))
    }</body></html>`,
  )
  let did: string[] = []
  class Socket extends EventTarget {
    static OPEN = 1
    readyState = 1
    constructor(_: URL) {
      super()
      socket = this
    }
    send(data: string) {
      did.push(`sent ${data}`)
    }
    close() {
      did.push('socket closed')
    }
  }
  let socket: Socket | undefined
  let track = {
    enabled: true,
    addEventListener: () => {},
    stop: () => did.push('microphone stopped'),
  }
  let fakes = {
    location: new URL('https://jeff.yaks.app/'),
    reportError: (error: Error) => did.push(`reported ${error.name}`),
    WebSocket: Socket,
    AudioWorkletNode: class {
      port = {}
      connect = (x: unknown) => x
    },
    AudioContext: class {
      state = 'running'
      audioWorklet = { addModule: () => Promise.resolve() }
      resume = () => Promise.resolve()
      close = () => (did.push('audio closed'), Promise.resolve())
      createMediaStreamSource = () => ({ connect: (x: unknown) => x })
      createAnalyser = () => ({
        fftSize: 512,
        connect: (x: unknown) => x,
        getFloatTimeDomainData: () => {},
      })
      destination = {}
    },
    navigator: {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      mediaDevices: {
        getUserMedia: () =>
          Promise.resolve({
            getTracks: () => [track],
            getAudioTracks: () => [track],
          }),
        getDisplayMedia: display,
      },
    },
    RTCPeerConnection: display &&
      class extends EventTarget {
        iceGatheringState = 'complete'
        localDescription = { sdp: 'offer' }
        addTrack() {}
        addTransceiver() {
          return { sender: { replaceTrack: replace } }
        }
        createDataChannel() {}
        createOffer = () => Promise.resolve({})
        setLocalDescription = () => Promise.resolve()
        setRemoteDescription = () => Promise.resolve()
        close() {}
      },
  }
  let saved = Object.fromEntries(
    Object.keys(fakes).map((
      k,
    ) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  )
  for (let [k, v] of Object.entries(fakes)) {
    Object.defineProperty(globalThis, k, {
      value: v,
      configurable: true,
      writable: true,
    })
  }
  let trigger = document.querySelector<HTMLElement>('[data-voice]')!
  let off = new AbortController()
  mountVoice(
    trigger,
    { at: '/voice', worklet: '/mic.js', style: '/call.css' },
    off.signal,
  )
  return {
    document,
    did,
    trigger,
    socket: () => socket,
    restore: () => {
      // A call left running would keep the next test's Voice from starting one.
      document.querySelector<HTMLElement>('[data-call-end]')?.click()
      off.abort()
      for (let [k, d] of Object.entries(saved)) {
        if (d) Object.defineProperty(globalThis, k, d)
        else delete (globalThis as Record<string, unknown>)[k]
      }
    },
  }
}

test('End stops the microphone and the voice and removes the controls at once, leaving the server to hang up', async () => {
  let b = browser()
  try {
    b.trigger.click()
    await until(() => !!b.socket())
    b.socket()!.dispatchEvent(
      new MessageEvent('message', { data: '{"ready":true}' }),
    )
    let bar = () => b.document.querySelector('.VoiceCall')
    equal(!!bar(), true)
    b.document.querySelector<HTMLElement>('[data-call-end]')!.click()
    equal(bar(), null)
    equal(b.did, ['sent end', 'microphone stopped', 'audio closed'])
    // The server closes the socket once it has heard the last words.
    b.socket()!.dispatchEvent(new CloseEvent('close', { code: 1000 }))
    equal(b.did.includes('socket closed'), false)
  } finally {
    b.restore()
  }
})

test('a hidden page tells the call it is away, and a shown one that it is back', async () => {
  let b = browser()
  try {
    b.trigger.click()
    await until(() => !!b.socket())
    b.socket()!.dispatchEvent(
      new MessageEvent('message', { data: '{"ready":true}' }),
    )
    let seen = b.document.defaultView as unknown as typeof globalThis
    let state = 'hidden'
    Object.defineProperty(b.document, 'visibilityState', {
      get: () => state,
      configurable: true,
    })
    b.document.dispatchEvent(new seen.Event('visibilitychange'))
    state = 'visible'
    b.document.dispatchEvent(new seen.Event('visibilitychange'))
    equal(b.did.filter((d) => /^sent (hidden|shown)$/.test(d)), [
      'sent hidden',
      'sent shown',
    ])
  } finally {
    b.restore()
  }
})

// A call whose model has answered the browser's own connection, so Camera and
// Share screen are shown.
let answered = async (b: ReturnType<typeof browser>) => {
  b.trigger.click()
  await until(() => !!b.socket())
  b.socket()!.dispatchEvent(
    new MessageEvent('message', { data: '{"answer":"sdp"}' }),
  )
  b.socket()!.dispatchEvent(
    new MessageEvent('message', { data: '{"ready":true}' }),
  )
  let screen = b.document.querySelector<HTMLButtonElement>(
    '[data-call-screen]',
  )!
  await until(() => !screen.hidden)
  let note = b.document.querySelector<HTMLElement>('[data-call-note]')!
  return {
    screen,
    status: () => b.document.querySelector('[data-call-status]')!.textContent,
    note: () => note.hidden ? null : note.textContent,
  }
}

test('a screen the computer will not let the browser share is asked for once, and the caller told where to allow it', async () => {
  let asked = 0
  let refuse = (_: unknown) => {}
  let b = browser(() => (asked++, new Promise((_, no) => refuse = no)))
  try {
    let call = await answered(b)
    call.screen.click()
    call.screen.click()
    await until(() => asked > 0)
    equal(asked, 1)
    equal(call.screen.disabled, true)
    refuse(new DOMException('Permission denied by system', 'NotAllowedError'))
    await until(() => !call.screen.disabled)
    // Still there, whole, once the call moves on.
    b.socket()!.dispatchEvent(
      new MessageEvent('message', { data: '{"state":"working"}' }),
    )
    equal(call.status(), 'Working…')
    equal(
      /System Settings.*Screen & System Audio Recording.*reopen the browser/
        .test(call.note()!),
      true,
    )
    equal(asked, 1)
    // Only the caller's own press asks again.
    call.screen.click()
    await until(() => asked == 2)
    equal(call.note(), null)
  } finally {
    b.restore()
  }
})

test('a screen picker the caller closed leaves the call as it was', async () => {
  let b = browser(() =>
    Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
  )
  try {
    let call = await answered(b)
    call.screen.click()
    await until(() => !call.screen.disabled)
    equal(call.status(), 'Listening')
    equal(call.note(), null)
    equal(call.screen.getAttribute('aria-pressed'), 'false')
  } finally {
    b.restore()
  }
})

test('what the caller shares shows in their own view at once, and is let go when the model cannot be given it', async () => {
  let stopped = 0
  let shown = { addEventListener: () => {}, stop: () => stopped++ }
  let media = { getVideoTracks: () => [shown], getTracks: () => [shown] }
  let refuse = (_: unknown) => {}
  let b = browser(
    () => Promise.resolve(media),
    () => new Promise((_, no) => refuse = no),
  )
  try {
    let call = await answered(b)
    let view = b.document.querySelector<HTMLVideoElement>('[data-call-view]')!
    call.screen.click()
    // Shown while the connection is still taking it.
    await until(() => !view.hidden)
    equal(view.srcObject as unknown, media)
    equal(call.screen.getAttribute('aria-pressed'), 'true')
    refuse(new DOMException('The sender was stopped', 'InvalidStateError'))
    await until(() => view.hidden)
    equal(view.srcObject, null)
    equal(stopped, 1)
    equal(call.screen.getAttribute('aria-pressed'), 'false')
    equal(call.note(), 'The screen could not be shared. You can keep talking.')
    equal(b.did.includes('reported InvalidStateError'), true)
    equal(b.did.includes('sent video:screen'), false)
  } finally {
    b.restore()
  }
})
