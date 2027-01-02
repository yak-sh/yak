// A call's line, whatever is said on it: its audio, its timing, its charges
// and its end. converse.ts and talking.ts hold the two conversations on it.
import { type Clock, system } from '@yaks/fp'
import { perSecond, type Raw, type Socket } from './mod.ts'

/** The longest a call lasts, in minutes. */
export let MINUTES = 10

/** A stream opened this many milliseconds after the ring is the call's own,
 * opened again when its object restarted mid-call; a line that dropped is lost
 * once its stream has not opened again for this long. */
export let RESUMED = 15_000

// The calls whose line dropped in this object before they ended, and when:
// each reported as lost unless its stream opens again first.
let away = new Map<
  string,
  { at: number; cancel: () => void }
>()

/** When the line of `call`, as the provider names it, dropped in this object,
 * where its stream has not opened again yet. */
export let dropped = (call: string): number | undefined => away.get(call)?.at

// A line the provider carries streams audio all the while, silence included;
// one that sent nothing for this many milliseconds was let go without a
// close, as the socket of a stream whose request ended before it was
// answered never closes.
let QUIET = 10_000

// The call each line in this object carries, by the provider's name for the
// call: a line opened again for it ends the one it replaced.
let carried = new Map<string, () => void>()

/** How often a call charges its line and what it heard since it last did, in
 * milliseconds. */
export let CHARGED = 10_000

/** What a caller hears at the time limit. */
export let GOODBYE = 'I have to go now. Call me back any time.'

/** Text as it is said aloud: no Markdown, and a link named rather than
 * read out. */
export let plain = (text: string): string =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** What a call reads of one frame from its line. */
export type Frame = {
  /** what the caller said, as raw samples in the line's format */
  audio?: Uint8Array
  /** the call ended */
  stop?: true
  /** who began speaking, as a line many share knows them */
  speaker?: string
  /** the caller put the line aside (true), or took it up again (false): a
   * browser whose page was hidden, which may stop its microphone */
  away?: boolean
}

/** How a line speaks: what its frames mean, and the frames that play audio to
 * the caller and stop it. @yaks/phone's `Line` is one. */
export type Line = {
  format: Raw
  frame: (data: string) => Frame
  play: (audio: Uint8Array) => string
  clear: () => string
}

/** A call in progress, as its host speaks to it. */
export type Call = {
  /** words written while answering this call's caller */
  typed: (text: string) => void
  /** the model answering stopped writing for a step, such as a tool call:
   * what it wrote is said now rather than after the step */
  paused: (willCall?: boolean) => void | Promise<void>
  /** the answer, once its turn ended */
  answered: (text: string) => void
  /** whether the caller is waiting on an answer */
  waiting: () => boolean
  /** the call ended */
  ended: Promise<void>
  /** on a line many share, `name` began speaking */
  spoke?: (name: string) => void
  /** the caller began sharing their `camera` or `screen`, or none: stopped */
  seeing?: (source?: string) => void
}

/** How long one of the caller's turns waited, in milliseconds from their
 * last word: for the first sound played back, and for the first of the
 * answer itself (not an acknowledgement). */
export type Timed = {
  first?: number
  answer?: number
  asked?: true
  /** each line a talking model was asked to fill the wait with */
  filler?: Filler[]
}

/** A line a talking model was asked to say while the caller waits: when, in
 * milliseconds from their last word, and how it stood FILLED later. */
export type Filler = { at: number } & Record<string, boolean | number>

// How long after a filler line is asked for its outcome is read.
let FILLED = 3000

/** What every call needs from the world around it. */
export type Around = {
  /** the call, as the provider names it */
  call: string
  /** the phone provider's side of the call, the socket its audio streams
   * over and how it speaks, its events running wherever the host needs them;
   * none on a call a talking model's own line carries, whose audio never
   * passes here */
  stream?: { wire: Socket; line: Line }
  /** the caller's words, given to whoever answers them */
  ask: (text: string) => Promise<void>
  /** on a line many share, the account there that began speaking */
  spoke?: (account: string) => void
  /** what is said when the call is answered; of a talking model, what it is
   * asked for then (@yaks/speech `Talking.opens`) */
  hello: string
  /** what the call used since it was last charged: seconds of the line and
   * the dollars of what it heard, every CHARGED and as it ends */
  charge: (used: { seconds: number; heard: number }) => Promise<void>
  /** what the call used in all, how its turns were timed, and what ended
   * it (`stop`, `close 1000`, `error`, `quiet`, `left`, `again`, `ended`
   * or `us`), once it ends */
  done: (
    call: { seconds: number; heard: number; turns: Timed[]; ended: string },
  ) => Promise<void>
  /** hang the call up; false where its provider no longer held it */
  hangup: () => Promise<boolean | void>
  /** whether the provider still holds the call, asked as its line drops: one
   * that ended dropped its line by ending, and is not lost */
  held?: () => Promise<boolean>
  minutes?: number
  /** Time for the last microphone frames to be transcribed after End. */
  drain?: number
  /** how often it charges, in milliseconds: CHARGED */
  every?: number
  /** how long a dropped line waits for its stream to open again before the
   * call is reported lost, in milliseconds: RESUMED */
  back?: number
  /** how long a line sends nothing before the call is lost, in
   * milliseconds: QUIET */
  quiet?: number
  /** the caller's browser opened the line: nobody opens it again, and one
   * that never sent a frame was left before the call was answered */
  browser?: boolean
  /** told every failure: nothing on a call is refused to the caller */
  report: (error: unknown) => void
  /** the clock its timers and turns run on: the runtime's */
  time?: Clock
}

// The codes a socket closes with on purpose: done, going away, or none given.
let CLEAN = [1000, 1001, 1005]

/** What {@link carry} gives the conversation on it. */
export type Carried = {
  report: (error: unknown) => void
  ended: Promise<void>
  /** end the call, saying what ended it and the stream it lost, if any */
  finish: (ended?: string, dropped?: Error) => void
  /** a talking model was asked for a filler line, `status` how it stands */
  filled: (status: () => Record<string, boolean>) => void
  /** run `f` in `ms` milliseconds, unless the call is over */
  later: (ms: number, f: () => void) => void
  over: () => boolean
  /** the caller's turn ended `ago` seconds before now */
  stopped: (ago?: number) => void
  /** what played since the turn ended was an acknowledgement, and the turn
   * asked for an answer */
  acked: () => void
  /** audio played to the caller, the answer's unless `answer` is false */
  play: (audio: Uint8Array, answer?: boolean, audible?: boolean) => void
  /** when what was given to the line has played: now, where nothing plays or
   * the line is the talking model's own */
  ends: () => number
  /** audio began playing on a line the talking model carries */
  plays: (answer: boolean) => void
  /** stop what is playing */
  clear: () => void
  /** at the time limit, `goodbye` said and the call hung up */
  limit: (goodbye: () => void) => void
}

// What every call shares: the caller's audio taken off the wire (`hear`),
// audio played to them, each turn timed from their last word, the time
// limit, what it used charged as it goes (`heard` answers what hearing has
// cost so far), and the call ended once (`close`). The provider says a call
// stopped when it ends, but not that it says so before it closes the line,
// so a line closed cleanly ends the call quietly. One that fails, or closes
// any other way before the call ended, is a stream the call lost, unless the
// provider says the call was over by then (`held`), its caller having hung up,
// or opens it again: it does when the object carrying it restarts, as
// every deploy restarts it, and the call says it is back, ending the line it
// replaced if this object still carries it. A line that goes quiet is lost
// the same way: the stream its provider opened again may have been given
// up before it was answered, whose socket never closes. A browser that gives
// up its socket before it is answered (End pressed, the page left) leaves
// one the same way, but it never sent a frame and opens no other: the
// caller left, and the call ends without a loss. So does a line that went
// quiet after it said it was put aside (`away`): a browser whose page was
// hidden, which may stop its microphone (as a phone's browser does), the
// caller having left the page. A restarted
// object's wait dies with it; a stream it cannot open again is refused at
// the door, which reports it.
export let carry = (
  o: Around,
  hear: (audio: Uint8Array) => void,
  heard: () => number,
  close: () => void,
): Carried => {
  let { report } = o
  let wire = o.stream?.wire
  let line = o.stream?.line
  let time = o.time ?? system
  away.get(o.call)?.cancel()
  away.delete(o.call)
  if (wire) carried.get(o.call)?.()
  let lost = (error: Error, held?: Promise<boolean>) =>
    away.set(o.call, {
      at: time.now(),
      cancel: time.after(o.back ?? RESUMED, () => {
        away.delete(o.call)
        if (!held) return report(error)
        held.then((held) => held && report(error))
      }),
    })
  // Asked as the line drops: by the time its stream could have opened again,
  // a caller left in silence has hung up too. One that cannot say is held.
  let held = () =>
    o.held?.().catch((error) => {
      report(error)
      return true
    })
  let started = time.now(), over = false
  let timers: (() => void)[] = []
  let later = (ms: number, f: () => void) => void timers.push(time.after(ms, f))
  let turns: Timed[] = []
  let turn: { at: number; timed: Timed } | undefined
  let finished: () => void
  let ended = new Promise<void>((resolve) => finished = resolve)
  let used = { seconds: 0, heard: 0 }
  let charge = () => {
    let last = used
    used = { seconds: (time.now() - started) / 1000, heard: heard() }
    return o.charge({
      seconds: used.seconds - last.seconds,
      heard: used.heard - last.heard,
    }).catch(report)
  }
  let charging = () =>
    later(o.every ?? CHARGED, () => {
      charge()
      charging()
    })
  charging()
  // A call whose line the talking model carries is hung up once this side
  // lets it go, unless it ended: the caller would be left talking to a
  // model with nobody behind it. Its stream may close uncleanly as the
  // caller hangs up, so `dropped` is reported only where the call was still
  // held, or hanging it up could not say.
  let finish = (ended = 'us', dropped?: Error) => {
    if (over) return
    over = true
    if (carried.get(o.call) == again) carried.delete(o.call)
    for (let cancel of timers) cancel()
    close()
    try {
      wire?.close(1000)
    } catch {
      // Already closed by the other side.
    }
    if (!wire && ended != 'ended') {
      o.hangup().then((held) => {
        if (dropped && held !== false) report(dropped)
      }, (error) => {
        if (dropped) report(dropped)
        report(error)
      })
    }
    Promise.all([charge(), o.done({ ...used, turns, ended }).catch(report)])
      .finally(finished)
  }
  let again = () => finish('again')
  let heardAt = time.now(), sent = false, aside = false
  let listening = (ms: number) =>
    later(ms, () => {
      let left = heardAt + (o.quiet ?? QUIET) - time.now()
      if (left > 0) return listening(left)
      if (o.browser && !sent) return finish('left')
      if (aside) return finish('away')
      lost(new Error(`A call's line went quiet before it ended`))
      finish('quiet')
    })
  if (wire) {
    carried.set(o.call, again)
    listening(o.quiet ?? QUIET)
  }
  let draining = false
  wire?.addEventListener('message', (event) => {
    heardAt = time.now()
    sent = true
    if (draining || over) return
    let frame: Frame = line!.frame(String(event.data))
    if (frame.away !== undefined) aside = frame.away
    if (frame.audio) hear(frame.audio)
    if (frame.speaker) o.spoke?.(frame.speaker)
    if (frame.stop && o.drain) {
      draining = true
      hear(new Uint8Array(line!.format.rate * 2))
      return later(o.drain, () => finish('stop'))
    }
    if (frame.stop) finish('stop')
  })
  wire?.addEventListener('close', ({ code }) => {
    if (!over && !CLEAN.includes(code ?? 1005)) {
      lost(
        new Error(`A call's line closed with ${code} before it ended`),
        held(),
      )
    }
    finish(`close ${code ?? 1005}`)
  })
  wire?.addEventListener('error', () => {
    if (!over) lost(new Error(`A call's line failed before it ended`), held())
    finish('error')
  })
  // The first sound of a turn's answer, timed from the caller's last word;
  // `answer` false for an acknowledgement.
  let timed = (answer: boolean) => {
    if (!turn) return
    let ms = time.now() - turn.at
    turn.timed.first ??= ms
    if (answer) turn.timed.answer ??= ms
  }
  // When the audio given to the line so far has played: it plays as fast as
  // it is spoken, from when it reaches the line or the end of what came
  // before, whichever is later.
  let rate = line && perSecond(line.format)
  let ends = 0
  return {
    report,
    ended,
    finish,
    later,
    over: () => over,
    stopped: (ago = 0) => {
      turn = { at: time.now() - ago * 1000, timed: {} }
      turns.push(turn.timed)
    },
    filled: (status) => {
      if (!turn) return
      let line: Filler = { at: time.now() - turn.at }
      ;(turn.timed.filler ??= []).push(line)
      later(FILLED, () => void Object.assign(line, status()))
    },
    acked: () => {
      if (!turn) return
      delete turn.timed.answer
      turn.timed.asked = true
    },
    play: (audio: Uint8Array, answer = true, audible = true) => {
      if (!audio.length || over || !wire) return
      wire.send(line!.play(audio))
      if (rate) {
        ends = Math.max(ends, time.now()) +
          Math.round(audio.length / rate * 1000)
      }
      if (audible) timed(answer)
    },
    ends: () => Math.max(ends, time.now()),
    plays: (answer: boolean) => !over && timed(answer),
    clear: () => {
      ends = 0
      wire?.send(line!.clear())
    },
    limit: (goodbye: () => void) =>
      later((o.minutes ?? MINUTES) * 60_000, () => {
        goodbye()
        later(6000, () => o.hangup().catch(report))
      }),
  }
}
