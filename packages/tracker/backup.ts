// What a nightly backup tells the platform's tracker about itself: one receipt
// per UTC night, which the tracker's monitor expects (hosted/monitor.ts). Each
// copy is watched apart from the others, by the name its receipts carry. A
// receipt names no store, tenant or bucket: what was copied stays in the
// backup's encrypted inventory.

import { type Clock, system } from '@yaks/fp'
import { type Reached, refused, request } from './remote.ts'

/** How one night's copy ended. `complete` and `incomplete` published a root
 * that can be restored until `expiresAt`; `incomplete` left some things out,
 * and `failed` published nothing. */
export type Receipt = {
  /** which copy this is, where it is not the platform's own: a word such as
   * `offsite`. Its first receipt is what makes its nights expected. Its host
   * reports its failures itself, so a `failed` one only says the night ran,
   * and one whose nights never expire leaves out `expiresAt`. */
  copy?: string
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

let FIELDS = ['copy', 'night', 'status', 'expiresAt', 'missing', 'reason']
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
  let { copy, night, status, expiresAt, missing, reason } = body as Receipt
  if (
    copy !== undefined &&
    !(typeof copy == 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(copy))
  ) return 'copy must be a lowercase word'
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
  if (!copy && status != 'failed' && expiresAt === undefined) {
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
    ...copy === undefined ? {} : { copy },
    night,
    status,
    ...expiresAt === undefined
      ? {}
      : { expiresAt: new Date(until).toISOString() },
    ...missing === undefined ? {} : { missing },
    ...reason === undefined ? {} : { reason },
  }
}

/** Posts a night's receipt to the platform's tracker, over a service binding
 * (./remote.ts `bound`) or its public address, on a short ticket that can post
 * receipts and neither file errors nor mark bugs. It throws unless the tracker
 * took it; posting the same receipt again is harmless. */
export let receipts = (
  { remote, fetch: go }: Reached,
  clock: Clock = system,
): (receipt: Receipt) => Promise<void> =>
async (receipt) => {
  let response = await request(
    remote,
    'backup/receipt',
    new URLSearchParams({ scope: 'platform' }),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...receipt,
        reason: receipt.reason?.slice(0, REASON),
      }),
    },
    go,
    clock,
  )
  let said = await response.text()
  if (!response.ok) {
    throw refused(
      response,
      `tracker refused the backup receipt (${response.status}): ${said}`,
    )
  }
}
