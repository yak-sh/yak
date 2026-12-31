import { opened, signed } from '@yaks/secrets/signed'
import { type Clock, toBase64url, within } from '@yaks/fp'
import type { MailDomain, MailUses } from '@yaks/host/senders'
import type { Retrieved } from './receive.ts'

export let path = '/mail/resend-box'

// Old boxes treat the HTTP status as the whole acknowledgement. Only start
// a response early for a box that promises to read the acknowledgement body.
export let completionStream = 'x-yak-resend-completion-stream'

/** A slow completion sends JSON whitespace before the response deadline.
 * The success value still comes only after the work has finished. A failed
 * or cut-off stream cannot be read as an acknowledgement. */
export let completionReply = async (
  work: Promise<void>,
  stream: boolean,
  wait = 3_000,
  time?: Clock,
): Promise<Response> => {
  let done = work.then(() => ({ ok: true }))
  if (!stream) return Response.json(await done)
  let fast = await within(done, wait, time)
  if (fast) return Response.json(fast)
  let reading = true, text = new TextEncoder()
  let body = new ReadableStream<Uint8Array>({
    start: (out) => out.enqueue(text.encode('\n')),
    pull: async (out) => {
      let acknowledgement = await done
      if (!reading) return
      out.enqueue(text.encode(JSON.stringify(acknowledgement)))
      out.close()
    },
    cancel: () => {
      reading = false
    },
  })
  return new Response(body, {
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store, no-transform',
    },
  })
}

/** The Worker's answer to a poll it could not read the queue for in time.
 * The Worker reports the stall where it happened; the box polls again. */
export let busy = (): Response =>
  new Response(null, {
    status: 503,
    headers: { 'cache-control': 'no-store', 'retry-after': '1' },
  })

export let isBusy = (response: Response): boolean =>
  response.status === 503 && response.headers.has('retry-after')

export let acknowledgeCompletion = async (
  response: Response,
): Promise<void> => {
  let answer = await response.json() as { ok?: unknown } | null
  if (answer?.ok !== true) {
    throw new Error('Resend box did not confirm completion')
  }
}

type DomainOp = 'setup' | 'read' | 'remove'
export type Job =
  | { op: DomainOp; name: string; uses?: MailUses }
  | { op: 'receive'; email: string }

export type Work = { id: string; job: Job; sender?: boolean }
export type Result =
  | { domain: MailDomain | null; token?: string }
  | { incoming: Retrieved }

export type Completion = { id: string; result: Result }

let label = 'yaks.app/resend-box'
export let digest = async (body: string): Promise<string> =>
  toBase64url(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(body),
      ),
    ),
  )

type Ticket = { method: string; digest: string; expires: number }

export let ticket = async (
  secret: string,
  method: string,
  body = '',
): Promise<string> =>
  signed(
    label,
    {
      method,
      digest: await digest(body),
      expires: Date.now() + 60_000,
    } satisfies Ticket,
    secret,
  )

export let authorized = async (
  secret: string,
  request: Pick<Request, 'headers' | 'method'>,
): Promise<Ticket | undefined> => {
  let token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  let grant = token && await opened<Ticket>(label, token, secret)
  if (grant && grant.expires > Date.now() && grant.method === request.method) {
    return grant
  }
}
