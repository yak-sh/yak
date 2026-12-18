import { equal, test, until } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { mountVoice } from './operator-voice-browser.ts'
import { VoiceControls } from './operator-voice-view.ts'

// A browser for the call: a page with the controls' template, a microphone,
// an audio context and the call's socket, each recording what it was asked.
let browser = () => {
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
      destination = {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: () =>
          Promise.resolve({
            getTracks: () => [track],
            getAudioTracks: () => [track],
          }),
      },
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
