// The fetch effect records HTTP data while the host owns routing and credentials.
import { type Blobs, bodyOf, stored } from '@yaks/blob'
import type { Handlers } from '@yaks/effects'
import {
  answering,
  type Operation,
  type OperationContext,
} from '@yaks/effects/invocation'
import type { Actor, Eid } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { Capped, forward, type Host } from './egress.ts'

let MOST = 8 * 1024 * 1024
let TEXT = 1024 * 1024

let requestOf = (args: Record<string, unknown>) => {
  try {
    if (typeof args.url != 'string') throw new Error('a URL is required')
    let url = new URL(args.url)
    if (
      !['http:', 'https:'].includes(url.protocol) || url.username ||
      url.password
    ) {
      throw new Error('use an HTTP or HTTPS URL without credentials')
    }
    let headers = new Headers(args.headers as HeadersInit | undefined)
    let body = args.body == null || typeof args.body == 'string'
      ? args.body as string | undefined
      : JSON.stringify(args.body)
    if (
      body != null && typeof args.body != 'string' &&
      !headers.has('content-type')
    ) {
      headers.set('content-type', 'application/json')
    }
    if (body != null && new TextEncoder().encode(body).byteLength > MOST) {
      throw new Error('the request body exceeds 8 MiB')
    }
    return new Request(url, {
      method: String(args.method ?? 'GET'),
      headers,
      body,
    })
  } catch (error) {
    throw new CallError(
      'request',
      'Invalid fetch request: ' + (error as Error).message,
    )
  }
}

let textual = (media: string) =>
  /^(text\/|[^/]+\/(?:[^;]+[+])?(?:json|xml)\b)/i.test(media)

let text = async (
  body: ReadableStream<Uint8Array>,
  progress?: (body: string) => Promise<void>,
) => {
  let read = body.getReader()
  let decoder = new TextDecoder()
  let length = 0, said = '', published = 0
  try {
    for (;;) {
      let { done, value } = await read.read()
      if (done || !value) return said + decoder.decode()
      length += value.byteLength
      if (length > TEXT) {
        throw new CallError('response', 'The text response exceeds 1 MiB.')
      }
      said += decoder.decode(value, { stream: true })
      if (progress && said && Date.now() >= published) {
        await progress(said)
        published = Date.now() + 100
      }
    }
  } catch (error) {
    await read.cancel().catch(() => {})
    throw error
  } finally {
    read.releaseLock()
  }
}

/** Send through the host's egress, and record the response at its invocation. */
export let fetchEffect = (
  send: (request: Request, context: OperationContext) => Promise<Response>,
  keep:
    | Blobs
    | ((response: Response, limit: number) => Promise<Record<string, unknown>>),
): Operation =>
async (args, context) => {
  let response = await send(requestOf(args), context)
  let headers = Object.fromEntries(response.headers)
  let value = { status: response.status, headers }
  if (!response.body) return { value }
  let media = headers['content-type'] ?? ''
  if (textual(media)) {
    return {
      value,
      body: await text(
        response.body,
        args.stream === true
          ? (body) => context.progress({ value, body })
          : undefined,
      ),
    }
  }
  if (typeof keep == 'function') {
    return { value: { ...value, ...await keep(response, MOST) } }
  }
  let { sha, size } = await stored(keep, bodyOf(response), MOST)
  return { value: { ...value, blob: sha, size } }
}

/** The box's fetch handler over its HTTP and vault capabilities. */
export let effects = (
  host: Pick<Host, 'graph' | 'vault' | 'fetch'> & {
    me: Eid
    artifacts: Blobs
    report?: (error: unknown, context: {
      actor?: Actor
      during: { request: string }
    }) => unknown
  },
): Handlers => ({
  fetch: answering(
    'fetch',
    fetchEffect((request, { actor }) =>
      forward({
        graph: host.graph,
        vault: host.vault,
        fetch: host.fetch,
        defer: (work) => {
          void work().catch((error) =>
            host.report?.(error, {
              during: { request: 'outbound count' },
              actor,
            })
          )
        },
      }, {
        app: actor?.by ?? host.me,
        level: actor?.by ? 'editor' : null,
        person: actor?.by ?? null,
      }, request).catch((error) => {
        if (error instanceof Capped) throw new CallError('limit', error.message)
        throw error
      }), host.artifacts),
  ),
})
