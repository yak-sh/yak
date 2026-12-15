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

/** Keep an unavailable part distinct from a successful empty result. */
export type Part<T> = { ok: true; value: T } | { ok: false }

/** Read one independent part of a response. The caller owns reporting with
 * the context of that read. Required reads like authorization stay outside. */
export let part = async <T>(
  read: () => T | Promise<T>,
  report: (error: unknown) => unknown,
): Promise<Part<T>> => {
  try {
    return { ok: true, value: await read() }
  } catch (error) {
    try {
      await report(error)
    } catch (failure) {
      // The tracker itself can be unavailable. Keep the failure out of
      // the page response even when its reporter fails too.
      console.error('Reporting a failed read', failure)
    }
    return { ok: false }
  }
}
