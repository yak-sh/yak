// Only the facts a person needs travel out of the worker. A run may also
// contain arguments, earlier values, internal dependency names and errors.
/** A persisted run, or equivalent marks on its target. */
export type Run = {
  state?: 'pending' | 'failed' | 'done' | 'retry' | 'succeeded'
  attempts?: number
  next?: string | null
  waiting?: string | boolean | null
  error?: unknown
}

/** The person sees a receipt and the next step for this part of the work. */
export type Progress = {
  state: 'pending' | 'waiting' | 'retrying' | 'failed' | 'done'
  message: string
  next?: string
}

/** Complete sentences supplied by the feature. Only name what has committed. */
export type Messages = {
  kept?: string
  pending: string
  waiting?: string
  retrying?: string
  failed: string
  done?: string
}

let phase = (run: Run): Progress['state'] => {
  if (run.state == 'done' || run.state == 'succeeded') return 'done'
  if (run.state == 'failed') return 'failed'
  if (run.waiting) return 'waiting'
  if (run.next || run.state == 'retry') return 'retrying'
  // A pool claim clears next but may retain the previous attempt's error.
  if (!run.state && run.error) return 'failed'
  return 'pending'
}

/** Project the current run for a page or tool. Successful pool runs disappear,
 * so use the target's completion mark to say the action succeeded. */
export let progress = (run: Run, words: Messages): Progress => {
  let state = phase(run)
  if (state == 'done') return { state, message: words.done ?? '' }
  let step = words[state] ?? words.pending
  return {
    state,
    message: words.kept ? [words.kept, step].filter(Boolean).join(' ') : step,
    ...run.next && state != 'failed' ? { next: run.next } : {},
  }
}
