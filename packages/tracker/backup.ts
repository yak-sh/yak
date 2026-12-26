// What a nightly backup tells the platform's tracker about itself: one receipt
// per UTC night, which the tracker's monitor expects (hosted/monitor.ts). A
// receipt names no store, tenant or bucket: what was copied stays in the
// backup's encrypted inventory.

import { type Clock, system } from '@yaks/fp'
import { platform } from './remote.ts'
import { sign } from './ticket.ts'

/** How one night's copy ended. `complete` and `incomplete` published a root
 * that can be restored until `expiresAt`; `incomplete` left some things out,
 * and `failed` published nothing. */
export type Receipt = {
  /** the UTC date of the night, `YYYY-MM-DD` */
  night: string
  status: 'complete' | 'incomplete' | 'failed'
  expiresAt?: string
  /** how many things the night left out */
  missing?: number
  reason?: string
}

/** Whether a word is a UTC date, `YYYY-MM-DD`. */
export let dated = (word: unknown): word is string =>
  typeof word == 'string' && /^\d{4}-\d\d-\d\d$/.test(word) &&
  Number.isFinite(Date.parse(word)) &&
  new Date(word).toISOString().startsWith(word)

let FIELDS = ['night', 'status', 'expiresAt', 'missing', 'reason']
// The longest reason the door takes; the client cuts a longer one, since a
// refused receipt would leave its night unsaid.
let REASON = 2000
let STATUSES = ['complete', 'incomplete', 'failed']

/** The receipt a request's body holds, or what is wrong with it. */
export let receiptOf = (body: unknown, now: number): Receipt | string => {
  if (!body || typeof body != 'object' || Array.isArray(body)) {
    return 'body must be a receipt object'
  }
  let stray = Object.keys(body).find((key) => !FIELDS.includes(key))
  if (stray) {
    return `${stray} is not a field here; it takes ${FIELDS.join(', ')}`
  }
  let { night, status, expiresAt, missing, reason } = body as Receipt
  if (!dated(night) || Date.parse(night) > now) {
    return 'night must be a UTC date, YYYY-MM-DD, that has begun'
  }
  if (!STATUSES.includes(status)) {
    return `status must be one of ${STATUSES.join(', ')}`
  }
  let until = typeof expiresAt == 'string' ? Date.parse(expiresAt) : NaN
  if (expiresAt !== undefined && !Number.isFinite(until)) {
    return 'expiresAt must be an ISO time'
  }
  if (status != 'failed' && expiresAt === undefined) {
    return `a ${status} night says when its root expiresAt`
  }
  if (
    missing !== undefined && !(Number.isSafeInteger(missing) && missing >= 0)
  ) return 'missing must be a count'
  if (
    reason !== undefined &&
    !(typeof reason == 'string' && reason.length <= REASON)
  ) return `reason must be a string of at most ${REASON} characters`
  return {
    night,
    status,
    ...expiresAt === undefined
      ? {}
      : { expiresAt: new Date(until).toISOString() },
    ...missing === undefined ? {} : { missing },
    ...reason === undefined ? {} : { reason },
  }
}

/** Posts a night's receipt to the platform's tracker over `tracker`, a
 * service binding or anything that answers as one, signing a short ticket
 * that can post receipts and neither file errors nor mark bugs. It throws
 * unless the tracker took it; posting the same receipt again is harmless. */
export let receipts = (
  tracker: { fetch: (request: Request) => Promise<Response> },
  secret: string,
  clock: Clock = system,
): (receipt: Receipt) => Promise<void> =>
async (receipt) => {
  let bearer = await sign({
    scope: platform,
    person: 'backup',
    admin: true,
    backup: true,
    exp: Math.floor(clock.now() / 1000) + 60,
  }, secret)
  let response = await tracker.fetch(
    new Request('https://tracker.internal/backup/receipt?scope=platform', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        ...receipt,
        reason: receipt.reason?.slice(0, REASON),
      }),
    }),
  )
  let said = await response.text()
  if (!response.ok) {
    throw Error(
      `tracker refused the backup receipt (${response.status}): ${said}`,
    )
  }
}
