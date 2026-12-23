// The Deno Worker's entry. App code receives the platform wrapper's fetch
// and no host objects; the private port returns outbound HTTP to the host.
import {
  asked,
  type Inbox,
  type Outbox,
  requestOf,
  responseOf,
  said,
  transfers,
} from './worker-http.ts'

type Run = Extract<Inbox, { kind: 'run' }>

let outbound = (port: MessagePort): typeof fetch => {
  let next = 0
  let pending = new Map<number, PromiseWithResolvers<Response>>()
  port.onmessage = ({ data }: MessageEvent<Inbox>) => {
    if (data.kind == 'run') return
    let wait = pending.get(data.id)
    pending.delete(data.id)
    if (data.kind == 'sent') wait?.resolve(responseOf(data.response))
    else wait?.reject(new Error(data.message))
  }
  return async (input, init) => {
    let out = new Request(input, init)
    out.signal.throwIfAborted()
    let request = asked(out)
    let id = next++
    let wait = Promise.withResolvers<Response>()
    pending.set(id, wait)
    let abort = () => {
      port.postMessage({ kind: 'cancel', id } satisfies Outbox)
      wait.reject(out.signal.reason)
    }
    out.signal.addEventListener('abort', abort, { once: true })
    try {
      port.postMessage(
        { kind: 'send', id, request } satisfies Outbox,
        transfers(request),
      )
      return await wait.promise
    } finally {
      pending.delete(id)
      out.signal.removeEventListener('abort', abort)
    }
  }
}

let run = async ({ source, bindings, request, port }: Run) => {
  try {
    let send = outbound(port)
    globalThis.fetch = send
    let { default: worker } = await import(
      'data:text/javascript,' + encodeURIComponent(source)
    )
    let response = said(
      await worker.fetch(requestOf(request), bindings, {}, send),
    )
    port.postMessage(
      { kind: 'answer', response } satisfies Outbox,
      transfers(response),
    )
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error)
    port.postMessage({ kind: 'failed', message } satisfies Outbox)
  }
}

globalThis.addEventListener('message', (event: MessageEvent<Run>) => {
  void run(event.data)
}, { once: true })
