/** Receive browser feedback using the host's thread and attachment stores. @module */
import { submission, WRITE_BYTES } from '@yaks/api/body'
import { fromBase64 } from '@yaks/fp'
import { mint } from '@yaks/graph'
import { CallError, statusOf } from '@yaks/tools/errors'
import { submit, type Support } from './hosted.ts'
import { SNAPSHOT_BYTES, TRAIL_LENGTH, TRAIL_WIDTH } from './limits.ts'

/** The page context kept beside the person's opening words. */
export type Page = { trail: string[]; screenshot?: string }

/** The attachment is stored separately from the conversation, under a
 * private path that opens with the thread's permissions. */
export type Capture = {
  eid: string
  page: Page
  bytes?: Uint8Array<ArrayBuffer>
}

let jpeg = (input: unknown) => {
  let prefix = 'data:image/jpeg;base64,'
  if (typeof input == 'string' && input.startsWith(prefix)) {
    try {
      let bytes = fromBase64(input.slice(prefix.length))
      if (
        bytes.length <= SNAPSHOT_BYTES && bytes[0] == 255 &&
        bytes[1] == 216 && bytes[2] == 255 && bytes.at(-2) == 255 &&
        bytes.at(-1) == 217
      ) return bytes
    } catch (e) {
      if (!(e instanceof SyntaxError || e instanceof DOMException)) throw e
    }
  }
  throw new CallError(
    'arguments',
    'Remove the screenshot or try taking it again.',
  )
}

/** Reserve a thread id before keeping the picture. Neither the file name nor
 * a reference to another person's picture comes from the request. */
export let context = (
  { trail = [], screenshot }: Record<string, unknown>,
): Capture => {
  if (
    !Array.isArray(trail) || trail.length > TRAIL_LENGTH ||
    trail.some((step) => typeof step != 'string' || step.length > TRAIL_WIDTH)
  ) {
    throw new CallError('arguments', 'Invalid page trail.')
  }
  let eid = mint()
  return screenshot == null ? { eid, page: { trail } } : {
    eid,
    page: { trail, screenshot: `/support/${eid}/screenshot.jpg` },
    bytes: jpeg(screenshot),
  }
}

/** Confirm delivery immediately. This receipt isn't an answer by the
 * Operator and leaves the conversation waiting for one. */
export let acknowledgement = (
  thread: { eid: string; at: string | null; app: string | null },
): {
  message: string
  from: 'platform'
  words: string
  at: string | null
  reply_to: null
  fixes: string[]
} => ({
  message: thread.eid,
  from: 'platform' as const,
  words: thread.app
    ? 'Thanks, your feedback is with this app’s Operator. You’ll see replies and updates here.'
    : 'Thanks, we received your feedback. You’ll see replies and updates here.',
  at: thread.at,
  reply_to: null,
  fixes: [],
})

/** The caller supplies a path only after authorizing a thread read. */
export let screenshot = async (
  path: string | undefined,
  objects: { get: (key: string) => Promise<Uint8Array<ArrayBuffer>> },
): Promise<Response> => {
  let headers = {
    'cache-control': 'private, no-store',
    'cross-origin-resource-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
  }
  return path
    ? new Response(await objects.get(path), {
      headers: { ...headers, 'content-type': 'image/jpeg' },
    })
    : new Response(null, { status: 404, headers })
}

/** A browser can open a thread, poll it or send more words. The host
 * supplies the audience and credentials, including the signed-out receipt. */
export let receive = async <T extends { eid: string; person: string | null }>(
  req: Request,
  host: (capture: () => Capture) => Support<T>,
): Promise<Response> => {
  let no = (status: number, error: string) =>
    Response.json({ error }, { status })
  if (req.method != 'POST') return no(405, 'Post your feedback.')
  let body = await submission(req, WRITE_BYTES)
  if (!('json' in body)) {
    return 'error' in body && body.error == 'too_large'
      ? no(413, 'The feedback was too large. Try removing the screenshot.')
      : no(400, 'Send your feedback as JSON.')
  }
  let { text, thread } = body.json
  try {
    let support = host(() => context(body.json))
    let { value } = await submit({ ...support, page: true }, { text, thread })
    return Response.json(value, { headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    if (!(e instanceof CallError)) throw e
    return no(statusOf(e), e.message)
  }
}
