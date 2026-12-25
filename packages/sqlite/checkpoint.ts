// A file's checkpoints run on a thread of their own: the sync they wait for
// holds no commit open. Each database owns a shared lifetime, so closing can
// cancel queued work without waiting for the thread to receive its message.

import { Worker } from 'node:worker_threads'

/** A checkpoint request belongs to one open database, even when another
 * database is opened later at the same path. */
export type Request = { id: number; path: string; state: Int32Array }

/** What the thread answers for a file it checkpointed. */
export type Done = { id: number; path: string; error?: string }

/** Checkpoint work owned by a database. Closing releases the owner's handle
 * before waiting for an already running checkpoint to release its own. */
export type Checkpoint = { run(): void; close(release: () => void): void }

/** Who hears that a checkpoint failed. It is upkeep: the commit it follows has
 * landed, the WAL keeps what it did not move, and the next commit asks again. */
export type Report = (error: unknown) => void

let said: Report = (error) => console.error('checkpoint failed —', error)

type Wait = (state: Int32Array, index: number, value: number) => unknown

type File = { checkpoint(): void; close(): void }

let IDLE = 0, QUEUED = 1, RUNNING = 2, CLOSED = 4
let worker: Worker | undefined
let serial = 0

/** Outstanding work for one thread, identified by owner rather than path. */
export type Pending = {
  send(request: Request, report?: Report): void
  /** The thread answered this request, with what failed if anything did. */
  done(id: number, error?: unknown): void
  /** The thread ended, and every request it held with it. */
  failed(error: unknown): void
}

/** Retain requests until their thread answers or exits. A failed thread leaves
 * live owners able to request work again; closed owners stay closed. */
export let pending = (send: (request: Request) => void): Pending => {
  let requests = new Map<number, { state: Int32Array; report: Report }>()
  return {
    send: (request, report = said) => {
      requests.set(request.id, { state: request.state, report })
      try {
        send(request)
      } catch (error) {
        requests.delete(request.id)
        throw error
      }
    },
    done: (id, error) => {
      let report = requests.get(id)?.report ?? said
      requests.delete(id)
      if (error) report(error)
    },
    failed: (error) => {
      let reports = new Set<Report>()
      for (let { state, report } of requests.values()) {
        Atomics.and(state, 0, CLOSED)
        Atomics.notify(state, 0)
        reports.add(report)
      }
      requests.clear()
      if (!reports.size) reports.add(said)
      for (let report of reports) report(error)
    },
  }
}

let start = () => {
  let w = new Worker(new URL('./checkpoint_worker.ts', import.meta.url))
  w.unref()
  w.on('message', ({ id, path, error }: Done) =>
    requests.done(
      id,
      error && new Error(`checkpoint of ${path} failed: ${error}`),
    ))
  // An error is followed by an exit: the first of them ends this thread's work,
  // and a later request starts another.
  let ended = false
  let end = (error: unknown) => {
    if (ended) return
    ended = true
    worker = undefined
    requests.failed(error)
  }
  w.on('error', end)
  w.on('exit', (code) => end(new Error(`checkpoint thread exited (${code})`)))
  return w
}

let requests = pending((request) => (worker ??= start()).postMessage(request))

/** Bind checkpoint requests to one database's lifetime. Commits only enqueue;
 * idle or queued work closes immediately. Only work already holding a file
 * must finish before close returns, independently of main-thread messages. A
 * failure goes to `report` and never to the commit that asked. */
export let checkpoint = (
  path: string,
  report: Report = said,
  send: Pending['send'] = requests.send,
  wait: Wait = Atomics.wait,
): Checkpoint => {
  let state = new Int32Array(new SharedArrayBuffer(4))
  return {
    run: () => {
      if (Atomics.compareExchange(state, 0, IDLE, QUEUED) != IDLE) return
      try {
        send({ id: ++serial, path, state }, report)
      } catch (error) {
        Atomics.compareExchange(state, 0, QUEUED, IDLE)
        report(error)
      }
    },
    close: (release) => {
      Atomics.or(state, 0, CLOSED)
      try {
        release()
      } finally {
        while (Atomics.load(state, 0) == (CLOSED | RUNNING)) {
          wait(state, 0, CLOSED | RUNNING)
        }
      }
    },
  }
}

/** Take a queued request before opening its file, and retain ownership through
 * the file's close, including failures. The thread supplies the file boundary;
 * in-process callers can exercise the same lifetime without starting it. */
export let perform = (request: Request, open: (path: string) => File): void => {
  let { path, state } = request
  if (Atomics.compareExchange(state, 0, QUEUED, RUNNING) != QUEUED) return
  try {
    let file = open(path)
    try {
      file.checkpoint()
    } finally {
      file.close()
    }
  } finally {
    Atomics.and(state, 0, CLOSED)
    Atomics.notify(state, 0)
  }
}
