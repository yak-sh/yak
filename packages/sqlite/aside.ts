// One question of a file answered on a thread of its own. A statement that
// reads a whole file of gigabytes runs for minutes, and run on a caller's
// thread it holds everything else that thread owes.

/** What the Worker posts back, once. */
export type Said<T> = { value: T } | { error: string }

/** Start a Worker, ask it `asked`, and end it once it answers; undefined once
 * `signal` aborts. The caller constructs the Worker, so a bundler sees its
 * module's path. */
export let aside = <T>(
  start: () => Worker,
  asked: unknown,
  signal?: AbortSignal,
): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return resolve(undefined)
    let worker = start()
    let end = () => {
      worker.terminate()
      signal?.removeEventListener('abort', stop)
    }
    let stop = () => (end(), resolve(undefined))
    signal?.addEventListener('abort', stop, { once: true })
    worker.onmessage = ({ data }: MessageEvent<Said<T>>) => {
      end()
      'value' in data ? resolve(data.value) : reject(new Error(data.error))
    }
    worker.onerror = (e) => {
      e.preventDefault()
      end()
      reject(e.error ?? new Error(e.message))
    }
    worker.postMessage(asked)
  })
