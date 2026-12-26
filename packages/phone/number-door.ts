// The door a number brings its texts through, for a provider that calls a URL
// with each one, as voip.ms does. Nobody signs the call, so the ticket in the
// URL, sealed by the host and held only by the provider, says it is ours.
import { derivedEid } from '@yaks/graph/identity'
import { Unsent } from '@yaks/host/senders'
import type { Own } from './provider.ts'
import type { Arrival, Sender } from './text.ts'

/** Where a provider sends a number's texts: its phone's door with `ticket`,
 * then the query the provider fills in.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { callbackUrl } from '@yaks/phone/number-door'
 * equal(
 *   callbackUrl('yaks.app', 'voipms', 'a.b', { callback: 'to={TO}' }),
 *   'https://yaks.app/voipms/a.b?to={TO}',
 * )
 * ```
 */
export let callbackUrl = (
  host: string,
  via: string,
  ticket: string,
  own: Pick<Own, 'callback'>,
): string =>
  `https://${host}/${via}/${encodeURIComponent(ticket)}?${own.callback}`

/** The ticket a call to `via`'s door carries. */
export let ticketIn = (url: URL, via: string): string =>
  decodeURIComponent(url.pathname.slice(`/${via}/`.length))

/** Who a text to a connected number is from. A callback proves no identity
 * beyond its own account and endpoints, so the sender is scoped to them. */
export let lineSender = (
  connection: string,
  number: string,
  from: string,
): string =>
  derivedEid(JSON.stringify(['line-sender', connection, number, from]))

/** What a host lends the door of the numbers its spaces bought. */
export type HeldHost = {
  /** the number a ticket was sealed for; null for one that is not ours */
  opened: (ticket: string) => Promise<{ number?: string } | null>
  /** keep a text that arrived, as any text to that number is */
  arrived: (arrival: Arrival & { via: string }) => Promise<unknown>
}

/**
 * `GET /<via>/<ticket>`, where a number a space bought sends its texts: its
 * pictures are asked of the `account` that holds it, the host's. Null for a
 * ticket that is not one, which may be a person's own number's.
 */
export let heldDoor = async (
  host: HeldHost,
  req: Request,
  via: string,
  own: Own,
  account: Pick<Sender, 'media'>,
): Promise<Response | null> => {
  let url = new URL(req.url)
  let held = await host.opened(ticketIn(url, via))
  if (!held?.number) return null
  let arrival = await own.called(url.searchParams, account)
  if (arrival && arrival.to != held.number) {
    return new Response('not this number', { status: 403 })
  }
  if (arrival) await host.arrived({ ...arrival, via })
  return new Response('ok', { headers: { 'content-type': 'text/plain' } })
}

/**
 * A callback door's answer, where the provider was too slow to say what the
 * text brought (`Unsent`, such as its pictures not listed in time): a 503
 * instead of `ok`, so the provider calls again later with the same text (a
 * number is pointed with its callback's retry on, voipms `point`). The tracker
 * counts the failure and opens a bug for one that lasts (@yaks/outside).
 */
export let slowly = async (
  door: () => Promise<Response>,
): Promise<Response> => {
  try {
    return await door()
  } catch (error) {
    if (!(error instanceof Unsent)) throw error
    return new Response('slow; call again', {
      status: 503,
      headers: { 'content-type': 'text/plain', 'retry-after': '60' },
    })
  }
}
