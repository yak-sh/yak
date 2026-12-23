// Deno transport for a local, trusted app worker. It runs one invocation per
// Worker, delegates outbound HTTP, and never inherits the host's permissions.
import { type Clock, system } from '@yaks/fp'
import type { AppRun, AppRunner } from '@yaks/host/app-runner'
import {
  asked,
  type Inbox,
  type Outbox,
  requestOf,
  responseOf,
  said,
  transfers,
} from './worker-http.ts'

/** A trusted, bundled platform entry module with its cloneable bindings. */
export type LocalApp = {
  source: string
  bindings?: Record<string, unknown>
}

type WorkerPort = Pick<Worker, 'onerror' | 'postMessage' | 'terminate'>

let start = (): WorkerPort => {
  // Requires Deno's unstable worker-options flag; no fallback may inherit.
  let options = { type: 'module' as const, deno: { permissions: 'none' } }
  return new Worker(new URL('./app-runner-worker.ts', import.meta.url), options)
}

/** The local host resolves installed scripts and owns their outbound policy.
 * Deno doesn't expose per-Worker CPU accounting: `waitMs` bounds wall time,
 * including the response stream. `worker` and `time` can be supplied in process. */
export type LocalApps<C> = {
  load: (name: string) => LocalApp | null | Promise<LocalApp | null>
  outbound: (request: Request, caller: C) => Promise<Response>
  waitMs?: number
  worker?: () => WorkerPort
  time?: Clock
}

let stream = (
  body: ReadableStream<Uint8Array>,
  done: () => void,
  signal: AbortSignal,
): ReadableStream<Uint8Array> => {
  let reader = body.getReader()
  return new ReadableStream({
    start: (out) =>
      signal.addEventListener('abort', () => out.error(signal.reason), {
        once: true,
      }),
    async pull(out) {
      try {
        let next = await reader.read()
        if (signal.aborted) return
        if (!next.done) return out.enqueue(next.value)
        out.close()
        done()
      } catch (error) {
        if (!signal.aborted) out.error(error)
        done()
      }
    },
    cancel(reason) {
      void reader.cancel(reason).catch(() => {})
      done()
    },
  })
}

let run = <C>(
  host: LocalApps<C>,
  app: LocalApp,
  request: Request,
  options: AppRun<C>,
): Promise<Response> => {
  request.signal.throwIfAborted()
  let worker = (host.worker ?? start)()
  let { port1, port2 } = new MessageChannel()
  let wait = Promise.withResolvers<Response>()
  let stop = new AbortController()
  let remaining = options.subRequests
  let closed = false
  let outbound = new Map<number, AbortController>()
  let close = (reason?: unknown) => {
    if (closed) return
    closed = true
    request.signal.removeEventListener('abort', abort)
    clear()
    port1.close()
    port2.close()
    worker.terminate()
    if (reason !== undefined) wait.reject(reason)
    stop.abort(reason)
  }
  let abort = () => close(request.signal.reason)
  let clear = (host.time ?? system).after(
    host.waitMs ?? 60_000,
    () => close(new Error('Local app worker timed out')),
  )
  let send = async (id: number, request: Parameters<typeof requestOf>[0]) => {
    let attempt = new AbortController()
    outbound.set(id, attempt)
    try {
      if (remaining-- <= 0) {
        throw new Error('Local app worker exceeded its subrequest limit')
      }
      let response = said(
        await host.outbound(
          requestOf(request, AbortSignal.any([stop.signal, attempt.signal])),
          options.caller,
        ),
      )
      if (!closed && !attempt.signal.aborted) {
        port1.postMessage(
          { kind: 'sent', id, response } satisfies Inbox,
          transfers(response),
        )
      } else await response.body?.cancel()
    } catch (e) {
      if (closed || attempt.signal.aborted) return
      let message = e instanceof Error ? e.message : String(e)
      port1.postMessage({ kind: 'refused', id, message } satisfies Inbox)
    } finally {
      outbound.delete(id)
    }
  }
  request.signal.addEventListener('abort', abort, { once: true })
  worker.onerror = (event) => {
    event.preventDefault()
    close(new Error(event.message))
  }
  port1.onmessage = ({ data }: MessageEvent<Outbox>) => {
    if (data.kind == 'send') return void send(data.id, data.request)
    if (data.kind == 'cancel') return outbound.get(data.id)?.abort()
    if (data.kind == 'failed') return close(new Error(data.message))
    try {
      let { response } = data
      let { body } = response
      wait.resolve(
        responseOf({
          ...response,
          body: body && stream(body, close, stop.signal),
        }),
      )
      if (!body) close()
    } catch (e) {
      close(e)
    }
  }
  try {
    let sent = asked(request)
    worker.postMessage(
      {
        kind: 'run',
        source: app.source,
        bindings: app.bindings ?? {},
        request: sent,
        port: port2,
      } satisfies Inbox,
      [port2, ...transfers(sent)],
    )
  } catch (e) {
    close(e)
  }
  return wait.promise
}

/** The box's runner for trusted app modules. Each invocation gets its own
 * Worker; there is no shared isolate state or Cloudflare binding emulation. */
export let appRunner = <C>(host: LocalApps<C>): AppRunner<C> => ({
  script: (name, options) => ({
    async fetch(request, init) {
      let out = init ? new Request(request, init) : request
      out.signal.throwIfAborted()
      let app = await host.load(name)
      if (!app) throw new Error(`Worker not found: ${name}`)
      return run(host, app, out, options)
    },
  }),
})
