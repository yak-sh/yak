// Keep one idle check thread per process. Each request still reads through a
// fresh connection and can stop its thread without stopping another check.
import { Worker } from 'node:worker_threads'
import type { Finding } from '@yaks/tools'
import type { Said } from './aside.ts'
import type { Asked } from './check.ts'

type Answer = (said: Said<Finding[]>) => void
type Thread = {
  worker: Worker
  answer?: Answer
  ended?: boolean
}

let idle: Thread | undefined

let start = (): Thread => {
  let worker = new Worker(new URL('./check_worker.ts', import.meta.url))
  let thread: Thread = { worker }
  let end = (error: string) => {
    thread.ended = true
    if (idle === thread) idle = undefined
    thread.answer?.({ error })
  }
  worker.on('message', (said: Said<Finding[]>) => thread.answer?.(said))
  worker.on('error', (error) => end(String(error)))
  worker.on('exit', (code) => end(`SQLite check thread exited (${code})`))
  return thread
}

export let checkFile = (
  file: string,
  asked: Asked,
  signal?: AbortSignal,
): Promise<Finding[]> =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    let thread = idle ?? start()
    idle = undefined
    let { worker } = thread
    let finished = (reuse: boolean) => {
      signal?.removeEventListener('abort', stop)
      thread.answer = undefined
      if (reuse && !thread.ended && !idle) {
        idle = thread
        worker.unref()
      } else if (!thread.ended) {
        void worker.terminate()
      }
    }
    let stop = () => {
      finished(false)
      reject(signal!.reason)
    }
    thread.answer = (said) => {
      finished(true)
      'value' in said ? resolve(said.value) : reject(new Error(said.error))
    }
    signal?.addEventListener('abort', stop, { once: true })
    try {
      worker.ref()
      worker.postMessage({ file, asked })
    } catch (error) {
      finished(false)
      reject(error)
    }
  })
