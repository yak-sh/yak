// The native host's HTTP boundary: providers share a pool, and a broken
// connection retires it, so the next send gets a fresh one. Nothing is sent
// again here: whether a request may be is its operation's to declare
// (@yaks/outside `call`), above this.

import { httpClient } from '@yaks/process/http'

type Client = { close: () => void; fetch?: typeof fetch }
type Generation = { client: Client; active: number; retired: boolean }

/** A host-owned fetch pool, with an injectable connection seam. */
export let pooledHttp = (options: {
  fetch?: typeof fetch
  client?: () => Client
} = {}): { fetch: typeof fetch; close: () => void } => {
  let go = options.fetch
  let create = options.client ?? httpClient
  let current: Generation | undefined
  let closed = false
  let pool = () => {
    if (closed) throw new Error('HTTP pool is closed')
    return current ??= { client: create(), active: 0, retired: false }
  }
  let retire = (g: Generation) => {
    if (g.retired) return
    g.retired = true
    if (current === g) current = undefined
    if (!g.active) g.client.close()
  }
  let release = (g: Generation) => {
    if (!--g.active && g.retired) g.client.close()
  }
  let send: typeof fetch = async (input, init) => {
    let signal = init?.signal ??
      (input instanceof Request ? input.signal : null)
    signal?.throwIfAborted()
    let g = pool()
    g.active++
    let response: Response
    try {
      let sent: RequestInit & { client: Client } = {
        ...init,
        client: g.client,
      }
      response = await (go ?? g.client.fetch ?? fetch)(input, sent)
    } catch (error) {
      if (!signal?.aborted && error instanceof TypeError) retire(g)
      release(g)
      throw error
    }
    if (!response.body) {
      release(g)
      return response
    }
    let reader = response.body.getReader()
    let done = false
    let finish = () => {
      if (done) return
      done = true
      release(g)
    }
    let body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          let part = await reader.read()
          if (part.done) {
            controller.close()
            finish()
          } else controller.enqueue(part.value)
        } catch (error) {
          if (!signal?.aborted) retire(g)
          controller.error(error)
          finish()
        }
      },
      async cancel(reason) {
        try {
          await reader.cancel(reason)
        } finally {
          finish()
        }
      },
    }, { highWaterMark: 0 })
    let answer = new Response(body, response)
    // Preserve fetch metadata as well as status/headers when owning the body.
    for (let key of ['url', 'redirected', 'type'] as const) {
      Object.defineProperty(answer, key, { value: response[key] })
    }
    return answer
  }
  return {
    fetch: send,
    close: () => {
      closed = true
      if (current) retire(current)
    },
  }
}
