// The door a box's Resend duty (./service.ts) asks at ./box-wire.ts `path`:
// a signed GET takes the work queued for it (./box-queue.ts), and a signed
// POST brings one piece back finished, a letter retrieved or a domain read.
import { bodyOf, BucketUnavailable, holding } from '@yaks/blob'
import type { Clock } from '@yaks/fp'
import type { DomainRecord, Incoming } from '@yaks/host/senders'
import { PollUnavailable, type Queue } from './box-queue.ts'
import {
  authorized,
  busy,
  type Completion,
  completionReply,
  completionStream,
  digest,
} from './box-wire.ts'
import { decoded } from './receive.ts'

/** What a host lends the door. */
export type BoxHost = {
  /** the secret both ends sign with; without it there is no door */
  secret?: string
  queue: Queue
  /** the scoped sending keys the host keeps, by domain */
  keys: {
    has: (domain: string) => Promise<boolean>
    keep: (domain: string, verified: boolean, token?: string) => Promise<void>
    drop: (domain: string) => Promise<unknown>
  }
  /** write a domain's records where the host keeps its DNS */
  publish: (domain: string, records: DomainRecord[]) => Promise<void>
  /** file the letters of one arrival */
  received: (letters: Incoming[]) => Promise<unknown>
  /** what an attachment is fetched with */
  outside?: Parameters<typeof decoded>[1]
  caught: (error: unknown, about: Record<string, string>) => void
  /** run a completion as a wait the host can see, kept past the answer */
  during?: (run: () => Promise<void>) => Promise<void>
  /** the milliseconds this request has left, where the host bounds it */
  left?: () => number | undefined
  clock?: Clock
}

// How long an answer waits for its completion before it opens its response.
let WAIT = 3_000

let empty = (status: number) => new Response(null, { status })

/** Answer the box's request. */
export let door = async (
  request: Request,
  host: BoxHost,
): Promise<Response> => {
  let { secret, queue, keys, clock } = host
  if (!secret) return empty(404)
  if (request.method !== 'GET' && request.method !== 'POST') return empty(405)
  let grant = await authorized(secret, request)
  if (!grant) return empty(401)
  let held = request.method === 'POST'
    ? await holding(bodyOf(request), 32 * 1024 * 1024)
    : new Uint8Array()
  if (!(held instanceof Uint8Array)) {
    await held.stream.cancel()
    return empty(413)
  }
  let raw = new TextDecoder().decode(held)
  if (grant.digest !== await digest(raw)) return empty(401)
  if (request.method === 'GET') {
    let cursor = new URL(request.url).searchParams.get('cursor') ?? undefined
    // Guessing here could finish the job without the key it needed, so a job
    // whose key cannot be looked up waits for the next poll.
    let needsSender = async (name: string) => {
      try {
        return !await keys.has(name)
      } catch (error) {
        host.caught(error, { request: 'Resend box sender key' })
      }
    }
    try {
      return Response.json(
        await queue.work(cursor, needsSender, clock),
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch (error) {
      if (
        !(error instanceof PollUnavailable ||
          error instanceof BucketUnavailable)
      ) {
        throw error
      }
      host.caught(error, {})
      return busy()
    }
  }
  let completion = JSON.parse(raw) as Completion
  let finish = () =>
    queue.complete(
      completion,
      async (incoming, source) => {
        let text = new TextEncoder()
        let json = (name: string, body: string) => ({
          name,
          type: 'application/json',
          bytes: text.encode(body),
        })
        let letters = await decoded(incoming, host.outside)
        for (let letter of letters) {
          letter.sources = [
            ...letter.sources ?? [],
            json('event.json', source.body),
            json(
              'event-envelope.json',
              JSON.stringify({
                url: source.url,
                method: 'POST',
                headers: source.headers,
              }),
            ),
          ]
        }
        await host.received(letters)
      },
      async (name, records, token) => {
        if (!records) {
          await keys.drop(name)
          return
        }
        await host.publish(name, records)
        await keys.keep(
          name,
          !!records.length && records.every((r) => r.arrived),
          token,
        )
      },
    )
  let work = (host.during?.(finish) ?? finish()).catch((error) => {
    host.caught(error, { request: 'Resend box completion' })
    throw error
  })
  let left = host.left?.()
  return await completionReply(
    work,
    request.headers.get(completionStream) === '1',
    left == null ? WAIT : Math.max(0, Math.min(WAIT, left - 1_000)),
    clock,
  )
}
