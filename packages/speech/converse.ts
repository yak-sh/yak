// A call around a model that reads and writes: the caller heard a turn at a
// time, and the answer spoken a sentence at a time as it is written.
import { type Around, type Call, carry, GOODBYE, plain } from './call.ts'
import { voiceFeedback } from './feedback.ts'
import {
  first,
  type Fragment,
  Lost,
  type Raw,
  sounds,
  spokenProse,
  type Told,
  type Turns,
} from './mod.ts'

// A sentence ends at its stop and the space after it; what is left waits for
// more words.
let SENTENCE = /^(.+?[.!?])(?:["')\]]*)\s+/s

// What a call hears with: it closes its stream, never waiting on the turns
// it was still hearing.
type Heard = Omit<Turns, 'end'>

/** A call heard and spoken around a model that reads and writes. */
export type Conversing = Around & {
  /** audio heard a turn at a time */
  listen: (told: Told) => Heard
  /** text spoken as raw samples in the line's format */
  say: (
    text: string,
    signal?: AbortSignal,
  ) => Promise<ReadableStream<Uint8Array>>
  /** Each line spoken to the caller, or heard from them. */
  note?: (
    text: string,
    said: boolean,
    key?: string,
    parts?: Fragment[],
  ) => Promise<void>
  hearing?: Told['hearing']
  /** what is said, one after another, when a caller's turn has had no
   * answer for `wait` milliseconds */
  ack?: string[]
  /** how long a caller waits in silence before an acknowledgement: WAIT */
  wait?: number
}

// The least audio sent to the line at once: a tenth of a second in its
// format.
let chunkOf = (format: Raw) =>
  format.rate / 10 * (format.encoding == 'linear16' ? 2 : 1)

// How long a caller hears nothing after their turn before an
// acknowledgement fills it: a quick answer comes with none.
let WAIT = 2000

// What a caller hears when their request fails on our side, a different
// line each time it fails again, never the error's own words.
let SORRY = [
  "Hmm, I'm sorry, something went wrong on our end and I couldn't do that. It's been reported.",
  "I'm sorry, I'm still running into errors with that. Someone is looking into it.",
  'Apologies, that failed again on our side. You could try me again a little later, or send it as a text.',
]
let sorry = (n: number) => SORRY[Math.min(n, SORRY.length - 1)]

/**
 * One call's conversation, heard and spoken around a model that reads
 * and writes: the caller's turns given to it (`ask`), and what it writes spoken back a
 * sentence at a time, what it wrote before a tool said before the tool runs.
 * A turn with nothing said for `wait` is acknowledged, said then, so in the
 * voice set then; a caller who starts talking stops whatever is
 * playing.
 */
export let converse = (o: Conversing): Call => {
  let asked = false, streamed = false, buffer = '', failed = 0
  // The caller's turns, and whether anything was said since the last ended.
  let turn = 0, spoke = false, acks = 0
  // Each barge-in starts a new generation; speech of an older one is dropped.
  let generation = 0
  let chain = Promise.resolve()
  let stream: Heard | undefined
  // The call's greeting plays before the caller is heard: what they say
  // over it, a hello or the sound of picking up, starts no turn, which
  // would stop the greeting and be answered with another.
  let opens = o.stream && plain(o.hello)
    ? first(o.stream.line.format)
    : undefined
  let chunk = o.stream ? chunkOf(o.stream.line.format) : 800
  let c = carry(
    o,
    (audio) => stream?.send(opens ? opens.heard(audio) : audio),
    () => stream?.spent().dollars ?? 0,
    () => {
      feedback.clear()
      stream?.close()
    },
  )
  let queue = (play: (mine: number) => Promise<void>) => {
    let mine = generation
    chain = chain.then(() =>
      mine == generation && !c.over() ? play(mine) : undefined
    ).catch(c.report)
  }
  // `lead` is told the audio as it is given to the line, and that it all was.
  let speak = (
    text: string,
    answer = true,
    lead?: typeof opens,
    signal?: AbortSignal,
  ) => {
    let words = plain(text)
    if (!words || c.over()) return
    spoke = true
    queue(async (mine) => {
      let held = new Uint8Array(0)
      let started = false
      let send = () => {
        if (!held.length) return
        lead?.said(held)
        let audible = !o.stream || sounds(held, o.stream.line.format)
        c.play(held, answer, audible)
        if (audible) feedback.played(signal != undefined)
        if (audible && !started) {
          started = true
          let text = spokenProse(words)
          if (text) o.note?.(text, true).catch(c.report)
        }
        held = new Uint8Array(0)
      }
      try {
        let reader = (await o.say(words, signal)).getReader()
        while (true) {
          let next = await reader.read()
          if (mine != generation || c.over() || signal?.aborted) {
            await reader.cancel()
            return
          }
          if (next.done) break
          let more = new Uint8Array(held.length + next.value.length)
          more.set(held)
          more.set(next.value, held.length)
          held = more
          if (held.length >= chunk) send()
        }
        send()
      } catch (error) {
        if (!signal?.aborted) throw error
      } finally {
        lead?.done()
      }
    })
  }
  let feedback = voiceFeedback(
    (words, signal) => speak(words, false, undefined, signal),
    c.report,
    o.time,
  )
  let ack = o.ack ?? []
  stream = o.listen({
    start: () => {
      generation++
      feedback.clear()
      c.clear()
    },
    hearing: o.hearing,
    end: ({ text, key }) => {
      if (!text || c.over()) return
      c.stopped()
      feedback.begin()
      asked = true
      streamed = false
      buffer = ''
      spoke = false
      let mine = ++turn
      if (ack.length) {
        c.later(o.wait ?? WAIT, () => {
          if (mine != turn || spoke || !asked) return
          speak(ack[acks++ % ack.length], false)
        })
      }
      let heard = o.note?.(text, false, key)
      let requested = heard
        ? heard.catch(c.report).then(() => o.ask(text))
        : o.ask(text)
      requested.catch((error) => {
        c.report(error)
        asked = false
        feedback.clear()
        speak(sorry(failed++))
      })
    },
    lost: (why) => {
      c.report(
        new Lost(`A call's speech stream was lost: ${why.message}`, why),
      )
      c.finish()
    },
  })
  c.limit(() => speak(GOODBYE))
  speak(o.hello, false, opens)
  return {
    typed: (text) => {
      if (!asked) return
      streamed = true
      buffer += text
      let m
      while ((m = SENTENCE.exec(buffer))) {
        speak(m[1])
        buffer = buffer.slice(m[0].length)
      }
    },
    paused: (willCall) => {
      if (!asked) return
      if (buffer.trim()) speak(buffer, !willCall)
      buffer = ''
      if (willCall) {
        c.acked()
        return spoke ? chain.then(feedback.before) : feedback.before()
      }
    },
    answered: (text) => {
      feedback.done()
      if (streamed) speak(buffer)
      else speak(text)
      buffer = ''
      asked = streamed = false
    },
    waiting: () => asked,
    ended: c.ended,
  }
}
