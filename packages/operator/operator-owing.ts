/**
 * The Operator's effects before its code is made: a stand-in for each.
 *
 * @module
 */
import type { Effects, Handler } from '@yaks/effects'
import { trialDoc } from '@yaks/trial/vocab'
import { operatorDoc } from './vocab.ts'

/**
 * The Operator's own effects (./vocab.ts), and a trial round's run, owed by
 * every write from the moment its store is made, before the Operator whose code
 * runs them is: a commit owes runs only for effects with code, so a request a
 * new incarnation received before it had made its Operator owed none, and was
 * never taken up (T-150347). Each stands in until the Operator's own replaces
 * it; a run that starts before then makes the Operator (`made`) and runs on its
 * handler.
 */
export let owing = (fx: Effects, made: () => Promise<unknown>): void => {
  // A trial round's run is the Operator's too (./operator-trials.ts), and so is
  // what a wake set for a person asks (./operator-schedules.ts), taking up a
  // comment or telling of a task (@yaks/session `handling`), and a transcript's
  // new words and its next step (`running`), which a spawn owes, and a row carried
  // to a person's own machine, and a stored step (./operator-runtime.ts): each reaches a store
  // asleep.
  let own = [
    ...[operatorDoc, trialDoc].flatMap((doc) =>
      Object.entries(doc.$defs ?? {})
        .filter(([, def]) => (def as { effect?: boolean }).effect)
        .map(([id]) => id)
    ),
    'wake_run',
    'session_input',
    'session_run',
    'session_resume',
    'session_result',
    'session_start',
    'session_comment',
    'session_watch',
    'session_knock',
    'carry_send',
    'step_run',
    'step_fire',
  ]
  fx.handle(Object.fromEntries(own.map((id) => {
    let stand: Handler = async (...args) => {
      await made()
      let run = fx.slots().find((s) => s.id == id)?.run
      if (!run || run == stand) throw new Error(`nothing runs ${id}`)
      return run(...args)
    }
    return [id, stand]
  })))
}
