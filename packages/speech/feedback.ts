import { type Clock, system } from '@yaks/fp'

let ACK = ['I’ll get on that.', 'Of course. One moment.', 'I’ll take a look.']
let PROGRESS = 'I’m still working on that.'
let WAIT_FOR_AUDIO = 3000
let PROGRESS_AFTER = 4000

// A model asked to speak can describe what its stream saw before a timeout.
type SpeechStatus = () => Record<string, boolean>

type Turn = {
  played: boolean
  working: number
  first?: Promise<void>
  release?: () => void
  lead?: AbortController
  since?: number
  progress?: () => void
  update?: Promise<void>
  stopUpdate?: () => void
  updated?: boolean
}

/** Give a spoken tool turn its first sound before dispatch, then fill one
 * longer wait. Models can supply the first line through their own audio.
 * `ends` says when the audio given to the call so far has played, which is
 * later than when it was given wherever it comes faster than it plays. */
export let voiceFeedback = (
  say: (
    text: string,
    signal: AbortSignal,
  ) => void | SpeechStatus | Promise<void | SpeechStatus>,
  report: (error: Error) => void,
  time: Clock = system,
  ends: () => number = () => time.now(),
): {
  begin: () => void
  played: (synthesized?: boolean) => void
  before: () => Promise<void>
  work: () => { ready: Promise<void>; done: () => void | Promise<void> }
  done: () => void | Promise<void>
  clear: () => void
} => {
  let turn: Turn | undefined
  let ack = 0
  let done = () => {
    turn?.progress?.()
    if (turn) turn.progress = undefined
    return turn?.update
  }
  let clear = () => {
    done()
    turn?.lead?.abort()
    turn?.release?.()
    turn?.stopUpdate?.()
    turn = undefined
  }
  let lead = (mine: Turn) => {
    let abort = mine.lead = new AbortController()
    let status: void | SpeechStatus
    let first = new Promise<void>((resolve) => {
      let cancel = time.after(WAIT_FOR_AUDIO, () => {
        abort.abort()
        resolve()
        report(Object.assign(
          new Error('The call did not play its acknowledgement'),
          status?.(),
        ))
      })
      mine.release = () => {
        cancel()
        resolve()
      }
    })
    Promise.resolve(say(ACK[ack++ % ACK.length], abort.signal)).then(
      (read) => status = read,
      (error) => {
        if (abort.signal.aborted) return
        mine.release?.()
        report(error)
      },
    )
    return first
  }
  let update = (mine: Turn) => {
    let abort = new AbortController()
    return new Promise<void>((resolve) => {
      let cancel = time.after(WAIT_FOR_AUDIO, () => {
        abort.abort()
        resolve()
        report(new Error('The call did not finish playing its progress line'))
      })
      mine.stopUpdate = () => {
        cancel()
        abort.abort()
        resolve()
      }
      Promise.resolve(say(PROGRESS, abort.signal))
        .catch((error) => {
          if (!abort.signal.aborted) report(error)
        }).finally(() => {
          cancel()
          resolve()
        })
    })
  }
  // The progress line, said once the call has been quiet `PROGRESS_AFTER`
  // since its last sound played: never over or right after the model's own
  // words.
  let arm = (mine: Turn) => {
    mine.progress?.()
    mine.since ??= ends()
    mine.progress = time.after(
      Math.max(0, mine.since + PROGRESS_AFTER - time.now()),
      () => {
        mine.progress = undefined
        mine.updated = true
        mine.update = update(mine)
      },
    )
  }
  let before = async () => {
    let mine = turn
    if (!mine) return
    if (!mine.played) await (mine.first ??= lead(mine))
    if (turn != mine || mine.updated || mine.progress) return
    arm(mine)
  }
  return {
    begin: () => {
      clear()
      turn = { played: false, working: 0 }
    },
    played: (synthesized) => {
      if (!turn) return
      if (!synthesized && !turn.played) turn.lead?.abort()
      turn.played = true
      turn.release?.()
      if (turn.updated) return
      turn.since = ends()
      if (turn.progress) arm(turn)
    },
    before,
    work: () => {
      let mine = turn
      if (mine) mine.working++
      return {
        ready: before(),
        done: () => {
          if (mine && --mine.working == 0 && turn == mine) return done()
        },
      }
    },
    done,
    clear,
  }
}
