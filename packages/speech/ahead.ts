// A talking model's stream opened before the line it speaks on, as while a
// phone rings: what it says is kept until the line joins, then played at once.
import { type Clock, system } from '@yaks/fp'
import {
  type Lost,
  muted,
  perSecond,
  type Raw,
  sounds,
  type Talk,
  type Talked,
} from './mod.ts'

/** A talk stream open ahead of its line. */
export type Ahead = {
  /** it made its first sound, or was lost */
  began: Promise<void>
  /** why it was lost before its line joined, where it was: another must be
   * opened */
  lost: () => Lost | undefined
  /** the line joins: `told` hears what was kept, then everything after it */
  join: (told: Talked) => Talk
  /** end it with no line; what it cost */
  close: Talk['close']
}

// How often the quiet line sends, in milliseconds, as a phone's does.
let FRAME = 20

/**
 * The stream `open` opens, ahead of its line, hearing a quiet one meanwhile: a
 * duplex model speaks only while audio reaches it. The quiet before its first
 * sound is dropped, and so is anything it says after its first words while nobody is
 * there. Once the line joins, the caller is a quiet line to the model until
 * what was given to the line has played, so a hello said over the greeting is
 * no turn of its own.
 *
 * ```ts
 * import { clock, equal } from '@yaks/testing'
 * import { ahead } from '@yaks/speech/ahead'
 * import type { Talked } from '@yaks/speech'
 * let model!: Talked
 * let heard: number[] = [], played: number[] = [], time = clock()
 * let spent = () => ({ seconds: 0, dollars: 0 })
 * let early = ahead({ encoding: 'mulaw', rate: 8000 }, (told) => {
 *   model = told
 *   return {
 *     send: (audio) => void heard.push(audio[0]),
 *     say: () => {}, tell: () => {}, spent, close: spent,
 *   }
 * }, time)
 * await time.advance(20)
 * equal(heard.splice(0), [0xff])
 * model.audio(new Uint8Array(8).fill(0xff))
 * model.audio(new Uint8Array(8).fill(0x10))
 * await early.began
 * let talk = early.join({
 *   audio: (audio) => void played.push(audio[0]),
 *   call: () => Promise.resolve(''),
 * })
 * equal(played, [0x10])
 * talk.send(new Uint8Array(4).fill(0x20))
 * talk.send(new Uint8Array(8).fill(0x20))
 * equal(heard, [0xff, 0x20])
 * ```
 */
export let ahead = (
  format: Raw,
  open: (told: Talked) => Talk,
  time: Clock = system,
): Ahead => {
  let begin: () => void
  let began = new Promise<void>((resolve) => begin = resolve)
  let arrive: (told: Talked) => void
  let joined = new Promise<Talked>((resolve) => arrive = resolve)
  let on: Talked | undefined
  let kept: ((told: Talked) => void)[] = []
  let sounded = false, ended = false
  let lost: Lost | undefined
  // The seconds given to the line up to the last sound, and all of them.
  let given = 0, all = 0
  let tell = (say: (told: Talked) => void) => {
    if (on) say(on)
    else if (!ended) kept.push(say)
  }
  let hush = () => {}
  let talk = open({
    audio: (audio) => {
      let audible = sounds(audio, format)
      if (audible) sounded = true, begin()
      if (!on && (ended || !sounded)) return
      all += audio.length / perSecond(format)!
      if (audible) given = all
      tell((told) => told.audio(audio))
    },
    saying: (...words) => tell((told) => told.saying?.(...words)),
    said: (...words) => tell((told) => told.said?.(...words)),
    done: () => {
      tell((told) => told.done?.())
      ended = true
    },
    over: () => on?.over?.(),
    stopped: (ago) => on?.stopped?.(ago),
    hearing: (...words) => on?.hearing?.(...words),
    heard: (...words) => on?.heard?.(...words),
    plays: () => on?.plays?.(),
    ended: () => on?.ended?.(),
    call: async (...asked) => (await joined).call(...asked),
    delegate: async (...asked) =>
      await (await joined).delegate?.(...asked) ?? '',
    lost: (why) => {
      lost = why
      hush()
      begin()
      on?.lost?.(why)
    },
    refused: (why) => tell((told) => told.refused?.(why)),
  })
  let quiet = muted(
    new Uint8Array(perSecond(format)! * FRAME / 1000),
    format,
  )
  let line = () => {
    hush = time.after(FRAME, () => {
      talk.send(quiet)
      line()
    })
  }
  if (!lost) line()
  return {
    began,
    lost: () => lost,
    join: (told) => {
      hush()
      on = told
      for (let say of kept.splice(0)) say(told)
      arrive(told)
      let played = 0, over = false
      return {
        ...talk,
        send: (audio) => {
          played += audio.length / perSecond(format)!
          over ||= played >= given
          talk.send(over ? audio : muted(audio, format))
        },
      }
    },
    close: () => {
      hush()
      return talk.close()
    },
  }
}
