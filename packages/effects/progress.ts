export {
  type Messages,
  type Progress,
  progress,
  type Run,
} from '@yaks/fp/progress'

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
