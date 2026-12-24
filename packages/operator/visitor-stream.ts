// A visitor follows one reply by watching the same entries the chat API reads.
// Only the kernel selects the transcript, after checking the app and visitor.
import type { Sink, Subs } from '@yaks/api'
import type { Door } from '@yaks/durable-object/door'
import { caught } from '@yaks/workerd/defects'
import { KERNEL } from '@yaks/directory/store-wake'
import { chatQuery, chatSnapshot } from './visitor-chat.ts'

export let visitorStream = (
  door: Door,
  session: string,
  thread: string,
  agent: string,
  signal?: AbortSignal,
): Promise<Response> =>
  door('/visitor-stream?' + new URLSearchParams({ session, thread, agent }), {
    signal,
  }, KERNEL)

/** Stream public snapshots until the turn ends. A slow reader needs only the
 * newest pending snapshot. The transcript continues when the reader leaves. */
export let streamChat = (
  request: Request,
  subs: Pick<Subs, 'open' | 'drop'>,
): Response => {
  let params = new URL(request.url).searchParams
  let session = params.get('session')!
  let agent = params.get('agent')!
  let thread = params.get('thread')!
  let encoder = new TextEncoder()
  let out: ReadableStreamDefaultController<Uint8Array>
  let last: string | undefined
  let pending: string | undefined
  let done = false
  let drop = async () => {
    if (done) return
    done = true
    request.signal.removeEventListener('abort', end)
    try {
      await subs.drop(receive)
    } catch (error) {
      caught(error, { request: 'close visitor stream' })
    }
  }
  let end = () => {
    if (done) return
    drop()
    out.close()
  }
  let flush = () => {
    if (pending == null || done) return
    out.enqueue(encoder.encode('data: ' + pending + '\n\n'))
    pending = undefined
  }
  let receive: Sink = ({ bundles, refused }) => {
    if (done) return
    if (refused) {
      drop()
      out.error(new Error(refused.message))
      return
    }
    // The ordered window in chatQuery sends the whole answer on each change.
    if (!bundles) return
    let chat = chatSnapshot(bundles, thread, agent)
    let next = JSON.stringify(chat)
    if (last == next) return
    pending = last = next
    if (!chat.busy || (out.desiredSize ?? 0) > 0) flush()
    if (!chat.busy) end()
  }
  let body = new ReadableStream<Uint8Array>({
    async start(controller) {
      out = controller
      if (request.signal.aborted) return end()
      request.signal.addEventListener('abort', end, { once: true })
      try {
        await subs.open(receive, session, chatQuery(session))
      } catch (error) {
        drop()
        caught(error, { request: 'open visitor stream' })
        throw error
      }
    },
    pull: flush,
    cancel: drop,
  })
  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'private, no-store',
      'x-accel-buffering': 'no',
    },
  })
}
