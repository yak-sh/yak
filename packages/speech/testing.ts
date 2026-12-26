/**
 * Calls stood in for: a line a test speaks into, with its speech, its talking
 * model and whoever answers keeping what they were given.
 *
 * @module
 */
import { cleanup } from '@yaks/testing'
import { unbase64 } from './audio.ts'
import type { Around, Call, Line } from './call.ts'
import { converse, type Conversing } from './converse.ts'
import {
  base64,
  OPENAI,
  type Raw,
  type Socket,
  talk,
  type Talked,
  type Told,
} from './mod.ts'
import { type Talking, talking } from './talking.ts'

export * from './call_fixture.ts'

/** The greeting each call opens on. */
export let HI = 'Hi Jeff, Ada here. How can I help?'

// A line whose frames are JSON, a frame's audio as base64.
let lineIn = (format: Raw): Line => ({
  format,
  frame: (data) => {
    let { audio, ...frame } = JSON.parse(data)
    return { ...frame, ...audio ? { audio: unbase64(audio) } : {} }
  },
  play: (audio) => JSON.stringify({ audio: base64(audio) }),
  clear: () => JSON.stringify({ clear: true }),
})

/** A telephone's line. */
export let phoneLine: Line = lineIn({ encoding: 'mulaw', rate: 8000 })
/** A browser's or a voice room's line. */
export let pageLine: Line = lineIn({ encoding: 'linear16', rate: 24_000 })

type Heard = { data?: unknown; code?: number }
type Done = Parameters<Around['done']>[0]

// The far side of a socket: what it was sent, and its events, told by a test.
let wired = () => {
  let on: Record<string, ((e: Heard) => void)[]> = {}
  let sent: string[] = []
  let wire: Socket = {
    send: (data) => void sent.push(String(data)),
    close: () => {},
    addEventListener: (type, f) => void (on[type] ??= []).push(f),
  }
  let fire = (type: string, event: Heard = {}) =>
    on[type]?.forEach((f) => f(event))
  return {
    wire,
    sent,
    fire,
    frame: (f: object) => fire('message', { data: JSON.stringify(f) }),
    played: () => sent.filter((s) => JSON.parse(s).audio).length,
  }
}

/** What a test reads of a stood-in call, and tells its line. */
export type Stood = {
  call: Call
  heard: Uint8Array[]
  asked: string[]
  said: string[]
  done: Done[]
  sent: string[]
  /** a frame from the caller's side of the line */
  frame: (f: object) => void
  /** how many frames of audio were played to the caller */
  played: () => number
}

/** One call around a model that reads and writes. */
export let calling = (
  ack?: string[],
  more: Partial<Conversing> = {},
): Stood & {
  told: () => Told
  /** the caller's turn ended, saying `text` */
  end: (text: string) => void
  /** the provider's side of the line, closed with `code` */
  hangup: (code?: number) => void
} => {
  let { wire, sent, fire, frame, played } = wired()
  let told!: Told
  let heard: Uint8Array[] = []
  let asked: string[] = [], said: string[] = []
  let done: Done[] = []
  let call = converse({
    call: 'v3:c',
    stream: { wire, line: phoneLine },
    listen: (t) => {
      told = t
      return {
        send: (audio) => void heard.push(audio),
        spent: () => ({ seconds: 1, dollars: 0.5 }),
        close: () => ({ seconds: 1, dollars: 0.5 }),
      }
    },
    say: (text) => {
      said.push(text)
      return Promise.resolve(new Response(new Uint8Array(1000)).body!)
    },
    ask: (text) => Promise.resolve(void asked.push(text)),
    hello: HI,
    charge: () => Promise.resolve(),
    done: (used) => Promise.resolve(void done.push(used)),
    hangup: () => Promise.resolve(),
    ack,
    report: (e) => {
      throw e
    },
    ...more,
  })
  cleanup(() => {
    frame({ stop: true })
    return call.ended
  })
  return {
    call,
    told: () => told,
    end: (text) => told.end({ speaker: 0, text }),
    heard,
    asked,
    said,
    done,
    sent,
    frame,
    played,
    hangup: (code) => fire('close', { code }),
  }
}

/** One call a model hears and speaks itself: the model stood in for, or with
 * `real` OpenAI's realtime stream, its messages told by the test. `given`
 * stands in for what the call is given. */
export let talkingCall = (
  real = false,
  given: Partial<Talking> = {},
  line: Line = phoneLine,
): Stood & {
  told: () => Talked
  /** what its stream was opened on: the call's one greeting */
  opened: string[]
  noted: [string, boolean][]
  known: string[]
  /** messages from the realtime stream */
  tell: (events: object[]) => void
  /** what was sent on the realtime stream */
  streamed: Record<string, unknown>[]
} => {
  let { wire, sent, frame, played } = wired()
  let told!: Talked
  let heard: Uint8Array[] = [], said: string[] = [], asked: string[] = []
  let noted: [string, boolean][] = [], known: string[] = []
  let opened: string[] = []
  let done: Done[] = []
  let stream = wired()
  let streamed: Record<string, unknown>[] = []
  let call = talking({
    call: 'v3:t',
    names: { ask: 'ask', notes: 'take_notes', answers: 'the Operator' },
    stream: { wire, line },
    talk: (t, opens) => {
      told = t
      opened.push(opens)
      if (real) {
        return talk({
          provider: OPENAI,
          key: 'k1',
          format: line.format,
          instructions: 'Be the Operator.',
          tools: [],
          told: t,
          opens,
          open: () => ({
            ...stream.wire,
            send: (data) => void streamed.push(JSON.parse(String(data))),
          }),
        })
      }
      return {
        send: (audio) => void heard.push(audio),
        say: (text) => void said.push(text),
        tell: (text) => void known.push(text),
        spent: () => ({ seconds: 1, dollars: 0.25 }),
        close: () => ({ seconds: 1, dollars: 0.25 }),
      }
    },
    note: (text, said) => Promise.resolve(void noted.push([text, said])),
    ask: (text) => Promise.resolve(void asked.push(text)),
    hello: HI,
    charge: () => Promise.resolve(),
    done: (used) => Promise.resolve(void done.push(used)),
    hangup: () => Promise.resolve(),
    report: (e) => {
      throw e
    },
    ...given,
  })
  stream.fire('open')
  return {
    call,
    told: () => told,
    heard,
    said,
    opened,
    asked,
    noted,
    known,
    done,
    sent,
    frame,
    played,
    tell: (events) => events.forEach(stream.frame),
    streamed,
  }
}
